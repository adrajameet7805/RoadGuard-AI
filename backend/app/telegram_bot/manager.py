"""Lifecycle manager for the isolated two-way Telegram bot add-on."""

from __future__ import annotations

import logging
import threading
from typing import Optional

from app import flags
from app.db.database import SessionLocal
from app.services import alerts as alerts_service
from app.telegram_bot import repository
from app.telegram_bot.client import BotApiResult, TelegramBotClient
from app.telegram_bot.digest import DigestScheduler
from app.telegram_bot.poller import TelegramBotPoller
from app.telegram_bot.security import mask_chat_id
from app.telegram_bot.watcher import IncidentWatcher, WatcherRunner

logger = logging.getLogger("roadguard.telegram_bot.manager")

_lock = threading.Lock()
_poller: Optional[TelegramBotPoller] = None
_watcher: Optional[WatcherRunner] = None
_digest: Optional[DigestScheduler] = None


def start() -> bool:
    """Start the bot thread + apply bot tables ONLY when ROADGUARD_FLAG_TELEGRAM_BOT is ON."""
    global _poller, _watcher, _digest
    if not flags.is_enabled("telegram_bot"):
        return False
    with _lock:
        try:
            repository.ensure_bot_tables()
        except Exception as exc:  # noqa: BLE001 — bot failure must never block backend startup
            logger.warning("Telegram bot table initialization failed (%s)", type(exc).__name__)
            return False

        if _poller is None or not _poller.is_running():
            _poller = TelegramBotPoller(session_factory=SessionLocal)
            _poller.start()
            logger.info("Two-way Telegram bot poller started.")

        if _watcher is None and _poller is not None:
            inc_watcher = IncidentWatcher(
                session_factory=SessionLocal,
                client=_poller.client,
                outbound=_poller.outbound,
            )
            _watcher = WatcherRunner(inc_watcher, interval_seconds=5.0)
            _watcher.start()
            logger.info("Two-way Telegram incident watcher started.")

        if _digest is None and _poller is not None:
            _digest = DigestScheduler(
                session_factory=SessionLocal,
                client=_poller.client,
                outbound=_poller.outbound,
            )
            _digest.start()
        return True


def stop() -> None:
    """Cleanly stop the bot polling, watcher, and digest threads on app shutdown."""
    global _poller, _watcher, _digest
    with _lock:
        if _digest is not None:
            _digest.stop(timeout=3.0)
            _digest = None
        if _watcher is not None:
            _watcher.stop(timeout=3.0)
            _watcher = None
        if _poller is not None:
            _poller.stop(timeout=5.0)
            _poller = None
            logger.info("Two-way Telegram bot poller stopped.")


def get_status() -> dict[str, object]:
    with _lock:
        poller_snap = _poller.status_snapshot() if _poller is not None else {
            "running": False,
            "owner_id": None,
            "outbound_pending": 0,
            "last_error": None,
        }
    db_state: dict[str, object] = {}
    token_set = False
    if flags.is_enabled("telegram_bot"):
        try:
            repository.ensure_bot_tables()
            with SessionLocal() as db:
                tok, _ = alerts_service.telegram_credentials(db)
                token_set = bool(tok)
                db_state = repository.get_offset_state(db)
        except Exception as exc:  # noqa: BLE001
            db_state = {"last_error": type(exc).__name__}
    return {
        "flag_enabled": flags.is_enabled("telegram_bot"),
        "token_configured": token_set,
        "poller": poller_snap,
        "last_poll_at": str(db_state.get("last_poll_at")) if db_state.get("last_poll_at") else None,
        "last_update_id": db_state.get("last_update_id", 0),
        "last_error": poller_snap.get("last_error") or db_state.get("last_error"),
    }


def send_admin_test_message(chat_id: str | int, text: str = "RoadGuard AI two-way bot test message.") -> BotApiResult:
    """Send a synchronous test message via the bot client using configured credentials."""
    with SessionLocal() as db:
        tok, default_cid = alerts_service.telegram_credentials(db)
    target = str(chat_id or default_cid or "").strip()
    if not tok:
        return BotApiResult(ok=False, error="TELEGRAM_BOT_TOKEN not configured.")
    if not target:
        return BotApiResult(ok=False, error="Target chat ID not configured.")
    logger.info("Sending admin Telegram bot test message to %s", mask_chat_id(target))
    return TelegramBotClient().send_message(tok, target, text)
