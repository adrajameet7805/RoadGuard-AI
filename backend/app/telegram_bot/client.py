"""Telegram Bot API HTTP transport + rate-limited outbound send queue.

All network failures are handled cleanly without logging the bot token or full chat ID.
Reads TELEGRAM_API_BASE at call time so tests can point to a local mock server.
"""

from __future__ import annotations

import logging
import os
import queue
import threading
import time
from collections import deque
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, NamedTuple, Optional

import requests

from app.telegram_bot.security import MAX_TELEGRAM_FILE_BYTES, mask_chat_id, sanitize_log_text

logger = logging.getLogger("roadguard.telegram_bot.client")


class BotApiResult(NamedTuple):
    ok: bool
    result: Any = None
    status_code: int = 0
    error: Optional[str] = None
    retry_after: float = 0.0


def api_base() -> str:
    return os.getenv("TELEGRAM_API_BASE", "https://api.telegram.org").rstrip("/")


class TelegramBotClient:
    """Thin HTTP wrapper around the free Telegram Bot API."""

    def __init__(self, timeout: float = 15.0) -> None:
        self.timeout = timeout
        self._local = threading.local()

    def _session(self) -> requests.Session:
        sess = getattr(self._local, "session", None)
        if sess is None:
            sess = requests.Session()
            self._local.session = sess
        return sess

    def call(
        self,
        token: str,
        method: str,
        *,
        json_payload: Optional[dict[str, Any]] = None,
        data: Optional[dict[str, Any]] = None,
        files: Optional[dict[str, Any]] = None,
        timeout: Optional[float] = None,
    ) -> BotApiResult:
        if not token:
            return BotApiResult(ok=False, error="Telegram token not configured.")
        url = f"{api_base()}/bot{token}/{method}"
        try:
            resp = self._session().post(
                url,
                json=json_payload,
                data=data,
                files=files,
                timeout=timeout or self.timeout,
            )
            status = resp.status_code
            try:
                body = resp.json()
            except ValueError:
                body = None

            if isinstance(body, dict) and body.get("ok") is True:
                return BotApiResult(ok=True, result=body.get("result"), status_code=status)

            retry_after = 0.0
            err_msg = f"HTTP {status}"
            if isinstance(body, dict):
                params = body.get("parameters") or {}
                if isinstance(params, dict) and params.get("retry_after") is not None:
                    try:
                        retry_after = float(params["retry_after"])
                    except (TypeError, ValueError):
                        retry_after = 0.0
                if body.get("description"):
                    err_msg = sanitize_log_text(body["description"], token=token)
            return BotApiResult(
                ok=False,
                status_code=status,
                error=err_msg,
                retry_after=retry_after,
            )
        except requests.RequestException as exc:
            # Never log str(exc) because Requests can include the full token URL.
            return BotApiResult(
                ok=False,
                status_code=0,
                error=f"Network error ({type(exc).__name__})",
            )

    def get_updates(self, token: str, *, offset: int = 0, timeout: int = 30) -> BotApiResult:
        payload = {
            "offset": offset,
            "timeout": timeout,
            "allowed_updates": ["message", "callback_query"],
        }
        return self.call(
            token,
            "getUpdates",
            json_payload=payload,
            timeout=float(timeout) + 10.0,
        )

    def send_message(
        self,
        token: str,
        chat_id: str | int,
        text: str,
        *,
        parse_mode: Optional[str] = "HTML",
        reply_markup: Optional[dict[str, Any]] = None,
    ) -> BotApiResult:
        payload: dict[str, Any] = {
            "chat_id": str(chat_id),
            "text": text,
            "disable_web_page_preview": True,
        }
        if parse_mode:
            payload["parse_mode"] = parse_mode
        if reply_markup is not None:
            payload["reply_markup"] = reply_markup
        return self.call(token, "sendMessage", json_payload=payload)

    def send_photo(
        self,
        token: str,
        chat_id: str | int,
        photo_path: str | Path,
        caption: str = "",
        *,
        parse_mode: Optional[str] = "HTML",
        reply_markup: Optional[dict[str, Any]] = None,
    ) -> BotApiResult:
        import json as _json

        p = Path(photo_path)
        if not p.is_file():
            return BotApiResult(ok=False, error="Snapshot file missing.")
        data: dict[str, Any] = {
            "chat_id": str(chat_id),
            "caption": caption[:1024],
        }
        if parse_mode:
            data["parse_mode"] = parse_mode
        if reply_markup is not None:
            data["reply_markup"] = _json.dumps(reply_markup)
        with p.open("rb") as fh:
            return self.call(token, "sendPhoto", data=data, files={"photo": fh}, timeout=20.0)

    def edit_message_text(
        self,
        token: str,
        chat_id: str | int,
        message_id: int,
        text: str,
        *,
        parse_mode: Optional[str] = "HTML",
        reply_markup: Optional[dict[str, Any]] = None,
    ) -> BotApiResult:
        payload: dict[str, Any] = {
            "chat_id": str(chat_id),
            "message_id": int(message_id),
            "text": text,
            "disable_web_page_preview": True,
        }
        if parse_mode:
            payload["parse_mode"] = parse_mode
        if reply_markup is not None:
            payload["reply_markup"] = reply_markup
        return self.call(token, "editMessageText", json_payload=payload)

    def answer_callback_query(
        self,
        token: str,
        callback_query_id: str,
        *,
        text: Optional[str] = None,
        show_alert: bool = False,
    ) -> BotApiResult:
        payload: dict[str, Any] = {
            "callback_query_id": str(callback_query_id),
            "show_alert": show_alert,
        }
        if text:
            payload["text"] = text[:200]
        return self.call(token, "answerCallbackQuery", json_payload=payload)

    def download_file(
        self,
        token: str,
        file_id: str,
        dest_path: str | Path,
        max_bytes: int = MAX_TELEGRAM_FILE_BYTES,
    ) -> tuple[bool, Optional[str], int]:
        """Fetch file_path via getFile and stream up to max_bytes to dest_path."""
        meta = self.call(token, "getFile", json_payload={"file_id": file_id})
        if not meta.ok or not isinstance(meta.result, dict):
            return False, meta.error or "getFile failed", 0
        file_size = meta.result.get("file_size")
        if isinstance(file_size, int) and file_size > max_bytes:
            return False, f"File exceeds {max_bytes // (1024 * 1024)} MB Telegram limit.", 0
        rel_path = meta.result.get("file_path")
        if not rel_path or ".." in str(rel_path):
            return False, "Invalid Telegram file path.", 0
        dl_url = f"{api_base()}/file/bot{token}/{rel_path}"
        total = 0
        try:
            with self._session().get(dl_url, stream=True, timeout=30.0) as resp:
                if resp.status_code != 200:
                    return False, f"File download failed (HTTP {resp.status_code}).", 0
                out = Path(dest_path)
                out.parent.mkdir(parents=True, exist_ok=True)
                with out.open("wb") as fh:
                    for chunk in resp.iter_content(chunk_size=65536):
                        if not chunk:
                            continue
                        total += len(chunk)
                        if total > max_bytes:
                            fh.close()
                            out.unlink(missing_ok=True)
                            return False, f"File exceeds {max_bytes // (1024 * 1024)} MB limit.", total
                        fh.write(chunk)
            return True, None, total
        except requests.RequestException as exc:
            return False, f"Download error ({type(exc).__name__})", total


@dataclass
class _OutboundItem:
    chat_id: str
    fn: Callable[[], BotApiResult]
    on_complete: Optional[Callable[[BotApiResult], None]] = None
    ready_at: float = 0.0
    retries_left: int = 2
    created_at: float = field(default_factory=time.monotonic)


class OutboundSendQueue:
    """Thread-safe outbound dispatcher respecting Telegram rate limits.

    - ~1 msg/sec per chat (configurable)
    - ~28 msg/sec global ceiling
    - Respects HTTP 429 retry_after without stalling other chats
    """

    def __init__(
        self,
        *,
        per_chat_interval: float = 1.0,
        global_max_per_sec: int = 28,
        max_queue_size: int = 500,
    ) -> None:
        self.per_chat_interval = per_chat_interval
        self.global_max_per_sec = max(1, int(global_max_per_sec))
        self.max_queue_size = max_queue_size
        self._lock = threading.Lock()
        self._cv = threading.Condition(self._lock)
        self._pending: deque[_OutboundItem] = deque()
        self._chat_next_allowed: dict[str, float] = {}
        self._global_timestamps: deque[float] = deque()
        self._stop = threading.Event()
        self._thread: Optional[threading.Thread] = None

    def start(self) -> None:
        with self._lock:
            if self._thread is not None and self._thread.is_alive():
                return
            self._stop.clear()
            self._thread = threading.Thread(
                target=self._run,
                name="roadguard-tg-outbound",
                daemon=True,
            )
            self._thread.start()

    def stop(self, timeout: float = 3.0) -> None:
        self._stop.set()
        with self._lock:
            self._cv.notify_all()
            t = self._thread
        if t is not None and t.is_alive():
            t.join(timeout=timeout)

    def enqueue(
        self,
        chat_id: str | int,
        fn: Callable[[], BotApiResult],
        *,
        on_complete: Optional[Callable[[BotApiResult], None]] = None,
    ) -> bool:
        cid = str(chat_id)
        with self._lock:
            if len(self._pending) >= self.max_queue_size:
                logger.warning("Telegram outbound queue full; dropping message for %s", mask_chat_id(cid))
                return False
            self._pending.append(_OutboundItem(chat_id=cid, fn=fn, on_complete=on_complete))
            self._cv.notify_all()
        return True

    def pending_count(self) -> int:
        with self._lock:
            return len(self._pending)

    def _pick_ready_item(self, now: float) -> tuple[Optional[_OutboundItem], float]:
        """Select the first item whose chat cooldown and global budget allow sending."""
        if not self._pending:
            return None, 0.5

        cutoff = now - 1.0
        while self._global_timestamps and self._global_timestamps[0] <= cutoff:
            self._global_timestamps.popleft()

        if len(self._global_timestamps) >= self.global_max_per_sec:
            wait_global = max(0.01, (self._global_timestamps[0] + 1.0) - now)
            return None, wait_global

        earliest_wait = 0.5
        for idx, item in enumerate(self._pending):
            chat_ready = max(item.ready_at, self._chat_next_allowed.get(item.chat_id, 0.0))
            if chat_ready <= now:
                del self._pending[idx]
                self._global_timestamps.append(now)
                self._chat_next_allowed[item.chat_id] = now + self.per_chat_interval
                return item, 0.0
            earliest_wait = min(earliest_wait, chat_ready - now)

        return None, max(0.01, earliest_wait)

    def _run(self) -> None:
        while not self._stop.is_set():
            item: Optional[_OutboundItem] = None
            with self._lock:
                while not self._stop.is_set():
                    now = time.monotonic()
                    item, wait_sec = self._pick_ready_item(now)
                    if item is not None:
                        break
                    self._cv.wait(timeout=wait_sec)
            if self._stop.is_set() or item is None:
                break

            try:
                res = item.fn()
            except Exception as exc:  # noqa: BLE001 — isolated outbound worker must never die
                logger.warning(
                    "Telegram outbound send raised %s for %s",
                    type(exc).__name__,
                    mask_chat_id(item.chat_id),
                )
                res = BotApiResult(ok=False, error=type(exc).__name__)

            if not res.ok and res.status_code == 429 and item.retries_left > 0:
                delay = max(1.0, min(60.0, float(res.retry_after or 2.0)))
                logger.warning(
                    "Telegram rate limited (429) for %s; retrying in %.1fs",
                    mask_chat_id(item.chat_id),
                    delay,
                )
                with self._lock:
                    next_ts = time.monotonic() + delay
                    self._chat_next_allowed[item.chat_id] = next_ts
                    item.ready_at = next_ts
                    item.retries_left -= 1
                    self._pending.append(item)
                    self._cv.notify_all()
                continue

            if not res.ok:
                logger.warning(
                    "Telegram send failed for %s: %s",
                    mask_chat_id(item.chat_id),
                    res.error or f"HTTP {res.status_code}",
                )

            if item.on_complete is not None:
                try:
                    item.on_complete(res)
                except Exception:  # noqa: BLE001
                    pass
