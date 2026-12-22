"""system.py — System Health plus safe demo-data cleanup and database export."""

import shutil
import sqlite3
import tempfile
from pathlib import Path

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.config import DATA_DIR, DB_PATH
from app.db.database import get_db
from app.db.models import ActionHistory, Camera, Incident, Upload
from app.detection.evidence import ffmpeg_path
from app.services import analysis_service as svc
from app.services.alerts import discord_enabled, discord_webhook, telegram_credentials
from app.services.track_store import track_path

router = APIRouter(prefix="/api/system", tags=["system"])


def _na(reason: str) -> dict:
    return {"available": False, "reason": reason}


def _safe_unlink(path_str: str | None) -> int:
    if not path_str:
        return 0
    try:
        p = Path(path_str).resolve()
        root = DATA_DIR.resolve()
        if root in p.parents and p.is_file():
            p.unlink()
            return 1
    except OSError:
        pass
    return 0


class ClearDemoIn(BaseModel):
    confirm: bool = False


@router.get("/health")
def health(db: Session = Depends(get_db)):
    try:
        db.execute(text("SELECT 1"))
        database = {"ok": True}
    except Exception as exc:  # noqa: BLE001
        database = {"ok": False, "error": type(exc).__name__}

    try:
        import psutil
        cpu = {"available": True, "percent": psutil.cpu_percent(interval=0.2)}
    except Exception:  # noqa: BLE001
        cpu = _na("psutil is not installed (pip install psutil)")

    model = svc.detector_status()
    queue = svc.service.queue_snapshot()
    token, chat = telegram_credentials(db)
    free_gb = round(shutil.disk_usage(DATA_DIR).free / 1e9, 1)
    return {
        "backend": {"ok": True},
        "database": database,
        "model": {"loaded": model["loaded"], "error": model["error"],
                  "name": "yolov8n" if model["loaded"] else None},
        "processing": {"active_job": queue["active"], "queued_jobs": len(queue["queued"]),
                       "last_fps": svc.service.last_fps
                       if svc.service.last_fps else None,
                       "last_fps_note": None if svc.service.last_fps else
                       "Not available: no video has been processed since the server started."},
        "cpu": cpu,
        "disk": {"free_gb": free_gb, "low": free_gb < 1.0},
        "clips_playable_in_browser": {"available": bool(ffmpeg_path()),
                                      "note": None if ffmpeg_path() else
                                      "ffmpeg not found: clips are saved but some browsers may not play them."},
        "telegram": {"configured": bool(token and chat)},
        "discord": {
            "configured": bool(discord_webhook()),
            "enabled": discord_enabled(db),
        },
        "secondary_model": svc.secondary_detector_status(),
    }


@router.post("/clear-demo-data")
def clear_demo_data(payload: ClearDemoIn, db: Session = Depends(get_db)):
    """Delete ONLY rows marked is_sample=True and their associated media files.
    Requires explicit confirm=True; real user data is never touched."""
    if not payload.confirm:
        raise HTTPException(422, "Confirmation is required (confirm=true) before deleting demo data.")

    deleted_files = 0
    sample_incidents = db.query(Incident).filter(Incident.is_sample.is_(True)).all()
    sample_inc_ids = [i.id for i in sample_incidents]
    for inc in sample_incidents:
        deleted_files += _safe_unlink(inc.snapshot_path)
        deleted_files += _safe_unlink(inc.clip_path)

    if sample_inc_ids:
        db.query(ActionHistory).filter(ActionHistory.incident_id.in_(sample_inc_ids)).delete(
            synchronize_session=False
        )
    deleted_incidents = db.query(Incident).filter(Incident.is_sample.is_(True)).delete(
        synchronize_session=False
    )

    sample_uploads = db.query(Upload).filter(Upload.is_sample.is_(True)).all()
    for up in sample_uploads:
        deleted_files += _safe_unlink(up.stored_path)
        deleted_files += _safe_unlink(str(track_path(up.id)))
    deleted_uploads = db.query(Upload).filter(Upload.is_sample.is_(True)).delete(
        synchronize_session=False
    )

    sample_cameras = db.query(Camera).filter(Camera.is_sample.is_(True)).all()
    deleted_cameras = 0
    for cam in sample_cameras:
        in_use = (
            db.query(Incident).filter(Incident.camera_id == cam.id).count()
            + db.query(Upload).filter(Upload.camera_id == cam.id).count()
        )
        if not in_use:
            db.delete(cam)
            deleted_cameras += 1

    db.commit()
    return {
        "deleted_incidents": deleted_incidents,
        "deleted_uploads": deleted_uploads,
        "deleted_cameras": deleted_cameras,
        "deleted_files": deleted_files,
    }


@router.get("/export-db")
def export_database(background_tasks: BackgroundTasks):
    """Create a consistent SQLite backup snapshot and send it as a download."""
    if not DB_PATH.exists():
        raise HTTPException(404, "Database file does not exist yet.")

    tmp = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
    tmp_path = Path(tmp.name)
    tmp.close()

    with sqlite3.connect(str(DB_PATH)) as src, sqlite3.connect(str(tmp_path)) as dst:
        src.backup(dst)

    background_tasks.add_task(lambda: tmp_path.unlink(missing_ok=True))
    return FileResponse(
        tmp_path,
        media_type="application/x-sqlite3",
        filename="roadguard-backup.db",
    )
