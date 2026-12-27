"""ops_api.py — read-only operational telemetry, alert delivery history, and global audit log."""

from __future__ import annotations

import datetime as dt
import re
import shutil
from typing import Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.config import DATA_DIR, DB_PATH
from app.db.database import get_db
from app.db.models import ActionHistory
from app.models.schemas import utc_iso
from app.services import analysis_service as svc

router = APIRouter(prefix="/api/ops", tags=["ops"])

_SECRET_PATTERNS = (
    re.compile(r"\b\d{8,10}:[A-Za-z0-9_-]{35}\b"),
    re.compile(r"https?://(?:discord(?:app)?\.com)/api/webhooks/\d+/\S+"),
)
_ALERT_ACTIONS = ("telegram_sent", "telegram_failed", "discord_sent", "discord_failed")
_PLATE_PATTERN = re.compile(r"\b[A-Z]{2}\s?\d{1,2}\s?[A-Z]{1,3}\s?\d{3,4}\b|\b\d{2}\s?BH\s?\d{4}\s?[A-Z]{1,2}\b")


def _scrub_text(raw: Optional[str]) -> Optional[str]:
    if not raw:
        return raw
    out = raw
    for pat in _SECRET_PATTERNS:
        out = pat.sub("[REDACTED]", out)
    out = _PLATE_PATTERN.sub("[MASKED_PLATE]", out)
    return out


def _naive_utc(value: Optional[dt.datetime]) -> Optional[dt.datetime]:
    if value is None or value.tzinfo is None:
        return value
    return value.astimezone(dt.timezone.utc).replace(info=None) if False else value.astimezone(dt.timezone.utc).replace(tzinfo=None)


@router.get("/telemetry")
def telemetry(db: Session = Depends(get_db)):
    """Read-only host CPU/memory/storage and queue snapshot with honest fallbacks."""
    try:
        import psutil

        cpu = {"available": True, "percent": round(float(psutil.cpu_percent(interval=0.1)), 1)}
        vm = psutil.virtual_memory()
        memory = {
            "available": True,
            "total_mb": round(vm.total / (1024 * 1024), 1),
            "used_mb": round(vm.used / (1024 * 1024), 1),
            "percent": round(float(vm.percent), 1),
        }
    except Exception:  # noqa: BLE001
        cpu = {"available": False, "reason": "psutil not installed"}
        memory = {"available": False, "reason": "psutil not installed"}

    usage = shutil.disk_usage(DATA_DIR)
    db_size_mb: Optional[float] = None
    try:
        if DB_PATH.is_file():
            db_size_mb = round(DB_PATH.stat().st_size / (1024 * 1024), 2)
    except OSError:
        db_size_mb = None

    queue = svc.service.queue_snapshot()
    return {
        "cpu": cpu,
        "memory": memory,
        "disk": {
            "free_gb": round(usage.free / 1e9, 2),
            "total_gb": round(usage.total / 1e9, 2),
            "used_percent": round((usage.used / usage.total) * 100.0, 1) if usage.total else None,
        },
        "db_size_mb": db_size_mb,
        "queues": {
            "active_job": queue["active"],
            "queued_count": len(queue["queued"]),
        },
    }


@router.get("/alerts-history")
def alerts_history(
    limit: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
):
    """Read-only recent Telegram & Discord delivery outcomes from action_history (zero secrets)."""
    rows = (
        db.query(ActionHistory)
        .filter(ActionHistory.action.in_(_ALERT_ACTIONS))
        .order_by(ActionHistory.created_at.desc(), ActionHistory.id.desc())
        .limit(limit)
        .all()
    )
    items = []
    for r in rows:
        channel = "telegram" if r.action.startswith("telegram_") else "discord"
        outcome = "sent" if r.action.endswith("_sent") else "failed"
        items.append({
            "id": r.id,
            "incident_id": r.incident_id,
            "action": r.action,
            "channel": channel,
            "outcome": outcome,
            "note": _scrub_text(r.note),
            "created_at": utc_iso(r.created_at),
        })
    return {"items": items}


@router.get("/audit-log")
def audit_log(
    action: Optional[str] = Query(None, max_length=64),
    date_from: Optional[dt.datetime] = None,
    date_to: Optional[dt.datetime] = None,
    limit: int = Query(100, ge=1, le=250),
    db: Session = Depends(get_db),
):
    """Read-only global action_history feed filtered by action and date, masking plates & secrets."""
    q = db.query(ActionHistory)
    if action and action.strip():
        q = q.filter(ActionHistory.action == action.strip())
    df = _naive_utc(date_from)
    dt_to = _naive_utc(date_to)
    if df is not None:
        q = q.filter(ActionHistory.created_at >= df)
    if dt_to is not None:
        q = q.filter(ActionHistory.created_at <= dt_to)

    rows = q.order_by(ActionHistory.created_at.desc(), ActionHistory.id.desc()).limit(limit).all()
    return {
        "items": [
            {
                "id": r.id,
                "incident_id": r.incident_id,
                "action": r.action,
                "from_status": r.from_status,
                "to_status": r.to_status,
                "actor": r.actor,
                "note": _scrub_text(r.note),
                "created_at": utc_iso(r.created_at),
            }
            for r in rows
        ]
    }
