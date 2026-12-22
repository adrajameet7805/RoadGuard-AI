"""system.py — numbers for the System Health widget. Anything unmeasurable says why."""

import shutil

from fastapi import APIRouter, Depends
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.config import DATA_DIR
from app.db.database import get_db
from app.detection.evidence import ffmpeg_path
from app.services import analysis_service as svc
from app.services.alerts import telegram_credentials

router = APIRouter(prefix="/api/system", tags=["system"])


def _na(reason: str) -> dict:
    return {"available": False, "reason": reason}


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
    }
