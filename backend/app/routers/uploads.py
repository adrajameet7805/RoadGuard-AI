"""
uploads.py — Upload & Analyze (v2). The original /api/upload route is untouched.

POST /api/uploads            save safely, validate, queue for background analysis
GET  /api/uploads            history (paginated)
GET  /api/uploads/config     limits for the drop-zone (max size, formats)
GET  /api/uploads/{id}       status + real stage/progress info (works after a page reload)
POST /api/uploads/{id}/retry re-queue a failed/cancelled upload (file must still exist)
POST /api/uploads/{id}/cancel
WS   /ws/jobs/{id}           live progress, detections, incidents (see ws_jobs.py)
"""

from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app import flags
from app.config import UPLOADS_DIR
from app.db import settings_store
from app.db.database import get_db
from app.db.models import Camera, Upload
from app.detection.pipeline import Counters
from app.jobs import job_manager
from app.models.schemas_v2 import UploadListOut, UploadOut
from app.services.analysis_service import service, stage_view
from app.services.track_store import inspect_path, read_window, track_path
from app.utils.uploads import UploadError, save_upload_safely

router = APIRouter(prefix="/api/uploads", tags=["uploads"])


def _resolve_location(db: Session, camera_id, lat, lng, label):
    """Location is REQUIRED and is never guessed: camera record, or typed/picked lat+lng."""
    if camera_id:
        cam = db.get(Camera, camera_id)
        if not cam:
            raise HTTPException(422, "The selected camera does not exist.")
        return cam.id, cam.latitude, cam.longitude, (label or cam.name)
    if lat is None or lng is None:
        raise HTTPException(
            422, "Location is required. Pick a point on the map, type latitude and longitude, "
                 "or choose a camera, so the incident can be placed on the map.")
    if not -90 <= lat <= 90 or not -180 <= lng <= 180:
        raise HTTPException(422, "Latitude must be between -90 and 90 and longitude between -180 and 180.")
    return None, lat, lng, (label.strip() if label and label.strip() else None)


def _to_out(db: Session, row: Upload) -> UploadOut:
    out = UploadOut.model_validate(row)
    out.source_type = row.source_type or "uploaded_video"
    active = row.status in ("queued", "processing")
    live = job_manager.latest(row.id) if active else None
    out.live = live
    if live:
        out.stages = live["stages"]
    else:
        phase = "completed" if row.status == "completed" else (
            row.stage or "queued") if row.status in ("queued", "processing") else row.stage
        c = Counters(frames_total=row.frames_total or 0, frames_analysed=row.frames_processed or 0,
                     detections=row.detections_count or 0, incidents=row.incidents_found or 0)
        if row.status in ("failed", "cancelled"):
            out.stages = stage_view(row.status, c, failed_phase=row.stage)
        else:
            out.stages = stage_view("completed" if row.status == "completed" else (phase or "queued"), c)
    out.queue_position = service.position(row.id)
    out.retryable = (row.status in ("failed", "cancelled") and not (row.incidents_found or 0)
                     and bool(row.stored_path) and Path(row.stored_path).exists())
    return out


@router.get("/config")
def upload_config(db: Session = Depends(get_db)):
    v = settings_store.get_all(db)
    return {"max_upload_mb": v["max_upload_mb"], "allowed_extensions": v["allowed_extensions"]}


@router.post("", status_code=202)
async def create_upload(
    file: UploadFile = File(...),
    camera_id: Optional[str] = Form(None),
    location_lat: Optional[float] = Form(None),
    location_lng: Optional[float] = Form(None),
    location_label: Optional[str] = Form(None),
    db: Session = Depends(get_db),
):
    # 1) location first, so we do not write a file we are about to reject
    cam_id, lat, lng, label = _resolve_location(db, camera_id, location_lat, location_lng, location_label)
    # 2) type / size / content checks while streaming to disk
    values = settings_store.get_all(db)
    try:
        path, size = await save_upload_safely(
            file, UPLOADS_DIR, values["max_upload_mb"], values["allowed_extensions"])
    except UploadError as exc:
        raise HTTPException(exc.status_code, exc.message)

    row = Upload(id=path.stem, original_filename=Path(file.filename).name, stored_path=str(path),
                 size_bytes=size, status="queued", stage="queued", camera_id=cam_id,
                 location_lat=lat, location_lng=lng, location_label=label, is_sample=False)
    db.add(row)
    db.commit()
    position = service.submit(row.id)
    db.refresh(row)
    out = _to_out(db, row)
    out.queue_position = position
    return {"upload": out, "job_id": row.id, "ws_url": f"/ws/jobs/{row.id}"}


@router.get("", response_model=UploadListOut)
def list_uploads(status: Optional[str] = None, page: int = Query(1, ge=1),
                 page_size: int = Query(20, ge=1, le=100), db: Session = Depends(get_db)):
    q = db.query(Upload)
    if status:
        q = q.filter(Upload.status == status)
    total = q.count()
    rows = q.order_by(Upload.created_at.desc()).offset((page - 1) * page_size).limit(page_size).all()
    return UploadListOut(items=[_to_out(db, r) for r in rows], total=total, page=page, page_size=page_size)


@router.get("/{upload_id}", response_model=UploadOut)
def get_upload(upload_id: str, db: Session = Depends(get_db)):
    row = db.get(Upload, upload_id)
    if not row:
        raise HTTPException(404, "Upload not found")
    return _to_out(db, row)


@router.post("/{upload_id}/retry", status_code=202)
def retry_upload(upload_id: str, db: Session = Depends(get_db)):
    row = db.get(Upload, upload_id)
    if not row:
        raise HTTPException(404, "Upload not found")
    if row.status not in ("failed", "cancelled"):
        raise HTTPException(409, f"Only failed or cancelled uploads can be retried (this one is {row.status}).")
    if row.incidents_found:
        raise HTTPException(409, f"The earlier run already saved {row.incidents_found} incident(s); "
                                 "retrying would create duplicates. Upload the video again if you need to.")
    if not row.stored_path or not Path(row.stored_path).exists():
        raise HTTPException(409, "The original file is no longer available. Please upload it again.")
    row.status, row.stage, row.error_message, row.completed_at = "queued", "queued", None, None
    row.frames_processed = row.detections_count = row.incidents_found = row.avg_fps = None
    db.commit()
    position = service.submit(row.id)
    db.refresh(row)
    out = _to_out(db, row)
    out.queue_position = position
    return {"upload": out, "job_id": row.id, "ws_url": f"/ws/jobs/{row.id}"}


@router.post("/{upload_id}/cancel")
def cancel_upload(upload_id: str, db: Session = Depends(get_db)):
    row = db.get(Upload, upload_id)
    if not row:
        raise HTTPException(404, "Upload not found")
    if row.status not in ("queued", "processing"):
        raise HTTPException(409, f"This upload is already {row.status}.")
    return {"result": service.cancel(upload_id)}


# --------------------------------------------------------------------------
# Playback: the original video (with HTTP Range, so seeking works) + its box timeline
# --------------------------------------------------------------------------
_CONTENT_TYPES = {".mp4": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm",
                  ".mkv": "video/x-matroska", ".avi": "video/x-msvideo"}
_CHUNK = 1024 * 1024


def _parse_range(header: str, size: int):
    """'bytes=START-END' | 'bytes=START-' | 'bytes=-SUFFIX'  ->  (start, end) inclusive, or None if invalid."""
    try:
        unit, _, spec = header.partition("=")
        if unit.strip().lower() != "bytes" or "," in spec:      # multi-range is not supported
            return None
        first, _, last = spec.strip().partition("-")
        if first == "":                                          # last N bytes
            n = int(last)
            if n <= 0:
                return None
            return max(0, size - n), size - 1
        start = int(first)
        end = int(last) if last else size - 1
        if start > end or start >= size:
            return None
        return start, min(end, size - 1)
    except ValueError:
        return None


def _video_file(db: Session, upload_id: str) -> tuple:
    row = db.get(Upload, upload_id)
    if not row:
        raise HTTPException(404, "Upload not found")
    path = Path(row.stored_path) if row.stored_path else None
    if not path or not path.exists():
        raise HTTPException(404, "The original video file is no longer on the server.")
    return row, path


@router.get("/{upload_id}/video")
def stream_video(upload_id: str, request: Request, db: Session = Depends(get_db)):
    """Serves ONLY the file recorded for this upload (never a path from the URL)."""
    _row, path = _video_file(db, upload_id)
    size = path.stat().st_size
    ctype = _CONTENT_TYPES.get(path.suffix.lower(), "application/octet-stream")
    headers = {"Accept-Ranges": "bytes"}
    range_header = request.headers.get("range")
    start, end, status = 0, size - 1, 200
    if range_header:
        rng = _parse_range(range_header, size)
        if rng is None:
            raise HTTPException(416, "Requested range not satisfiable", headers={"Content-Range": f"bytes */{size}"})
        start, end = rng
        status = 206
        headers["Content-Range"] = f"bytes {start}-{end}/{size}"
    headers["Content-Length"] = str(end - start + 1)

    def body():
        with path.open("rb") as fh:
            fh.seek(start)
            left = end - start + 1
            while left > 0:
                chunk = fh.read(min(_CHUNK, left))
                if not chunk:
                    break
                left -= len(chunk)
                yield chunk

    return StreamingResponse(body(), status_code=status, media_type=ctype, headers=headers)


@router.get("/{upload_id}/tracks")
def get_tracks(upload_id: str, start: float = Query(0, ge=0), end: Optional[float] = Query(None, ge=0),
               db: Session = Depends(get_db)):
    """Boxes for start <= t < end (default 30 s, at most 120 s). Fetch the next window from `next_start`."""
    row = db.get(Upload, upload_id)
    if not row:
        raise HTTPException(404, "Upload not found")
    end = start + 30 if end is None else min(end, start + 120)
    window = read_window(track_path(upload_id), start, end)
    first = window["frames"][0] if window["frames"] else None
    return {
        "upload_id": upload_id, "status": row.status,
        "simulated": row.source_type == "simulated_demo",
        "width": first["w"] if first else None, "height": first["h"] if first else None,
        "start": start, "end": end, "frames": window["frames"], "next_start": window["next_start"],
    }


@router.get("/{upload_id}/inspect")
def get_inspect_trace(
    upload_id: str,
    start: float = Query(0, ge=0),
    end: Optional[float] = Query(None, ge=0),
    db: Session = Depends(get_db),
):
    """Per-frame signal/track inspection trace (enabled only when ROADGUARD_FLAG_INSPECT_MODE=true)."""
    row = db.get(Upload, upload_id)
    if not row:
        raise HTTPException(404, "Upload not found")
    if not flags.is_enabled("inspect_mode"):
        return {
            "upload_id": upload_id,
            "enabled": False,
            "reason": "Not available: inspect_mode feature flag is OFF (ROADGUARD_FLAG_INSPECT_MODE=false).",
            "frames": [],
            "next_start": None,
        }
    end = start + 30 if end is None else min(end, start + 120)
    window = read_window(inspect_path(upload_id), start, end)
    return {
        "upload_id": upload_id,
        "enabled": True,
        "start": start,
        "end": end,
        "frames": window["frames"],
        "next_start": window["next_start"],
        "reason": None if window["frames"] else "Not available: no inspection trace was recorded for this upload.",
    }
