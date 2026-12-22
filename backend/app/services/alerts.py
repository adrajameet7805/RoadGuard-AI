"""
alerts.py — what happens when the analyzer raises an alert.

AlertSink is the bridge between the pure detection code and the outside
world. For every alert it: (1) stores the incident with its explanation and
evidence paths, (2) writes the audit trail, (3) pushes a WebSocket event, and
(4) optionally sends a Telegram message (snapshot + Google Maps link) on a
background thread so a slow network never slows down video analysis.
"""

import datetime as dt
import json
import logging
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Optional

from app.db import crud, history, settings_store
from app.db.database import SessionLocal
from app.db.models import Incident
from app.utils import telegram

logger = logging.getLogger("roadguard.alerts")
_notifier = ThreadPoolExecutor(max_workers=2, thread_name_prefix="notify")


@dataclass
class SourceContext:
    source_type: str                    # uploaded_video / webcam / simulated_demo
    filename: Optional[str] = None
    upload_id: Optional[str] = None
    camera_id: Optional[str] = None
    lat: Optional[float] = None
    lng: Optional[float] = None
    label: Optional[str] = None
    is_sample: bool = False


def telegram_credentials(db) -> tuple:
    """Token + chat id from Settings, falling back to .env. Returns (token, chat_id)."""
    values = settings_store.get_all(db)
    return (values.get("telegram_bot_token") or telegram.TELEGRAM_BOT_TOKEN,
            values.get("telegram_chat_id") or telegram.TELEGRAM_CHAT_ID)


def media_url(kind: str, path: Optional[str]) -> Optional[str]:
    return f"/media/{kind}/{Path(path).name}" if path else None


def technical_text(alert) -> str:
    """The numbers behind the plain-language explanation (kept in `explanation`)."""
    parts = [f"{rule} {json.dumps(details)}" for rule, details in alert.rule_details.items()]
    return f"{alert.short_label}: " + "; ".join(parts)


class AlertSink:
    def __init__(self, ctx: SourceContext, on_event: Callable[[dict], None],
                 telegram_enabled: bool = False, token: str = "", chat_id: str = ""):
        self.ctx = ctx
        self.on_event = on_event
        self.telegram_on = bool(telegram_enabled and token and chat_id)
        self._token, self._chat_id = token, chat_id

    # ---- called by StreamAnalyzer ----------------------------------------
    def on_alert(self, alert, incident_id: str, snapshot_path: str) -> None:
        c = self.ctx
        with SessionLocal() as db:
            incident = crud.create_incident(
                db,
                id=incident_id,
                confidence=alert.confidence,
                severity=alert.severity,
                triggered_rules=alert.rules,
                explanation=technical_text(alert),
                track_ids=alert.track_ids,
                class_names=alert.class_names,
                video_source=c.filename or c.label,
                frame_index=alert.onset_frame,
                video_timestamp_seconds=alert.onset_timestamp,
                location_lat=c.lat, location_lng=c.lng, location_label=c.label,
                snapshot_path=snapshot_path, clip_path=None,
                status="pending_review",
                plain_explanation=alert.plain_explanation,
                short_label=alert.short_label,
                signals_json=json.dumps(alert.rule_details),
                persistence_frames=alert.persistence_frames,
                onset_frame=alert.onset_frame,
                onset_timestamp_seconds=alert.onset_timestamp,
                camera_id=c.camera_id, upload_id=c.upload_id,
                source_type=c.source_type, is_sample=c.is_sample,
            )
            history.record_action(db, incident_id, "created", to_status="pending_review",
                                  actor="system", note=f"Detected: {alert.short_label}")
            created_at = incident.created_at
        self.on_event({
            "type": "incident", "incident_id": incident_id,
            "severity": alert.severity, "confidence": alert.confidence,
            "short_label": alert.short_label, "rules": alert.rules,
            "explanation": alert.plain_explanation,
            "timestamp_seconds": alert.timestamp, "onset_seconds": alert.onset_timestamp,
            "snapshot_url": media_url("snapshots", snapshot_path),
            "status": "pending_review", "source_type": c.source_type, "is_sample": c.is_sample,
            "created_at": created_at.isoformat() + "Z",
            "location": {"lat": c.lat, "lng": c.lng, "label": c.label},
        })
        if self.telegram_on:
            text = telegram.build_alert_text(
                severity=alert.severity, confidence=alert.confidence,
                short_label=alert.short_label, explanation=alert.plain_explanation,
                when=dt.datetime.utcnow().strftime("%Y-%m-%d %H:%M UTC"),
                location_label=c.label, lat=c.lat, lng=c.lng,
                incident_id=incident_id, is_sample=c.is_sample)
            _notifier.submit(self._send_telegram, incident_id, snapshot_path, text)

    def on_clip_ready(self, incident_id: str, clip_path: Optional[str]) -> None:
        with SessionLocal() as db:
            if clip_path:
                crud.update_incident_clip_path(db, incident_id, clip_path)
                history.record_action(db, incident_id, "clip_saved", actor="system")
            else:
                history.record_action(db, incident_id, "clip_failed", actor="system",
                                      note="The evidence clip could not be written.")
        self.on_event({"type": "clip_ready", "incident_id": incident_id,
                       "clip_url": media_url("clips", clip_path)})

    # ---- Telegram (background thread) ------------------------------------
    def _send_telegram(self, incident_id: str, snapshot_path: str, text: str) -> None:
        result = telegram.send_photo(self._token, self._chat_id, snapshot_path, text)
        with SessionLocal() as db:
            history.record_action(
                db, incident_id, "telegram_sent" if result.ok else "telegram_failed",
                actor="system", note=None if result.ok else result.error)
        if not result.ok:
            logger.warning("Telegram alert for %s failed: %s", incident_id, result.error)
