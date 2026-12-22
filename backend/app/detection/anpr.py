"""
anpr.py — post-confirmation Automatic Number Plate Recognition (ANPR) with strict
Indian format validation, named-detector or full-crop fallback, EasyOCR/PaddleOCR
lazy loading, and privacy controls (masking, manual purge, retention auto-purge).

Runs ONLY on confirmed real accidents when both ROADGUARD_FLAG_ANPR_PRIVACY
and the Settings `anpr_enabled` toggle are ON. Never runs on unconfirmed alerts
or near-misses, and never includes plates in alerts by default.
"""

import datetime as dt
import logging
import os
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, List, Optional, Tuple

import cv2
from sqlalchemy.orm import Session

from app import flags
from app.config import DATA_DIR
from app.db import history, settings_store
from app.db.models import Incident
from app.detection.dual import validate_model_file

logger = logging.getLogger("roadguard.anpr")

PLATE_MODEL_ENV = "ROADGUARD_PLATE_MODEL_PATH"

# Standard Indian registration plates: AA00AA0000 / AA00A0000 / AA000000 / BH series 00BH0000AA
_INDIAN_STANDARD_RE = re.compile(r"^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{4}$")
_INDIAN_BH_RE = re.compile(r"^\d{2}BH\d{4}[A-Z]{1,2}$")

_ocr_factory: Optional[Callable[[], Any]] = None


@dataclass(frozen=True)
class AnprResult:
    plate_number: Optional[str]
    confidence: Optional[float]
    status: str                  # detected | not_available
    note: str
    detector_used: str           # plate_yolo | full_crop_fallback


def set_ocr_reader_factory(factory: Optional[Callable[[], Any]]) -> None:
    """Inject a deterministic OCR backend in tests (`None` restores default lazy loader)."""
    global _ocr_factory
    _ocr_factory = factory


def default_plate_model_path() -> Path:
    raw = os.getenv(PLATE_MODEL_ENV, "").strip()
    return Path(raw) if raw else (DATA_DIR / "models" / "plate_best.pt")


def normalize_plate(raw_text: str) -> str:
    return re.sub(r"[^A-Z0-9]", "", (raw_text or "").upper())


def is_valid_indian_plate(text: str) -> bool:
    clean = normalize_plate(text)
    if len(clean) < 7 or len(clean) > 11:
        return False
    return bool(_INDIAN_STANDARD_RE.match(clean) or _INDIAN_BH_RE.match(clean))


def mask_plate(plate: Optional[str]) -> Optional[str]:
    """Mask middle characters for exports, logs, and privacy displays (e.g. GJ01AB1234 -> GJ01****34)."""
    if not plate:
        return None
    clean = normalize_plate(plate)
    if len(clean) < 6:
        return "****"
    return f"{clean[:4]}****{clean[-2:]}"


def _extract_plate_crops(image_bgr, plate_model_path: Optional[Path] = None) -> Tuple[List[Any], str]:
    """Use named YOLO plate detector if local weights exist, otherwise full-crop fallback."""
    path = Path(plate_model_path) if plate_model_path is not None else default_plate_model_path()
    if validate_model_file(path) is None:
        try:
            from ultralytics import YOLO

            model = YOLO(str(path))
            results = model.predict(image_bgr, conf=0.25, verbose=False)
            crops = []
            if results and results[0].boxes is not None and len(results[0].boxes) > 0:
                h, w = image_bgr.shape[:2]
                for box in results[0].boxes:
                    x1, y1, x2, y2 = [int(v) for v in box.xyxy[0].tolist()]
                    x1, y1 = max(0, x1), max(0, y1)
                    x2, y2 = min(w, x2), min(h, y2)
                    if x2 > x1 and y2 > y1:
                        crops.append(image_bgr[y1:y2, x1:x2])
            if crops:
                return crops, "plate_yolo"
        except Exception as exc:  # noqa: BLE001 — missing/corrupt plate weights fall back cleanly
            logger.warning("Plate detector failed (%s); falling back to full-crop OCR.", type(exc).__name__)
    return [image_bgr], "full_crop_fallback"


def _run_default_ocr(crop) -> List[Tuple[str, float]]:
    """Try EasyOCR first, then PaddleOCR, returning [(text, conf_0_to_1), ...]."""
    # 1. EasyOCR
    try:
        import easyocr

        reader = easyocr.Reader(["en"], gpu=False, verbose=False)
        items = reader.readtext(crop)
        return [(str(text), float(conf)) for _box, text, conf in items]
    except Exception:  # noqa: BLE001
        pass

    # 2. PaddleOCR fallback
    try:
        from paddleocr import PaddleOCR

        ocr = PaddleOCR(use_angle_cls=False, lang="en", show_log=False)
        res = ocr.ocr(crop, cls=False) or []
        out: List[Tuple[str, float]] = []
        for line in res:
            if not line:
                continue
            for item in line:
                if len(item) >= 2 and isinstance(item[1], (list, tuple)) and len(item[1]) >= 2:
                    out.append((str(item[1][0]), float(item[1][1])))
        return out
    except Exception:  # noqa: BLE001
        pass

    raise RuntimeError("No local OCR backend (EasyOCR/PaddleOCR) could be initialized.")


def recognize_plate_from_image(
    snapshot_path: Path,
    *,
    confidence_threshold: float = 0.60,
    plate_model_path: Optional[Path] = None,
    ocr_reader: Optional[Callable[[Any], List[Tuple[str, float]]]] = None,
) -> AnprResult:
    """Run plate crop + OCR + Indian plate regex validation on a snapshot JPEG."""
    p = Path(snapshot_path)
    if not p.exists() or not p.is_file():
        return AnprResult(
            plate_number=None,
            confidence=None,
            status="not_available",
            note="Not available: incident snapshot file not found.",
            detector_used="full_crop_fallback",
        )
    img = cv2.imread(str(p))
    if img is None:
        return AnprResult(
            plate_number=None,
            confidence=None,
            status="not_available",
            note="Not available: incident snapshot could not be decoded.",
            detector_used="full_crop_fallback",
        )

    crops, detector_used = _extract_plate_crops(img, plate_model_path=plate_model_path)
    reader = ocr_reader or (_ocr_factory() if _ocr_factory is not None else _run_default_ocr)

    best_plate: Optional[str] = None
    best_conf: float = -1.0
    try:
        for crop in crops:
            reads = reader(crop) or []
            for raw_text, raw_conf in reads:
                conf = float(raw_conf)
                if conf > 1.0:
                    conf = conf / 100.0
                clean = normalize_plate(str(raw_text))
                if conf >= confidence_threshold and is_valid_indian_plate(clean):
                    if conf > best_conf:
                        best_conf = conf
                        best_plate = clean
    except Exception as exc:  # noqa: BLE001
        return AnprResult(
            plate_number=None,
            confidence=None,
            status="not_available",
            note=f"Not available: OCR failed ({exc}).",
            detector_used=detector_used,
        )

    if best_plate is None:
        return AnprResult(
            plate_number=None,
            confidence=None,
            status="not_available",
            note=f"Not available: no valid Indian plate above {confidence_threshold:.0%} confidence.",
            detector_used=detector_used,
        )

    return AnprResult(
        plate_number=best_plate,
        confidence=round(best_conf, 3),
        status="detected",
        note=f"Detected Indian plate ({mask_plate(best_plate)}) via {detector_used}.",
        detector_used=detector_used,
    )


def anpr_is_active(db: Session) -> bool:
    if not flags.is_enabled("anpr_privacy"):
        return False
    return bool(settings_store.get_all(db).get("anpr_enabled", False))


def process_confirmed_incident(
    db: Session,
    incident_id: str,
    *,
    ocr_reader: Optional[Callable[[Any], List[Tuple[str, float]]]] = None,
) -> Optional[Incident]:
    """Run ANPR strictly on a confirmed non-near-miss incident when flag + toggle are ON."""
    inc = db.get(Incident, incident_id)
    if inc is None:
        return None
    if inc.status != "confirmed" or bool(inc.is_near_miss):
        return inc
    if not anpr_is_active(db):
        return inc

    values = settings_store.get_all(db)
    thr = float(values.get("anpr_confidence_threshold", 0.60))
    res = (
        recognize_plate_from_image(
            Path(inc.snapshot_path),
            confidence_threshold=thr,
            ocr_reader=ocr_reader,
        )
        if inc.snapshot_path
        else AnprResult(
            plate_number=None,
            confidence=None,
            status="not_available",
            note="Not available: incident has no snapshot.",
            detector_used="full_crop_fallback",
        )
    )

    inc.plate_number = res.plate_number
    inc.plate_confidence = res.confidence
    inc.plate_status = res.status
    inc.plate_note = res.note
    inc.plate_detected_at = dt.datetime.utcnow() if res.plate_number else None
    inc.plate_detector_used = res.detector_used
    db.commit()
    db.refresh(inc)

    history.record_action(
        db,
        incident_id,
        "anpr_detected" if res.plate_number else "anpr_not_available",
        actor="system",
        note=res.note,
    )
    return inc


def _clear_plate_columns(inc: Incident) -> None:
    inc.plate_number = None
    inc.plate_confidence = None
    inc.plate_status = "purged"
    inc.plate_note = "Purged per privacy controls."
    inc.plate_detected_at = None


def purge_incident_plate(db: Session, incident_id: str, *, actor: str = "operator") -> Optional[Incident]:
    inc = db.get(Incident, incident_id)
    if inc is None:
        return None
    _clear_plate_columns(inc)
    db.commit()
    db.refresh(inc)
    history.record_action(db, incident_id, "anpr_purged", actor=actor, note="Plate record purged.")
    return inc


def purge_all_plates(db: Session, *, actor: str = "operator") -> int:
    rows = (
        db.query(Incident)
        .filter((Incident.plate_number.isnot(None)) | (Incident.plate_detected_at.isnot(None)))
        .all()
    )
    count = 0
    for inc in rows:
        _clear_plate_columns(inc)
        count += 1
    if count:
        db.commit()
        for inc in rows:
            history.record_action(db, inc.id, "anpr_purged", actor=actor, note="Bulk plate purge executed.")
    return count


def purge_expired_plates(db: Session, retention_days: Optional[int] = None) -> int:
    """Delete stored plate numbers older than `retention_days` and record an audit trail."""
    days = int(
        retention_days
        if retention_days is not None
        else settings_store.get_all(db).get("anpr_retention_days", 30)
    )
    cutoff = dt.datetime.utcnow() - dt.timedelta(days=max(1, days))
    rows = (
        db.query(Incident)
        .filter(
            Incident.plate_detected_at.isnot(None),
            Incident.plate_detected_at < cutoff,
            Incident.plate_number.isnot(None),
        )
        .all()
    )
    count = 0
    for inc in rows:
        _clear_plate_columns(inc)
        inc.plate_note = f"Auto-purged after {days}-day retention window."
        count += 1
    if count:
        db.commit()
        for inc in rows:
            history.record_action(
                db,
                inc.id,
                "anpr_retention_purged",
                actor="system",
                note=f"Auto-purged after {days} days.",
            )
    return count
