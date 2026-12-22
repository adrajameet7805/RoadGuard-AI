"""
dual.py — optional fine-tuned YOLO accident detector + clean single-model fallback.

Only attempts to load fine-tuned weights if a local file actually exists and
is non-empty (so it never triggers network downloads or crashes on missing /
corrupt `.pt` weights).
"""

import logging
import os
from pathlib import Path
from typing import Any, Callable, Optional, Tuple

import numpy as np

from app.config import DATA_DIR

logger = logging.getLogger("roadguard.dual")

FINETUNED_MODEL_ENV = "ROADGUARD_FINETUNED_MODEL_PATH"


def default_finetuned_model_path() -> Path:
    raw = os.getenv(FINETUNED_MODEL_ENV, "").strip()
    return Path(raw) if raw else (DATA_DIR / "models" / "accident_best.pt")


def validate_model_file(path: Path) -> Optional[str]:
    """Return None if `path` exists as a non-empty local file, else a human-readable reason."""
    if not path.exists():
        return f"Fine-tuned model file not found at {path}"
    if not path.is_file():
        return f"Fine-tuned model path is not a file: {path}"
    try:
        if path.stat().st_size <= 0:
            return f"Fine-tuned model file is empty: {path}"
    except OSError as exc:
        return f"Fine-tuned model file cannot be read: {exc}"
    return None


class SecondaryAccidentDetector:
    """Thin wrapper around a local fine-tuned YOLO accident weights file."""

    def __init__(self, model_path: Path, conf_threshold: float = 0.25):
        from ultralytics import YOLO  # lazy import so rule-only tests need no torch

        self.model_path = Path(model_path)
        self.conf_threshold = conf_threshold
        self.model = YOLO(str(self.model_path))

    def detect_accident_confidence(self, frame: np.ndarray) -> float:
        """Return peak fine-tuned accident confidence in 0..100 for this frame."""
        results = self.model.predict(frame, conf=self.conf_threshold, verbose=False)
        if not results or results[0].boxes is None or len(results[0].boxes) == 0:
            return 0.0
        best = max(float(box.conf[0]) for box in results[0].boxes)
        return round(max(0.0, min(100.0, best * 100.0)), 1)


def load_secondary_detector(
    model_path: Optional[Path] = None,
    factory: Optional[Callable[[], Any]] = None,
) -> Tuple[Optional[Any], Optional[str]]:
    """Load optional secondary model ONLY if file exists; return (detector, error_reason)."""
    if factory is not None:
        try:
            det = factory()
            return det, None
        except Exception as exc:  # noqa: BLE001 — corrupt factory must fall back cleanly
            msg = f"Secondary model failed to load: {exc}"
            logger.warning(msg)
            return None, msg

    path = Path(model_path) if model_path is not None else default_finetuned_model_path()
    invalid = validate_model_file(path)
    if invalid:
        return None, invalid

    try:
        return SecondaryAccidentDetector(path), None
    except Exception as exc:  # noqa: BLE001 — corrupt .pt or runtime mismatch falls back cleanly
        msg = f"Fine-tuned model could not be loaded ({type(exc).__name__}): {exc}"
        logger.warning(msg)
        return None, msg


def probe_secondary_confidence(secondary: Optional[Any], frame: np.ndarray) -> Optional[float]:
    """Run secondary model safely; returns 0..100 confidence or None on failure/absence."""
    if secondary is None:
        return None
    try:
        if hasattr(secondary, "detect_accident_confidence"):
            val = float(secondary.detect_accident_confidence(frame))
            return round(max(0.0, min(100.0, val)), 1)
        if hasattr(secondary, "detect"):
            dets = secondary.detect(frame) or []
            if not dets:
                return 0.0
            best = max(float(getattr(d, "confidence", 0.0)) for d in dets)
            score = best * 100.0 if best <= 1.0 else best
            return round(max(0.0, min(100.0, score)), 1)
    except Exception as exc:  # noqa: BLE001
        logger.warning("Secondary detector inference failed, falling back to single model: %s", exc)
        return None
    return None


def blend_confidences(
    rule_confidence: float,
    model_confidence: Optional[float],
    weight: float = 0.4,
) -> float:
    """Combine rule score (0..100) and optional model score (0..100)."""
    if model_confidence is None:
        return round(float(rule_confidence), 1)
    w = max(0.0, min(1.0, float(weight)))
    blended = (1.0 - w) * float(rule_confidence) + w * float(model_confidence)
    return round(max(0.0, min(100.0, blended)), 1)
