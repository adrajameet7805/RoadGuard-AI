"""Daily Telegram digest scheduler (`/digest on|off`).

Sends at most one summary per calendar day (at configured UTC hour + optional
ROADGUARD_TZ_OFFSET_MINUTES) to active users with digest=1, keeping near-misses
and user-submitted reports strictly separated from confirmed counts.
"""

from __future__ import annotations

import datetime as dt
import logging
import os
import threading
from typing import Callable, Optional

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.db import settings_store
from app.services import alerts as alerts_service
from app.telegram_bot import formatters, repository
from app.telegram_bot.client import OutboundSendQueue, TelegramBotClient

logger = logging.getLogger("roadguard.telegram_bot.digest")


def _tz_offset_minutes() -> int:
    try:
        return int(os.getenv("ROADGUARD_TZ_OFFSET_MINUTES", "0"))
    except ValueError:
        return 0


def build_digest_message(db: Session, *, since: dt.datetime, day_label: str) -> str:
    stats = repository.get_incident_stats(db, since=since)
    return formatters.format_stats(stats, title=f"RoadGuard AI Daily Digest ({day_label})")


class DigestScheduler:
    """In-process daily digest dispatcher."""

    def __init__(
        self,
        *,
        session_factory: Callable[[], Session],
        client: TelegramBotClient,
        outbound: OutboundSendQueue,
        check_interval_seconds: float = 60.0,
    ) -> None:
        self.session_factory = session_factory
        self.client = client
        self.outbound = outbound
        self.check_interval_seconds = max(5.0, float(check_interval_seconds))
        self._stop = threading.Event()
        self._thread: Optional[threading.Thread] = None

    def start(self) -> None:
        if self._thread is not None and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(target=self._run, name="roadguard-tg-digest", daemon=True)
        self._thread.start()

    def stop(self, timeout: float = 3.0) -> None:
        self._stop.set()
        if self._thread is not None and self._thread.is_alive():
            self._thread.join(timeout=timeout)

    def maybe_send_due(self, *, now_utc: Optional[dt.datetime] = None, force: bool = False) -> int:
        """Check if today's digest is due and send to opted-in non-blocked non-muted users."""
        utc_now = (now_utc or dt.datetime.utcnow()).replace(microsecond=0)
        offset = dt.timedelta(minutes=_tz_offset_minutes())
        local_now = utc_now + offset
        day_str = local_now.date().isoformat()
        target_id = f"digest:{day_str}"

        with self.session_factory() as db:
            token, _ = alerts_service.telegram_credentials(db)
            if not token:
                return 0

            target_hour = int(settings_store.get(db, "telegram_bot_digest_hour_utc") or 8)
            if not force and local_now.hour < target_hour:
                return 0

            already = db.execute(
                text("SELECT 1 FROM telegram_bot_audit WHERE event = 'digest_sent' AND target_id = :tid LIMIT 1"),
                {"tid": target_id},
            ).first()
            if already is not None:
                return 0

            rows = db.execute(
                text(
                    "SELECT chat_id, muted_until FROM telegram_users "
                    "WHERE blocked = 0 AND digest = 1"
                )
            ).mappings().all()

            since = utc_now - dt.timedelta(hours=24)
            msg = build_digest_message(db, since=since, day_label=day_str)

            dispatched = 0
            for r in rows:
                muted = repository._parse_dt(r.get("muted_until"))
                if muted is not None and muted > utc_now:
                    continue
                cid = str(r["chat_id"])
                self.outbound.enqueue(
                    cid,
                    lambda c=cid, txt=msg, t=token: self.client.send_message(t, c, txt),
                )
                dispatched += 1

            repository.record_audit(
                db,
                "digest_sent",
                actor_role="system",
                target_id=target_id,
                detail=f"dispatched={dispatched}",
            )
            return dispatched

    def _run(self) -> None:
        while not self._stop.is_set():
            try:
                self.maybe_send_due()
            except Exception as exc:  # noqa: BLE001 — never crash host backend
                logger.warning("Telegram digest check failed (%s)", type(exc).__name__)
            if self._stop.wait(timeout=self.check_interval_seconds):
                break
