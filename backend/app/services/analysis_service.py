"""
analysis_service.py — runs uploaded videos in the BACKGROUND, one at a time.

Why one worker? YOLO on a laptop CPU already uses all cores; running two
videos at once would make both slower. Extra uploads wait in a queue and the
UI shows "Queued (position N)". The FastAPI event loop never does CPU work,
so the API stays responsive while a video is being analysed.

Stages reported to the UI (all driven by real counters, never timers):
  Uploaded -> Validation -> Frame extraction -> Vehicle detection ->
  Accident analysis -> Report generation
Frame extraction, vehicle detection and accident analysis happen frame by
frame in one streaming loop, so they are shown as three live counters that
run together, not as three fake sequential bars.
"""

import base64
import datetime as dt
import logging
import threading
import traceback
from concurrent.futures import ThreadPoolExecutor
from typing import Dict, List, Optional

from app import flags
from app.db import crud, settings_store
from app.db.database import SessionLocal
from app.db.models import Camera, Upload
from app.detection.analyzer import StreamAnalyzer
from app.detection.calibration import decode_calibration
from app.detection.dual import default_finetuned_model_path, load_secondary_detector
from app.detection.evidence import EvidenceRecorder
from app.detection.pipeline import Counters, Hooks, JobCancelled, VideoError, run_video
from app.jobs import job_manager
from app.services.alerts import AlertSink, SourceContext, discord_enabled, discord_webhook, telegram_credentials
from app.services.demo import SimulationDetector
from app.services.track_store import InspectWriter, TrackWriter
from app.utils.uploads import UploadError, probe_video

logger = logging.getLogger("roadguard.analysis")

STAGE_ORDER = [
    ("uploaded", "Uploaded"), ("validation", "Validation"),
    ("frame_extraction", "Frame extraction"), ("vehicle_detection", "Vehicle detection"),
    ("accident_analysis", "Accident analysis"), ("report_generation", "Report generation"),
]
STREAMING = {"frame_extraction", "vehicle_detection", "accident_analysis"}
# `phase` (stored in uploads.stage): queued -> validation -> analysing -> reporting -> completed
#                                    (or failed / cancelled, remembering where in failed_phase)


# --------------------------------------------------------------------------
# Detector singleton: YOLO is loaded once and shared (loading takes seconds).
# --------------------------------------------------------------------------
_detector = None
_detector_error: Optional[str] = None
_detector_factory = None
_secondary_detector = None
_secondary_error: Optional[str] = None
_secondary_factory = None
_detector_lock = threading.Lock()      # guards loading
_inference_lock = threading.Lock()     # YOLO inference is not thread-safe -> one call at a time


def set_detector_factory(factory) -> None:
    """Tests (or alternative models) can supply their own detector."""
    global _detector, _detector_factory, _detector_error
    with _detector_lock:
        _detector_factory, _detector, _detector_error = factory, None, None


def set_secondary_detector_factory(factory) -> None:
    """Tests can supply (or simulate corrupt failure on) the optional secondary model."""
    global _secondary_detector, _secondary_factory, _secondary_error
    with _detector_lock:
        _secondary_factory, _secondary_detector, _secondary_error = factory, None, None


def _default_factory():
    from app.detection.detector import VehicleDetector   # imports ultralytics lazily
    return VehicleDetector()


class _LockedDetector:
    def __init__(self, inner):
        self._inner = inner

    def detect(self, frame):
        with _inference_lock:
            return self._inner.detect(frame)

    def detect_accident_confidence(self, frame):
        with _inference_lock:
            return self._inner.detect_accident_confidence(frame)


def get_detector():
    global _detector, _detector_error
    with _detector_lock:
        if _detector is None:
            try:
                _detector = _LockedDetector((_detector_factory or _default_factory)())
                _detector_error = None
            except Exception as exc:  # noqa: BLE001
                _detector_error = f"The detection model could not be loaded: {exc}"
                raise VideoError(_detector_error) from exc
        return _detector


def get_secondary_detector():
    """Load secondary model ONLY when file exists (or test factory supplied); never raises."""
    global _secondary_detector, _secondary_error
    with _detector_lock:
        if _secondary_detector is not None:
            return _secondary_detector, None
        det, err = load_secondary_detector(factory=_secondary_factory)
        if det is not None:
            _secondary_detector = _LockedDetector(det)
            _secondary_error = None
            return _secondary_detector, None
        _secondary_error = err
        return None, err


def detector_status() -> dict:
    return {"loaded": _detector is not None, "error": _detector_error}


def secondary_detector_status() -> dict:
    path = default_finetuned_model_path()
    return {
        "flag_enabled": flags.is_enabled("dual_detector"),
        "loaded": _secondary_detector is not None,
        "available": _secondary_detector is not None,
        "path": str(path),
        "error": _secondary_error,
    }


def warm_up() -> None:
    """Load YOLO in the background at startup so the first upload is not slow."""
    def _load():
        try:
            get_detector()
        except Exception:  # noqa: BLE001 — recorded in _detector_error, shown in System Health
            logger.warning("Model warm-up failed: %s", _detector_error)
    threading.Thread(target=_load, name="model-warmup", daemon=True).start()


# --------------------------------------------------------------------------
def stage_view(phase: str, c: Optional[Counters] = None, failed_phase: Optional[str] = None) -> List[dict]:
    """Per-stage status + a real, counter-based detail line."""
    c = c or Counters()
    order = ["queued", "validation", "analysing", "reporting", "completed"]

    def state(group: str) -> str:
        rank = {"validation": 1, "analysing": 2, "reporting": 3}[group]
        if phase in ("failed", "cancelled"):
            fr = order.index(failed_phase) if failed_phase in order else 0
            if fr == rank: return "failed" if phase == "failed" else "cancelled"
            return "done" if fr > rank else "pending"
        cur = order.index(phase)
        return "done" if cur > rank else "active" if cur == rank else "pending"

    total = f" of {c.frames_total:,}" if c.frames_total else ""
    details = {
        "uploaded": "File saved",
        "validation": "Checking the file and loading the detection model",
        "frame_extraction": f"{c.frames_read:,}{total} frames read" if c.frames_read else "",
        "vehicle_detection": (f"{c.frames_analysed:,} frames analysed, {c.detections:,} detections"
                              if c.frames_analysed else ""),
        "accident_analysis": f"{c.incidents} incident(s) found" if c.frames_analysed else "",
        "report_generation": "Saving evidence clips and the summary",
    }
    out = []
    for key, label in STAGE_ORDER:
        if key == "uploaded": st = "done"
        elif key == "validation": st = state("validation")
        elif key in STREAMING: st = state("analysing")
        else: st = state("reporting")
        out.append({"key": key, "label": label, "status": st,
                    "detail": details[key] if st != "pending" else ""})
    return out


class AnalysisService:
    def __init__(self):
        self._pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="analysis")
        self._lock = threading.Lock()
        self._queue: List[str] = []
        self._active: Optional[str] = None
        self._cancel: set = set()
        self.last_fps: Optional[float] = None

    # ---- public API -----------------------------------------------------
    def submit(self, upload_id: str) -> int:
        """Queue a video. Returns the queue position (0 = starts now)."""
        with self._lock:
            position = len(self._queue) + (1 if self._active else 0)
            self._queue.append(upload_id)
        with SessionLocal() as db:
            row = db.get(Upload, upload_id)
            job_manager.create_job(row.stored_path, upload_id)
        self._publish(upload_id, "queued", Counters(), position=position)
        self._pool.submit(self._run, upload_id)
        return position

    def cancel(self, upload_id: str) -> str:
        with self._lock:
            if upload_id in self._queue or self._active == upload_id:
                self._cancel.add(upload_id)
                return "cancelling"
        return "not_running"

    def queue_snapshot(self) -> dict:
        with self._lock:
            return {"active": self._active, "queued": list(self._queue)}

    def position(self, upload_id: str) -> Optional[int]:
        with self._lock:
            if self._active == upload_id: return 0
            if upload_id in self._queue:
                return self._queue.index(upload_id) + (1 if self._active else 0)
        return None

    # ---- worker ---------------------------------------------------------
    def _run(self, upload_id: str) -> None:
        with self._lock:
            if upload_id in self._queue: self._queue.remove(upload_id)
            self._active = upload_id
        phase = "validation"
        counters = Counters()
        writer = None
        inspect_writer = None
        db = SessionLocal()
        try:
            upload = db.get(Upload, upload_id)
            if upload_id in self._cancel:
                raise JobCancelled()
            self._update(db, upload, status="processing", stage="validation")
            self._publish(upload_id, "validation", counters)

            # ---- Validation: the file must really decode --------------------
            try:
                info = probe_video(upload.stored_path)
            except UploadError as exc:
                raise VideoError(exc.message) from exc
            values = settings_store.get_all(db)
            cfg = settings_store.build_detector_config(db)
            cfg.frame_width = min(int(values["resize_width"]), info.width)   # real analysed width
            cfg.inspect = flags.is_enabled("inspect_mode")
            # The labelled simulated demo brings its own stand-in detector (no model needed);
            # every real upload uses YOLO.
            detector = SimulationDetector() if upload.source_type == "simulated_demo" else get_detector()
            counters.frames_total = info.frame_count
            if info.fps_assumed:
                counters.warnings.append("The video does not report its frame rate; 25 FPS was assumed.")
            self._update(db, upload, frames_total=info.frame_count)

            # ---- Streaming: extraction + detection + analysis ---------------
            phase = "analysing"
            self._update(db, upload, stage="analysing")
            ctx = self._source_context(db, upload)
            token, chat = telegram_credentials(db)
            enabled = bool(crud.get_settings(db).telegram_enabled)
            dc_on = discord_enabled(db)
            dc_url = discord_webhook()
            sink = AlertSink(
                ctx,
                lambda m: job_manager.publish(upload_id, m),
                enabled,
                token,
                chat,
                discord_enabled=dc_on,
                discord_webhook_url=dc_url,
            )
            evidence = EvidenceRecorder()
            sec_det = get_secondary_detector()[0] if cfg.dual_detector else None
            cam_row = db.get(Camera, upload.camera_id) if upload.camera_id else None
            cam_cal = decode_calibration(cam_row.calibration_json) if (cam_row and cfg.speed_calibration) else None
            analyzer = StreamAnalyzer(
                detector,
                values,
                cfg,
                evidence,
                sink,
                secondary_detector=sec_det,
                camera_calibration=cam_cal,
            )
            writer = TrackWriter(upload_id)              # box timeline, served to the player later
            inspect_writer = InspectWriter(upload_id) if cfg.inspect else None
            last_db = [0.0]

            def on_progress(c: Counters):
                self._publish(upload_id, "analysing", c)
                if c.elapsed - last_db[0] >= 1.0:           # persist about once a second
                    last_db[0] = c.elapsed
                    self._update(db, upload, frames_processed=c.frames_analysed,
                                 detections_count=c.detections, incidents_found=c.incidents,
                                 avg_fps=c.fps_avg)

            def on_result(r):
                writer.write(r)
                if inspect_writer:
                    inspect_writer.write(r)
                job_manager.publish(upload_id, {
                    "type": "detections", "frame_index": r.frame_index, "timestamp": r.timestamp,
                    "width": r.width, "height": r.height,
                    "tracks": [{"id": t.id, "class": t.cls, "confidence": t.confidence,
                                "box": list(t.box), "flagged": t.flagged} for t in r.tracks]})
                if r.preview_jpeg:
                    job_manager.publish(upload_id, {
                        "type": "frame", "frame_index": r.frame_index,
                        "frame_b64": base64.b64encode(r.preview_jpeg).decode()})

            hooks = Hooks(on_progress, on_result, lambda: upload_id in self._cancel)
            counters = run_video(upload.stored_path, analyzer, info, hooks)
            writer.close()
            if inspect_writer:
                inspect_writer.close()

            # ---- Report generation: finish evidence + save the summary ------
            phase = "reporting"
            self._update(db, upload, stage="reporting")
            self._publish(upload_id, "reporting", counters)
            evidence.flush()                       # waits for clip files to be written
            self._update(db, upload, status="completed", stage="completed",
                         frames_processed=counters.frames_analysed,
                         detections_count=counters.detections, incidents_found=counters.incidents,
                         avg_fps=counters.fps_avg, completed_at=dt.datetime.utcnow(),
                         error_message=" ".join(counters.warnings) or None)
            self.last_fps = counters.fps_avg
            self._publish(upload_id, "completed", counters, percent=100.0)
            job_manager.publish(upload_id, {
                "type": "done", "upload_id": upload_id, "status": "completed",
                "incidents_found": counters.incidents, "frames_processed": counters.frames_analysed,
                "avg_fps": counters.fps_avg, "elapsed_seconds": round(counters.elapsed, 1),
                "warnings": counters.warnings})
            job = job_manager.get_job(upload_id)
            if job: job.status = "completed"

        except JobCancelled:
            self._fail(db, upload_id, "cancelled", phase, "Cancelled by the user.", counters)
        except VideoError as exc:
            self._fail(db, upload_id, "failed", phase, str(exc), counters)
        except Exception as exc:  # noqa: BLE001 — never let a worker thread die silently
            logger.error("Unexpected analysis failure:\n%s", traceback.format_exc())
            self._fail(db, upload_id, "failed", phase,
                       f"Unexpected error while analysing the video: {type(exc).__name__}. "
                       "Details were written to the server log.", counters)
        finally:
            if writer:
                writer.close()
            if inspect_writer:
                inspect_writer.close()
            db.close()
            with self._lock:
                self._active = None
                self._cancel.discard(upload_id)

    # ---- helpers --------------------------------------------------------
    def _source_context(self, db, upload: Upload) -> SourceContext:
        label = upload.location_label
        if upload.camera_id and not label:
            cam = db.get(Camera, upload.camera_id)
            label = cam.name if cam else None
        return SourceContext(
            source_type=upload.source_type or "uploaded_video", filename=upload.original_filename, upload_id=upload.id,
            camera_id=upload.camera_id, lat=upload.location_lat, lng=upload.location_lng,
            label=label, is_sample=bool(upload.is_sample))

    @staticmethod
    def _update(db, upload: Upload, **fields) -> None:
        for k, v in fields.items():
            setattr(upload, k, v)
        db.commit()

    def _fail(self, db, upload_id: str, status: str, failed_phase: str, message: str, c: Counters) -> None:
        upload = db.get(Upload, upload_id)
        self._update(db, upload, status=status, stage=failed_phase, error_message=message,
                     completed_at=dt.datetime.utcnow(), frames_processed=c.frames_analysed,
                     detections_count=c.detections, incidents_found=c.incidents)
        job = job_manager.get_job(upload_id)
        if job: job.status, job.error = status, message
        self._publish(upload_id, status, c, failed_phase=failed_phase)
        job_manager.publish(upload_id, {
            "type": "error", "upload_id": upload_id, "status": status, "message": message,
            "failed_stage": failed_phase, "incidents_found": c.incidents,
            "retryable": c.incidents == 0})

    def _publish(self, upload_id: str, phase: str, c: Counters, *, percent=None,
                 position: Optional[int] = None, failed_phase: Optional[str] = None) -> None:
        eta = None
        if c.frames_total and c.frames_read and c.elapsed > 0:
            rate = c.frames_read / c.elapsed
            eta = round(max(0, c.frames_total - c.frames_read) / rate) if rate > 0 else None
        job_manager.publish(upload_id, {
            "type": "progress", "job_id": upload_id, "upload_id": upload_id,
            "phase": phase, "stages": stage_view(phase, c, failed_phase),
            "frames_total": c.frames_total or None, "frames_read": c.frames_read,
            "frames_processed": c.frames_analysed, "detections": c.detections,
            "incidents": c.incidents,
            "fps": round(c.fps_now, 1) if c.fps_now else None,
            "fps_avg": round(c.fps_avg, 1) if c.fps_avg else None,
            "percent": percent if percent is not None else c.percent,
            "eta_seconds": eta, "elapsed_seconds": round(c.elapsed, 1),
            "queue_position": position, "warnings": c.warnings})


service = AnalysisService()


def mark_interrupted_uploads() -> int:
    """On startup: anything still 'queued'/'processing' was cut off by a restart."""
    with SessionLocal() as db:
        rows = db.query(Upload).filter(Upload.status.in_(["queued", "processing"])).all()
        for row in rows:
            row.status, row.error_message = "failed", (
                "The server restarted while this video was being processed.")
            row.completed_at = dt.datetime.utcnow()
        db.commit()
        return len(rows)
