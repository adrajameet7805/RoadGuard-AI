"""
alerts.py — what happens when the analyzer raises an alert.

AlertSink is the bridge between the pure detection code and the outside
world. For every alert it: (1) stores the incident with its explanation and
evidence paths, (2) writes the audit trail, (3) pushes a WebSocket event, and
(4) optionally sends Telegram and/or Discord alerts on bounded background
threads so slow networks or rate limits never stall video analysis.
"""

import datetime as dt
import json
import logging
import os
import threading
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Optional

from app import flags
from app.db import crud, history, settings_store
from app.db.database import SessionLocal
from app.utils import discord, telegram

logger = logging.getLogger("roadguard.alerts")
_notifier = ThreadPoolExecutor(max_workers=2, thread_name_prefix="notify")
_discord_notifier = ThreadPoolExecutor(max_workers=2, thread_name_prefix="discord-notify")
_DISCORD_QUEUE_CAP = 32
_discord_slots = threading.BoundedSemaphore(_DISCORD_QUEUE_CAP)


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
    """Token + chat id from Settings, falling back to env / backend/.env. Returns (token, chat_id)."""
    values = settings_store.get_all(db)
    env_vals: dict = {}
    if not os.getenv("PYTEST_CURRENT_TEST"):
        from dotenv import dotenv_values
        from app.config import BASE_DIR

        env_path = BASE_DIR / "backend" / ".env"
        if env_path.is_file():
            env_vals = dotenv_values(env_path)
    token = (
        values.get("telegram_bot_token")
        or telegram.TELEGRAM_BOT_TOKEN
        or os.getenv("TELEGRAM_BOT_TOKEN")
        or env_vals.get("TELEGRAM_BOT_TOKEN")
        or ""
    )
    chat_id = (
        values.get("telegram_chat_id")
        or telegram.TELEGRAM_CHAT_ID
        or os.getenv("TELEGRAM_CHAT_ID")
        or env_vals.get("TELEGRAM_CHAT_ID")
        or ""
    )
    return token, chat_id


def discord_webhook() -> str:
    """Webhook URL from DISCORD_WEBHOOK_URL env var only (never persisted in DB)."""
    return discord.get_webhook_url()


def discord_enabled(db) -> bool:
    """True only when both ROADGUARD_FLAG_DISCORD_ALERTS and the UI toggle are ON."""
    if not flags.is_enabled("discord_alerts"):
        return False
    return bool(settings_store.get_all(db).get("discord_enabled", False))


def media_url(kind: str, path: Optional[str]) -> Optional[str]:
    return f"/media/{kind}/{Path(path).name}" if path else None


def technical_text(alert) -> str:
    """The numbers behind the plain-language explanation (kept in `explanation`)."""
    parts = [f"{rule} {json.dumps(details)}" for rule, details in alert.rule_details.items()]
    return f"{alert.short_label}: " + "; ".join(parts)


class AlertSink:
    def __init__(
        self,
        ctx: SourceContext,
        on_event: Callable[[dict], None],
        telegram_enabled: bool = False,
        token: str = "",
        chat_id: str = "",
        discord_enabled: bool = False,
        discord_webhook_url: str = "",
    ):
        self.ctx = ctx
        self.on_event = on_event
        self.telegram_on = bool(telegram_enabled and token and chat_id)
        self._token, self._chat_id = token, chat_id
        self.discord_on = bool(discord_enabled and (discord_webhook_url or "").strip())
        self._discord_url = (discord_webhook_url or "").strip()

    # ---- called by StreamAnalyzer ----------------------------------------
    def on_alert(self, alert, incident_id: str, snapshot_path: str) -> None:
        c = self.ctx
        is_nm = bool(getattr(alert, "is_near_miss", False))
        causes = getattr(alert, "probable_causes", None)
        initial_status = "unverified" if is_nm else "pending_review"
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
                status=initial_status,
                plain_explanation=alert.plain_explanation,
                short_label=alert.short_label,
                signals_json=json.dumps(alert.rule_details),
                persistence_frames=alert.persistence_frames,
                onset_frame=alert.onset_frame,
                onset_timestamp_seconds=alert.onset_timestamp,
                camera_id=c.camera_id, upload_id=c.upload_id,
                source_type=c.source_type, is_sample=c.is_sample,
                probable_causes=causes,
                is_near_miss=is_nm,
                rule_confidence=getattr(alert, "rule_confidence", None),
                model_confidence=getattr(alert, "model_confidence", None),
                detector_mode=getattr(alert, "detector_mode", None),
                estimated_speed_kmh=getattr(alert, "estimated_speed_kmh", None),
                speed_error_kmh=getattr(alert, "speed_error_kmh", None),
                speed_note=getattr(alert, "speed_note", None),
            )
            history.record_action(
                db,
                incident_id,
                "near_miss_logged" if is_nm else "created",
                to_status=initial_status,
                actor="system",
                note=f"{'Near-miss' if is_nm else 'Detected'}: {alert.short_label}",
            )
            created_at = incident.created_at
        event_payload = {
            "type": "near_miss" if is_nm else "incident",
            "incident_id": incident_id,
            "severity": alert.severity, "confidence": alert.confidence,
            "short_label": alert.short_label, "rules": alert.rules,
            "explanation": alert.plain_explanation,
            "timestamp_seconds": alert.timestamp, "onset_seconds": alert.onset_timestamp,
            "snapshot_url": media_url("snapshots", snapshot_path),
            "status": initial_status, "source_type": c.source_type, "is_sample": c.is_sample,
            "is_near_miss": is_nm,
            "created_at": created_at.isoformat() + "Z",
            "location": {"lat": c.lat, "lng": c.lng, "label": c.label},
        }
        if causes is not None:
            event_payload["probable_causes"] = causes
        if getattr(alert, "detector_mode", None) is not None:
            event_payload["detector_mode"] = alert.detector_mode
            event_payload["rule_confidence"] = getattr(alert, "rule_confidence", None)
            event_payload["model_confidence"] = getattr(alert, "model_confidence", None)
        if getattr(alert, "estimated_speed_kmh", None) is not None:
            event_payload["estimated_speed_kmh"] = alert.estimated_speed_kmh
            event_payload["speed_error_kmh"] = getattr(alert, "speed_error_kmh", None)
            event_payload["speed_note"] = getattr(alert, "speed_note", None)
        # Privacy guarantee (Ph16b): ANPR never runs at detection time and plate numbers
        # are excluded from live/external alert payloads by default.
        self.on_event(event_payload)

        # Near-misses NEVER fire external alerts (no Telegram, no Discord).
        when_str = dt.datetime.utcnow().strftime("%Y-%m-%d %H:%M UTC")
        if self.telegram_on and not is_nm:
            text = telegram.build_alert_text(
                severity=alert.severity, confidence=alert.confidence,
                short_label=alert.short_label, explanation=alert.plain_explanation,
                when=when_str,
                location_label=c.label, lat=c.lat, lng=c.lng,
                incident_id=incident_id, is_sample=c.is_sample)
            _notifier.submit(self._send_telegram, incident_id, snapshot_path, text)

        if self.discord_on and not is_nm:
            payload = discord.build_discord_payload(
                severity=alert.severity, confidence=alert.confidence,
                short_label=alert.short_label, explanation=alert.plain_explanation,
                when=when_str,
                location_label=c.label, lat=c.lat, lng=c.lng,
                incident_id=incident_id, is_sample=c.is_sample,
                probable_causes=causes,
            )
            if _discord_slots.acquire(blocking=False):
                try:
                    _discord_notifier.submit(self._send_discord_guarded, incident_id, snapshot_path, payload)
                except Exception:  # noqa: BLE001
                    _discord_slots.release()
            else:
                with SessionLocal() as db:
                    history.record_action(
                        db, incident_id, "discord_failed", actor="system",
                        note="Discord notification queue is full.",
                    )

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

    # ---- Discord (bounded background thread) -----------------------------
    def _send_discord_guarded(self, incident_id: str, snapshot_path: str, payload: dict) -> None:
        try:
            self._send_discord(incident_id, snapshot_path, payload)
        finally:
            _discord_slots.release()

    def _send_discord(self, incident_id: str, snapshot_path: str, payload: dict) -> None:
        result = discord.send_alert(self._discord_url, payload, snapshot_path)
        safe_err = discord.sanitize_text(result.error or "", self._discord_url) if not result.ok else None
        with SessionLocal() as db:
            history.record_action(
                db,
                incident_id,
                "discord_sent" if result.ok else "discord_failed",
                actor="system",
                note=None if result.ok else safe_err,
            )
        if not result.ok:
            logger.warning("Discord alert for %s failed: %s", incident_id, safe_err)
