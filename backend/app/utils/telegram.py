"""
telegram.py — optional, 100% free accident alerts via the Telegram Bot API.

Setup (free, ~2 minutes): message @BotFather on Telegram, create a bot,
copy the token into the TELEGRAM_BOT_TOKEN env var; message your new bot
once, then fetch https://api.telegram.org/bot<token>/getUpdates to find
your chat_id, and set TELEGRAM_CHAT_ID. No billing, no API key purchase.
"""

import logging

import requests

from app.config import TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID

logger = logging.getLogger("roadguard.telegram")

TELEGRAM_API_URL = "https://api.telegram.org/bot{token}/sendMessage"
TELEGRAM_PHOTO_URL = "https://api.telegram.org/bot{token}/sendPhoto"


def is_configured() -> bool:
    return bool(TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID)


def send_accident_alert(incident, snapshot_path: str = None) -> bool:
    """Best-effort send; never raises — a failed alert must not crash the
    detection pipeline. Returns True on apparent success."""
    if not is_configured():
        logger.info("Telegram not configured; skipping alert.")
        return False

    text = (
        f"RoadGuard AI alert\n"
        f"Severity: {incident.severity}\n"
        f"Confidence: {incident.confidence:.0f}%\n"
        f"Location: {incident.location_label or 'unknown'}\n"
        f"Time: {incident.created_at}\n"
        f"Incident ID: {incident.id}"
    )

    try:
        if snapshot_path:
            with open(snapshot_path, "rb") as f:
                resp = requests.post(
                    TELEGRAM_PHOTO_URL.format(token=TELEGRAM_BOT_TOKEN),
                    data={"chat_id": TELEGRAM_CHAT_ID, "caption": text},
                    files={"photo": f},
                    timeout=10,
                )
        else:
            resp = requests.post(
                TELEGRAM_API_URL.format(token=TELEGRAM_BOT_TOKEN),
                data={"chat_id": TELEGRAM_CHAT_ID, "text": text},
                timeout=10,
            )
        return resp.ok
    except Exception as exc:  # noqa: BLE001 — alerting must never raise
        # Never log str(exc): Requests exceptions often embed the full bot-token URL.
        logger.warning("Telegram alert failed (%s).", type(exc).__name__)
        return False


# ===========================================================================
# Phase 2 additions (the functions above are unchanged and still work).
# These take the token / chat id as ARGUMENTS, because they are now entered by
# the user in Settings and stored in the database, instead of only in .env.
# Every send is a real HTTPS request to the free Telegram Bot API.
# ===========================================================================
import os
from typing import NamedTuple, Optional


class TelegramResult(NamedTuple):
    ok: bool
    error: Optional[str] = None     # user-facing message when ok is False


def api_base() -> str:
    # Read at call time. Normally https://api.telegram.org; tests point it at a local server.
    return os.getenv("TELEGRAM_API_BASE", "https://api.telegram.org").rstrip("/")


def maps_link(lat: float, lng: float) -> str:
    return f"https://www.google.com/maps?q={lat:.6f},{lng:.6f}"


def _call(token: str, method: str, data: dict, files: Optional[dict] = None) -> TelegramResult:
    url = f"{api_base()}/bot{token}/{method}"
    try:
        resp = requests.post(url, data=data, files=files, timeout=15)
    except requests.exceptions.RequestException as exc:
        # NEVER include str(exc): it contains the URL, i.e. the secret token.
        return TelegramResult(False, "Could not reach Telegram. Check your internet connection "
                                     f"and try again. ({type(exc).__name__})")
    try:
        payload = resp.json()
    except ValueError:
        payload = {}
    if resp.ok and payload.get("ok"):
        return TelegramResult(True)
    description = payload.get("description") or f"HTTP {resp.status_code}"
    hint = ""
    if resp.status_code in (401, 404):
        hint = " Check that the bot token is correct."
    elif "chat not found" in description.lower():
        hint = " Check the chat ID, and send your bot a message first so it is allowed to reply."
    return TelegramResult(False, f"Telegram rejected the request: {description}.{hint}")


def send_message(token: str, chat_id: str, text: str) -> TelegramResult:
    return _call(token, "sendMessage", {"chat_id": chat_id, "text": text})


def send_photo(token: str, chat_id: str, photo_path: Optional[str], caption: str) -> TelegramResult:
    if not photo_path:
        return send_message(token, chat_id, caption)
    try:
        with open(photo_path, "rb") as fh:
            return _call(token, "sendPhoto",
                         {"chat_id": chat_id, "caption": caption[:1000]}, files={"photo": fh})
    except OSError:
        # snapshot missing -> still deliver the text so the alert is not lost
        return send_message(token, chat_id, caption)


def build_alert_text(*, severity: str, confidence: float, short_label: str, explanation: str,
                     when: str, location_label: Optional[str], lat: Optional[float],
                     lng: Optional[float], incident_id: str, is_sample: bool) -> str:
    lines = []
    if is_sample:
        lines.append("SAMPLE DATA (simulated, not a real event)")
    lines += [
        f"RoadGuard AI: {severity} severity incident ({confidence:.0f}% rule score)",
        f"Why: {short_label}",
        f"Time: {when}",
    ]
    if lat is not None and lng is not None:
        lines.append(f"Location: {location_label or 'unnamed'}")
        lines.append(f"Map: {maps_link(lat, lng)}")
    else:
        lines.append("Location: not provided")
    lines.append(f"ID: {incident_id}")
    lines.append("")
    lines.append(explanation)
    text = "\n".join(lines)
    return text if len(text) <= 1000 else text[:997] + "..."
