"""
upload.py — POST a video, get back a job_id immediately; processing runs
in a background thread (CPU-bound YOLO+OpenCV work does not belong on
FastAPI's async event loop). Progress and live annotated frames are
streamed separately over the WebSocket in routers/ws.py.
"""

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, UploadFile, File, Form, Depends, HTTPException
from sqlalchemy.orm import Session

from app.config import UPLOADS_DIR
from app.db.database import SessionLocal, get_db
from app.db import crud, settings_store
from app.jobs import job_manager
from app.models.schemas import UploadJobOut, JobStatusOut
from app.detection.video_processor import VideoProcessor, ProcessedIncident
from app.utils.telegram import send_accident_alert, is_configured as telegram_configured
from app.utils.uploads import UploadError, save_upload_safely

router = APIRouter(prefix="/api/upload", tags=["upload"])

_legacy_pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="legacy-upload")


@router.post("", response_model=UploadJobOut)
async def upload_video(
    file: UploadFile = File(...),
    location_lat: Optional[float] = Form(None),
    location_lng: Optional[float] = Form(None),
    location_label: Optional[str] = Form(None),
    db: Session = Depends(get_db),
):
    values = settings_store.get_all(db)
    try:
        saved_path, _size = await save_upload_safely(
            file, UPLOADS_DIR, values["max_upload_mb"], values["allowed_extensions"]
        )
    except UploadError as exc:
        raise HTTPException(exc.status_code, exc.message) from exc

    settings = crud.get_settings(db)
    job = job_manager.create_job(str(saved_path))

    _legacy_pool.submit(
        _run_processing_job,
        job.job_id,
        str(saved_path),
        Path(file.filename or saved_path.name).name,
        location_lat,
        location_lng,
        location_label,
        settings.sensitivity,
        settings.telegram_enabled,
    )

    return UploadJobOut(job_id=job.job_id, status="queued", message="Processing started.")


@router.get("/{job_id}/status", response_model=JobStatusOut)
def get_job_status(job_id: str):
    job = job_manager.get_job(job_id)
    if not job:
        raise HTTPException(404, "Job not found")
    return JobStatusOut(
        job_id=job.job_id,
        status=job.status,
        progress=job.progress,
        current_frame=job.current_frame,
        total_frames=job.total_frames,
        incidents_found=job.incidents_found,
        error=job.error,
    )


def _run_processing_job(
    job_id: str,
    video_path: str,
    original_filename: str,
    location_lat: Optional[float],
    location_lng: Optional[float],
    location_label: Optional[str],
    sensitivity: float,
    telegram_enabled: bool,
):
    """Runs in a background thread. Owns its own DB session (SQLAlchemy
    sessions are not thread-safe to share)."""
    job = job_manager.get_job(job_id)
    job.status = "processing"
    db = SessionLocal()

    try:
        processor = VideoProcessor(sensitivity=sensitivity)

        def on_frame(annotated_frame, frame_index, total_frames):
            import cv2
            job.current_frame = frame_index
            job.total_frames = total_frames
            job.progress = round(100 * frame_index / max(1, total_frames), 1)

            ok, buf = cv2.imencode(".jpg", annotated_frame, [int(cv2.IMWRITE_JPEG_QUALITY), 70])
            frame_b64 = buf.tobytes().hex() if ok else None  # hex keeps the WS JSON payload simple

            job_manager.publish(job_id, {
                "type": "frame",
                "frame_index": frame_index,
                "total_frames": total_frames,
                "progress": job.progress,
                "frame_hex": frame_b64,
            })

        def on_incident(processed: ProcessedIncident):
            event = processed.event
            if processed.clip_path is None:
                # first callback: incident just fired, snapshot ready, clip pending
                incident = crud.create_incident(
                    db,
                    id=processed.incident_id,
                    confidence=event.confidence,
                    severity=event.severity,
                    triggered_rules=event.triggered_rules,
                    explanation=event.explanation,
                    track_ids=event.track_ids,
                    class_names=[],
                    video_source=original_filename,
                    frame_index=event.frame_index,
                    video_timestamp_seconds=event.timestamp,
                    location_lat=location_lat,
                    location_lng=location_lng,
                    location_label=location_label,
                    snapshot_path=processed.snapshot_path,
                    clip_path=None,
                    status="pending_review",
                )
                job.incidents_found += 1

                if telegram_enabled and telegram_configured():
                    send_accident_alert(incident, processed.snapshot_path)

                job_manager.publish(job_id, {
                    "type": "incident",
                    "incident_id": incident.id,
                    "severity": incident.severity,
                    "confidence": incident.confidence,
                    "explanation": incident.explanation,
                    "snapshot_path": incident.snapshot_path,
                })
            else:
                # second callback: the ~10s clip has finished writing
                crud.update_incident_clip_path(db, processed.incident_id, processed.clip_path)
                job_manager.publish(job_id, {
                    "type": "clip_ready",
                    "incident_id": processed.incident_id,
                    "clip_path": processed.clip_path,
                })

        processor.process_video(video_path, on_incident=on_incident, on_frame=on_frame)

        job.status = "completed"
        job.progress = 100.0
        job_manager.publish(job_id, {"type": "done", "incidents_found": job.incidents_found})

    except Exception as exc:  # noqa: BLE001
        job.status = "error"
        job.error = str(exc)
        job_manager.publish(job_id, {"type": "error", "message": str(exc)})
    finally:
        db.close()
