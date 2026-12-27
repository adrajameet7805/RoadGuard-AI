"""watcher.py — isolated read-only incident watcher (Option A).

Polls `incidents` via SELECT only (never modifies alerts.py or utils/telegram.py)
and notifies subscribed/reviewer `telegram_users` with role-appropriate messages
and interactive review buttons (Confirm / False alarm / Open map), while always
excluding the primary alert chat ID to prevent duplicates.
"""

from __future__ import annotations

import datetime as dt
import logging
import threading
from typing import Any, Callable, Optional

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.db.models import Incident
from app.services import alerts as alerts_service
from app.telegram_bot import formatters, repository
from app.telegram_bot.client import OutboundSendQueue, TelegramBotClient
from app.utils.telegram import maps_link

logger = logging.getLogger("roadguard.telegram_bot.watcher")

WATCHED_STATUSES = ("pending_review", "confirmed", "unverified")


def build_incident_keyboard(inc: Incident, *, for_reviewer: bool) -> Optional[dict[str, Any]]:
    """Build inline keyboard: reviewers get Confirm/False alarm on unreviewed incidents + map URL."""
    rows: list[list[dict[str, str]]] = []
    if for_reviewer and inc.status in ("pending_review", "unverified") and not inc.is_near_miss:
        rows.append([
            {"text": "Confirm", "callback_data": f"rev:confirm:{inc.id}"},
            {"text": "False alarm", "callback_data": f"rev:false_alarm:{inc.id}"},
        ])
    if inc.location_lat is not None and inc.location_lng is not None:
        rows.append([
            {"text": "Open map", "url": maps_link(inc.location_lat, inc.location_lng)},
        ])
    return {"inline_keyboard": rows} if rows else None


class IncidentWatcher:
    """Read-only watcher dispatching subscriber alerts and reviewer action cards."""

    def __init__(
        self,
        *,
        session_factory: Callable[[], Session],
        client: TelegramBotClient,
        outbound: OutboundSendQueue,
        since: Optional[dt.datetime] = None,
    ) -> None:
        self.session_factory = session_factory
        self.client = client
        self.outbound = outbound
        self.since = since

    def seed_existing(self) -> int:
        """Mark historical incidents before bot startup as already seeded to avoid flood."""
        cutoff = dt.datetime.utcnow() - dt.timedelta(seconds=30)
        with self.session_factory() as db:
            rows = (
                db.query(Incident.id, Incident.status)
                .filter(Incident.created_at < cutoff)
                .all()
            )
            now = dt.datetime.utcnow().replace(microsecond=0)
            count = 0
            for inc_id, status in rows:
                exists = db.execute(
                    text("SELECT 1 FROM telegram_watcher_state WHERE incident_id = :iid"),
                    {"iid": inc_id},
                ).first()
                if exists is None:
                    db.execute(
                        text(
                            "INSERT INTO telegram_watcher_state (incident_id, notified_status, notified_at) "
                            "VALUES (:iid, :st, :now)"
                        ),
                        {"iid": inc_id, "st": f"seeded:{status}", "now": now},
                    )
                    count += 1
            db.commit()
            return count

    def poll_once(self) -> int:
        """Check for newly created/changed incidents and enqueue notifications. Returns dispatched count."""
        with self.session_factory() as db:
            token, primary_chat_id = alerts_service.telegram_credentials(db)
            if not token:
                return 0

            recipients = repository.list_active_subscribers(db, exclude_chat_id=primary_chat_id)
            if not recipients:
                return 0

            q = (
                db.query(Incident)
                .filter(
                    Incident.is_near_miss.is_(False),
                    Incident.status.in_(WATCHED_STATUSES),
                )
                .order_by(Incident.created_at.desc())
                .limit(20)
            )
            if self.since is not None:
                q = q.filter(Incident.created_at >= self.since)
            candidates = q.all()

            state_rows = db.execute(
                text("SELECT incident_id, notified_status FROM telegram_watcher_state")
            ).all()
            seen = {r[0]: r[1] for r in state_rows}

            dispatched = 0
            now = dt.datetime.utcnow().replace(microsecond=0)
            for inc in reversed(candidates):
                prev_status = seen.get(inc.id)
                if prev_status == inc.status or prev_status == f"seeded:{inc.status}":
                    continue

                # Record watcher state before enqueuing to avoid duplicate delivery across rapid cycles
                if prev_status is None:
                    db.execute(
                        text(
                            "INSERT INTO telegram_watcher_state (incident_id, notified_status, notified_at) "
                            "VALUES (:iid, :st, :now)"
                        ),
                        {"iid": inc.id, "st": inc.status, "now": now},
                    )
                else:
                    db.execute(
                        text(
                            "UPDATE telegram_watcher_state SET notified_status = :st, notified_at = :now "
                            "WHERE incident_id = :iid"
                        ),
                        {"iid": inc.id, "st": inc.status, "now": now},
                    )
                db.commit()

                for rec in recipients:
                    role = rec.get("role", "subscriber")
                    is_reviewer = role in ("reviewer", "admin")
                    # Plain subscribers only receive confirmed accidents, never unreviewed items
                    if not is_reviewer and inc.status != "confirmed":
                        continue

                    text_msg = formatters.format_incident_detail(
                        inc,
                        include_plate=False,
                        heading="Incident Review Required" if is_reviewer and inc.status in ("pending_review", "unverified") else "Confirmed Incident Alert",
                    )
                    markup = build_incident_keyboard(inc, for_reviewer=is_reviewer)
                    cid = rec["chat_id"]
                    self.outbound.enqueue(
                        cid,
                        lambda c=cid, txt=text_msg, mk=markup, t=token: self.client.send_message(
                            t, c, txt, reply_markup=mk
                        ),
                    )
                    dispatched += 1

            return dispatched


class WatcherRunner:
    """Background daemon wrapper around IncidentWatcher with clean stop."""

    def __init__(self, watcher: IncidentWatcher, *, interval_seconds: float = 5.0) -> None:
        self.watcher = watcher
        self.interval_seconds = max(1.0, float(interval_seconds))
        self._stop = threading.Event()
        self._thread: Optional[threading.Thread] = None

    def start(self) -> None:
        if self._thread is not None and self._thread.is_alive():
            return
        self._stop.clear()
        try:
            self.watcher.seed_existing()
        except Exception as exc:  # noqa: BLE001
            logger.warning("Telegram watcher initial seed skipped (%s)", type(exc).__name__)
        self._thread = threading.Thread(target=self._run, name="roadguard-tg-watcher", daemon=True)
        self._thread.start()

    def stop(self, timeout: float = 3.0) -> None:
        self._stop.set()
        if self._thread is not None and self._thread.is_alive():
            self._thread.join(timeout=timeout)

    def _run(self) -> None:
        while not self._stop.is_set():
            try:
                self.watcher.poll_once()
            except Exception as exc:  # noqa: BLE001 — isolated watcher never crashes host
                logger.warning("Telegram watcher poll failed (%s)", type(exc).__name__)
            if self._stop.wait(timeout=self.interval_seconds):
                break
