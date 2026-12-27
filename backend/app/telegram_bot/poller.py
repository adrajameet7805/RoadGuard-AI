"""Isolated long-polling loop (getUpdates) with DB lease lock and backoff.

Key guarantees:
- Prevents double polling under `uvicorn --reload` or multiple workers using an atomic DB lease.
- Handles HTTP 409 Conflict with a single warning log line + exponential backoff (never a crash loop).
- Runs handlers in a bounded ThreadPoolExecutor with per-chat locks so one chat never blocks another.
- Never prints or logs the bot token or full chat IDs.
"""

from __future__ import annotations

import logging
import os
import threading
import uuid
from concurrent.futures import ThreadPoolExecutor
from typing import Callable, Optional

from sqlalchemy.orm import Session

from app.db import settings_store
from app.services import alerts as alerts_service
from app.telegram_bot import repository
from app.telegram_bot.client import OutboundSendQueue, TelegramBotClient
from app.telegram_bot.handlers import BotDispatcher
from app.telegram_bot.security import sanitize_log_text

logger = logging.getLogger("roadguard.telegram_bot.poller")


class TelegramBotPoller:
    """Single background daemon polling loop isolated from core detection/alerts."""

    def __init__(
        self,
        *,
        session_factory: Callable[[], Session],
        client: Optional[TelegramBotClient] = None,
        outbound: Optional[OutboundSendQueue] = None,
        dispatcher: Optional[BotDispatcher] = None,
        poll_timeout: Optional[int] = None,
        worker_count: int = 4,
    ) -> None:
        self.session_factory = session_factory
        self.client = client or TelegramBotClient()
        self.outbound = outbound or OutboundSendQueue()
        self.dispatcher = dispatcher or BotDispatcher(
            client=self.client,
            outbound=self.outbound,
            session_factory=self.session_factory,
        )
        self.poll_timeout = poll_timeout
        self.worker_count = max(2, int(worker_count))
        self.owner_id = f"pid-{os.getpid()}-{uuid.uuid4().hex[:8]}"

        self._stop = threading.Event()
        self._thread: Optional[threading.Thread] = None
        self._pool: Optional[ThreadPoolExecutor] = None
        self._conflict_logged = False
        self._running = False
        self._last_error: Optional[str] = None
        self._lease_lost = False

    def is_running(self) -> bool:
        return self._thread is not None and self._thread.is_alive()

    def status_snapshot(self) -> dict[str, object]:
        return {
            "running": self.is_running(),
            "owner_id": self.owner_id,
            "outbound_pending": self.outbound.pending_count(),
            "last_error": self._last_error,
        }

    def start(self) -> None:
        if self.is_running():
            return
        self._stop.clear()
        self._conflict_logged = False
        self.outbound.start()
        self._pool = ThreadPoolExecutor(max_workers=self.worker_count, thread_name_prefix="tg-bot-worker")
        self._thread = threading.Thread(
            target=self._run_loop,
            name="roadguard-tg-poller",
            daemon=True,
        )
        self._thread.start()

    def stop(self, timeout: float = 5.0) -> None:
        self._stop.set()
        if self._thread is not None and self._thread.is_alive():
            self._thread.join(timeout=timeout)
        self.outbound.stop(timeout=min(2.0, timeout))
        if self._pool is not None:
            self._pool.shutdown(wait=False, cancel_futures=True)
            self._pool = None
        try:
            with self.session_factory() as db:
                repository.release_poll_lease(db, self.owner_id)
        except Exception:  # noqa: BLE001
            pass

    def poll_once(self) -> tuple[bool, int]:
        """Run a single getUpdates cycle cleanly. Returns (ok, processed_count).

        Exposed for deterministic testing without spinning infinite sleeps.
        """
        with self.session_factory() as db:
            token, _ = alerts_service.telegram_credentials(db)
            if not token:
                self._last_error = "TELEGRAM_BOT_TOKEN not set"
                return False, 0

            timeout_val = self.poll_timeout
            if timeout_val is None:
                timeout_val = int(settings_store.get(db, "telegram_bot_poll_timeout_seconds") or 30)

            lease_ttl = max(30, timeout_val + 20)
            if not repository.acquire_poll_lease(db, self.owner_id, ttl_seconds=lease_ttl):
                self._last_error = "Another worker holds the poll lease"
                return False, 0

            offset_row = repository.get_offset_state(db)
            offset = int(offset_row.get("last_update_id") or 0)
            next_offset = offset + 1 if offset > 0 else 0

        res = self.client.get_updates(token, offset=next_offset, timeout=timeout_val)
        if not res.ok:
            safe_err = sanitize_log_text(res.error or f"HTTP {res.status_code}", token=token)
            self._last_error = safe_err
            with self.session_factory() as db:
                repository.save_poll_progress(db, last_error=safe_err)
            if res.status_code == 409:
                if not self._conflict_logged:
                    logger.warning(
                        "Telegram getUpdates returned 409 Conflict (another poller instance active); backing off cleanly."
                    )
                    self._conflict_logged = True
            else:
                logger.warning("Telegram getUpdates failed: %s", safe_err)
            return False, 0

        self._conflict_logged = False
        self._last_error = None
        updates = res.result if isinstance(res.result, list) else []
        max_uid = offset
        processed = 0
        for upd in updates:
            if not isinstance(upd, dict):
                continue
            uid = upd.get("update_id")
            if isinstance(uid, int) and uid > max_uid:
                max_uid = uid
            if self._pool is not None:
                self._pool.submit(self._safe_dispatch, upd, token)
            else:
                self._safe_dispatch(upd, token)
            processed += 1

        with self.session_factory() as db:
            repository.save_poll_progress(db, last_update_id=max_uid if max_uid > offset else None, last_error=None)
        return True, processed

    def _safe_dispatch(self, update: dict, token: str) -> None:
        try:
            self.dispatcher.process_update(update, token)
        except Exception as exc:  # noqa: BLE001 — isolated bot errors must never propagate
            logger.warning("Telegram update handler error (%s)", type(exc).__name__)

    def _run_loop(self) -> None:
        backoff = 2.0
        while not self._stop.is_set():
            try:
                ok, _ = self.poll_once()
                if ok:
                    backoff = 2.0
                    continue
            except Exception as exc:  # noqa: BLE001 — isolated loop must never crash host process
                self._last_error = type(exc).__name__
                logger.warning("Telegram bot poller cycle failed (%s)", type(exc).__name__)

            # Exponential backoff on 409 / missing token / network failure
            if self._stop.wait(timeout=backoff):
                break
            backoff = min(60.0, backoff * 2.0)
