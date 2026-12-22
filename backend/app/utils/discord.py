"""
discord.py — free Discord webhook alerts with snapshot evidence, timeout, retry,
and 429 rate-limit handling.

Secrets (DISCORD_WEBHOOK_URL) are read from environment variables only, never
stored in SQLite, never returned to browsers, and always masked before logging.
"""

import json
import logging
import os
import re
import time
from pathlib import Path
from typing import Callable, Iterable, NamedTuple, Optional

import requests

from app.utils.telegram import maps_link

logger = logging.getLogger("roadguard.discord")

DISCORD_WEBHOOK_ENV = "DISCORD_WEBHOOK_URL"
_WEBHOOK_RE = re.compile(r"(https?://[^/\s]+/api/webhooks/\d+/)([^\s/?#]+)", re.IGNORECASE)
_SEVERITY_COLOR = {"High": 0xEF4444, "Medium": 0xF59E0B, "Low": 0x10B981}
_MAX_RETRY_AFTER_S = 10.0


class DiscordResult(NamedTuple):
    ok: bool
    error: Optional[str] = None
    attempts: int = 1
    status_code: Optional[int] = None


def get_webhook_url() -> str:
    return os.getenv(DISCORD_WEBHOOK_ENV, "").strip()


def is_configured(webhook_url: Optional[str] = None) -> bool:
    url = get_webhook_url() if webhook_url is None else webhook_url.strip()
    return bool(url)


def mask_webhook(url: str) -> str:
    """Return a redacted representation preserving only the last 4 characters."""
    clean = (url or "").strip()
    if not clean:
        return ""
    m = _WEBHOOK_RE.match(clean)
    if m:
        token = m.group(2)
        tail = token[-4:] if len(token) > 4 else ""
        return f"{m.group(1)}****{tail}"
    if len(clean) <= 8:
        return "****"
    return f"{clean[:12]}...****{clean[-4:]}"


def sanitize_text(text: str, secret: Optional[str] = None) -> str:
    """Strip webhook URLs or explicit secret strings from error/log messages."""
    out = _WEBHOOK_RE.sub(lambda m: mask_webhook(m.group(0)), text or "")
    if secret:
        clean_secret = secret.strip()
        if clean_secret and clean_secret in out:
            out = out.replace(clean_secret, mask_webhook(clean_secret))
    return out


def build_discord_payload(
    *,
    severity: str,
    confidence: float,
    short_label: str,
    explanation: str,
    when: str,
    location_label: Optional[str],
    lat: Optional[float],
    lng: Optional[float],
    incident_id: str,
    is_sample: bool,
    probable_causes: Optional[Iterable[str]] = None,
) -> dict:
    """Build a Discord webhook JSON payload carrying the same evidence as Telegram."""
    prefix = "[SAMPLE DATA — simulated] " if is_sample else ""
    headline = f"{prefix}RoadGuard AI: {severity} severity incident ({confidence:.0f}% rule score)"

    fields = [
        {"name": "Why", "value": short_label or "Multi-signal trigger", "inline": False},
        {"name": "Time", "value": when, "inline": True},
        {"name": "Incident ID", "value": f"`{incident_id}`", "inline": True},
    ]
    if lat is not None and lng is not None:
        loc_text = f"{location_label or 'Unnamed'} ([Map]({maps_link(lat, lng)}))"
    else:
        loc_text = "Not provided"
    fields.append({"name": "Location", "value": loc_text, "inline": False})

    causes_list = [str(c) for c in probable_causes] if probable_causes else []
    if causes_list:
        fields.append({"name": "Probable cause", "value": ", ".join(causes_list), "inline": False})

    desc = (explanation or "")[:1800]
    embed = {
        "title": headline[:256],
        "description": desc,
        "color": _SEVERITY_COLOR.get(severity, 0x3B82F6),
        "fields": fields,
    }
    return {"content": headline[:2000], "embeds": [embed]}


def _parse_retry_after(resp: requests.Response) -> float:
    hdr = resp.headers.get("Retry-After")
    if hdr:
        try:
            return min(max(float(hdr), 0.0), _MAX_RETRY_AFTER_S)
        except ValueError:
            pass
    try:
        body = resp.json()
        if isinstance(body, dict) and body.get("retry_after") is not None:
            return min(max(float(body["retry_after"]), 0.0), _MAX_RETRY_AFTER_S)
    except (ValueError, TypeError):
        pass
    return 1.0


def send_alert(
    webhook_url: str,
    payload: dict,
    snapshot_path: Optional[str] = None,
    *,
    timeout: float = 10.0,
    max_retries: int = 2,
    sleep_fn: Callable[[float], None] = time.sleep,
) -> DiscordResult:
    """POST alert payload (with optional JPEG snapshot) handling timeouts, retries, and HTTP 429."""
    url = (webhook_url or "").strip()
    if not url:
        return DiscordResult(False, "Discord webhook URL is not configured.", attempts=0)

    total_attempts = max(1, 1 + int(max_retries))
    last_err = "Unknown Discord delivery failure"
    last_status: Optional[int] = None

    for attempt in range(1, total_attempts + 1):
        try:
            resp = _post_once(url, payload, snapshot_path, timeout=timeout)
            last_status = resp.status_code
            if resp.ok:
                return DiscordResult(True, attempts=attempt, status_code=resp.status_code)

            if resp.status_code == 429 and attempt < total_attempts:
                wait_s = _parse_retry_after(resp)
                logger.warning("Discord rate-limited (HTTP 429); retrying in %.2fs", wait_s)
                sleep_fn(wait_s)
                continue

            if 500 <= resp.status_code < 600 and attempt < total_attempts:
                sleep_fn(min(0.5 * attempt, 2.0))
                continue

            last_err = f"Discord rejected the webhook (HTTP {resp.status_code})."
            break
        except requests.exceptions.Timeout:
            last_err = f"Discord request timed out after {timeout:.0f}s."
            if attempt < total_attempts:
                sleep_fn(min(0.5 * attempt, 2.0))
                continue
        except requests.exceptions.RequestException as exc:
            # Never log str(exc) raw — Requests exceptions often embed the webhook URL.
            last_err = f"Could not reach Discord ({type(exc).__name__})."
            if attempt < total_attempts:
                sleep_fn(min(0.5 * attempt, 2.0))
                continue

    return DiscordResult(
        False,
        sanitize_text(last_err, url),
        attempts=attempt,
        status_code=last_status,
    )


def _post_once(
    url: str,
    payload: dict,
    snapshot_path: Optional[str],
    *,
    timeout: float,
) -> requests.Response:
    if snapshot_path:
        p = Path(snapshot_path)
        try:
            with open(p, "rb") as fh:
                return requests.post(
                    url,
                    data={"payload_json": json.dumps(payload)},
                    files={"file": (p.name or "snapshot.jpg", fh, "image/jpeg")},
                    timeout=timeout,
                )
        except OSError:
            pass  # snapshot missing -> still send JSON alert
    return requests.post(url, json=payload, timeout=timeout)


def send_test_message(webhook_url: str, *, timeout: float = 10.0) -> DiscordResult:
    payload = {
        "content": "RoadGuard AI: test message. If you can read this, Discord accident alerts are configured.",
    }
    return send_alert(webhook_url, payload, snapshot_path=None, timeout=timeout, max_retries=1)
