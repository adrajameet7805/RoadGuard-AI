"""
send_telegram_test.py — verify Telegram alerting via the app's exact code path.

Usage:
    python scripts/send_telegram_test.py
    python scripts/send_telegram_test.py --snapshot path/to/image.jpg
"""

from __future__ import annotations

import argparse
import datetime as dt
import os
import sys
import tempfile
from pathlib import Path
from typing import Optional

from dotenv import load_dotenv

REPO_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = REPO_ROOT / "backend"
ENV_FILE = BACKEND_DIR / ".env"

if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

if ENV_FILE.exists():
    load_dotenv(ENV_FILE, override=False)

from app.config import SNAPSHOTS_DIR  # noqa: E402
from app.db.database import SessionLocal, init_db  # noqa: E402
from app.services.alerts import telegram_credentials  # noqa: E402
from app.utils import telegram  # noqa: E402


def _mask(val: str) -> str:
    v = (val or "").strip()
    if not v:
        return "EMPTY"
    tail = v[-4:] if len(v) >= 4 else v
    return f"SET (...{tail})"


def _find_snapshot(explicit: Optional[str]) -> tuple[Optional[Path], bool]:
    """Return (snapshot_path, is_temp_file)."""
    if explicit:
        return Path(explicit), False
    if SNAPSHOTS_DIR.exists():
        for p in sorted(SNAPSHOTS_DIR.iterdir(), reverse=True):
            if p.is_file() and p.suffix.lower() in {".jpg", ".jpeg", ".png"}:
                return p, False

    try:
        import cv2
        import numpy as np

        tmp = Path(tempfile.gettempdir()) / "roadguard_telegram_test.jpg"
        img = np.zeros((180, 320, 3), dtype=np.uint8)
        cv2.putText(img, "RoadGuard AI Test", (28, 95), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 200, 255), 2)
        if cv2.imwrite(str(tmp), img):
            return tmp, True
    except Exception:  # noqa: BLE001
        pass
    return None, False


def main() -> int:
    parser = argparse.ArgumentParser(description="Send a real Telegram test via RoadGuard AI's alert code.")
    parser.add_argument("--snapshot", default=None, help="Optional snapshot image path for sendPhoto test.")
    args = parser.parse_args()

    init_db()
    with SessionLocal() as db:
        token, chat_id = telegram_credentials(db)

    print(f"TELEGRAM_BOT_TOKEN: {_mask(token)}")
    print(f"TELEGRAM_CHAT_ID  : {_mask(chat_id)}")

    if not token or not chat_id:
        print("Result: FAILED (bot token or chat ID is missing).")
        return 1

    text_res = telegram.send_message(
        token,
        chat_id,
        "RoadGuard AI: CLI test message. Telegram alerting path is verified.",
    )
    print(f"sendMessage -> ok={text_res.ok}" + (f" error={text_res.error}" if not text_res.ok else ""))
    if not text_res.ok:
        return 1

    snap_path, is_temp = _find_snapshot(args.snapshot)
    if snap_path is not None and snap_path.is_file():
        try:
            caption = telegram.build_alert_text(
                severity="Medium",
                confidence=70.0,
                short_label="Test alert (CLI verification)",
                explanation="Simulated Telegram snapshot check from send_telegram_test.py.",
                when=dt.datetime.utcnow().strftime("%Y-%m-%d %H:%M UTC"),
                location_label="Verification check",
                lat=None,
                lng=None,
                incident_id="test_cli_snapshot",
                is_sample=True,
            )
            photo_res = telegram.send_photo(token, chat_id, str(snap_path), caption)
            print(
                f"sendPhoto   -> ok={photo_res.ok}"
                + (f" error={photo_res.error}" if not photo_res.ok else "")
            )
            if not photo_res.ok:
                return 1
        finally:
            if is_temp:
                snap_path.unlink(missing_ok=True)
    else:
        print("sendPhoto   -> skipped (no snapshot image available)")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
