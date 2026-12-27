"""Security helpers for the isolated two-way Telegram bot:
- Secret/token scrubbing for logs
- Chat ID masking & hashing (zero raw chat IDs in audit logs)
- Strict role verification & callback payload validation
- Per-chat sliding-window rate limiter
- HTML escaping for Telegram HTML parse mode
"""

from __future__ import annotations

import hashlib
import html
import re
import threading
import time
from collections import defaultdict, deque
from typing import Any, Optional, Tuple

TELEGRAM_TOKEN_RE = re.compile(r"\b\d{8,10}:[A-Za-z0-9_-]{35}\b")
DISCORD_WEBHOOK_RE = re.compile(r"https?://(?:discord(?:app)?\.com)/api/webhooks/\d+/\S+")
INCIDENT_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,32}$")
VALID_LANGS = ("en", "hi", "gu")
VALID_ROLES = ("subscriber", "reviewer", "admin")
ROLE_RANK = {
    "unknown": 0,
    "subscriber": 1,
    "reviewer": 2,
    "admin": 3,
}

MAX_TEXT_LENGTH = 800
MAX_TELEGRAM_FILE_BYTES = 20 * 1024 * 1024  # Telegram getFile bot download limit (20 MB)


def mask_chat_id(chat_id: Any) -> str:
    """Return masked chat ID keeping only the last 4 characters."""
    raw = str(chat_id or "").strip()
    if not raw:
        return "EMPTY"
    if len(raw) <= 4:
        return "***"
    return f"***{raw[-4:]}"


def hash_chat_id(chat_id: Any) -> str:
    """Deterministic non-reversible hash for duplicate/rate checks without storing PII."""
    raw = str(chat_id or "").strip()
    return hashlib.sha256(f"rg-tg:{raw}".encode("utf-8")).hexdigest()


def sanitize_log_text(text: Any, token: Optional[str] = None) -> str:
    """Redact bot tokens, webhook URLs, and long secrets before writing any log or DB error."""
    out = str(text or "")
    if token:
        out = out.replace(token, "[REDACTED_TOKEN]")
    out = TELEGRAM_TOKEN_RE.sub("[REDACTED_TG_TOKEN]", out)
    out = DISCORD_WEBHOOK_RE.sub("[REDACTED_WEBHOOK]", out)
    return out


def escape_html(value: Any) -> str:
    """Escape dynamic text for Telegram parse_mode='HTML'."""
    if value is None:
        return ""
    return html.escape(str(value), quote=True)


def has_min_role(user_role: Optional[str], required_role: str) -> bool:
    """Server-side hierarchical role check."""
    return ROLE_RANK.get((user_role or "unknown").lower(), 0) >= ROLE_RANK.get(required_role, 99)


def extract_incoming_event(update: dict[str, Any]) -> Tuple[Optional[str], Optional[dict[str, Any]]]:
    """Ignore edited messages, channel posts, and bot-authored messages.

    Returns ("message", msg_dict), ("callback_query", cb_dict), or (None, None).
    """
    if not isinstance(update, dict):
        return None, None

    if "message" in update and isinstance(update["message"], dict):
        msg = update["message"]
        sender = msg.get("from") or {}
        chat = msg.get("chat") or {}
        if sender.get("is_bot") is True:
            return None, None
        # Only allow private/group chats, never channel posts
        if chat.get("type") == "channel":
            return None, None
        if not chat.get("id"):
            return None, None
        return "message", msg

    if "callback_query" in update and isinstance(update["callback_query"], dict):
        cb = update["callback_query"]
        sender = cb.get("from") or {}
        if sender.get("is_bot") is True:
            return None, None
        if not cb.get("id"):
            return None, None
        return "callback_query", cb

    # Explicitly ignore edited_message, channel_post, edited_channel_post, my_chat_member, etc.
    return None, None


def validate_text_length(text: Optional[str], limit: int = MAX_TEXT_LENGTH) -> Optional[str]:
    if text is None:
        return ""
    s = str(text)
    if len(s) > limit:
        return None
    return s


def parse_callback_data(raw: Any) -> Optional[Tuple[str, ...]]:
    """Validate and parse untrusted inline-keyboard callback payloads.

    Supported schemas:
      - menu:<command>                  (command in alnum/underscore, <= 24 chars)
      - rev:confirm:<incident_id>
      - rev:false_alarm:<incident_id>
    """
    if not isinstance(raw, str):
        return None
    data = raw.strip()
    if not data or len(data) > 64:
        return None
    parts = data.split(":")
    kind = parts[0]
    if kind == "menu" and len(parts) == 2:
        cmd = parts[1]
        if re.fullmatch(r"[a-z0-9_]{1,24}", cmd):
            return ("menu", cmd)
        return None
    if kind == "rev" and len(parts) == 3:
        action, inc_id = parts[1], parts[2]
        if action in ("confirm", "false_alarm") and INCIDENT_ID_RE.fullmatch(inc_id):
            return ("rev", action, inc_id)
        return None
    return None


class ChatRateLimiter:
    """Thread-safe independent per-chat sliding-window rate limiter."""

    def __init__(
        self,
        unknown_limit: int = 5,
        registered_limit: int = 25,
        window_seconds: float = 60.0,
    ) -> None:
        self.unknown_limit = unknown_limit
        self.registered_limit = registered_limit
        self.window_seconds = window_seconds
        self._lock = threading.Lock()
        self._events: dict[str, deque[float]] = defaultdict(deque)

    def allow(self, chat_id: Any, *, is_registered: bool, now: Optional[float] = None) -> bool:
        key = str(chat_id)
        limit = self.registered_limit if is_registered else self.unknown_limit
        ts = time.monotonic() if now is None else now
        cutoff = ts - self.window_seconds
        with self._lock:
            q = self._events[key]
            while q and q[0] <= cutoff:
                q.popleft()
            if len(q) >= limit:
                return False
            q.append(ts)
            return True
