"""
telegram_find_chat_id.py — helper to discover your Telegram chat ID via getUpdates.

Usage:
    python scripts/telegram_find_chat_id.py
    python scripts/telegram_find_chat_id.py --write
"""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path
from typing import Any, Dict, List, Tuple

import requests
from dotenv import load_dotenv

REPO_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = REPO_ROOT / "backend"
ENV_FILE = BACKEND_DIR / ".env"

if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.utils.telegram import api_base  # noqa: E402


def _extract_chats(updates: List[Dict[str, Any]]) -> List[Tuple[str, str, str]]:
    seen: Dict[str, Tuple[str, str, str]] = {}
    for upd in updates:
        msg = (
            upd.get("message")
            or upd.get("edited_message")
            or upd.get("channel_post")
            or (upd.get("my_chat_member") or {})
        )
        chat = msg.get("chat") if isinstance(msg, dict) else None
        if not isinstance(chat, dict) or "id" not in chat:
            continue
        cid = str(chat["id"])
        ctype = str(chat.get("type") or "unknown")
        name = str(chat.get("title") or chat.get("first_name") or "unknown")
        seen[cid] = (cid, ctype, name)
    return list(seen.values())


def _write_chat_id(env_path: Path, chat_id: str) -> None:
    lines = env_path.read_text(encoding="utf-8").splitlines() if env_path.exists() else []
    replaced = False
    new_lines: List[str] = []
    for line in lines:
        if line.strip().startswith("TELEGRAM_CHAT_ID="):
            new_lines.append(f"TELEGRAM_CHAT_ID={chat_id}")
            replaced = True
        else:
            new_lines.append(line)
    if not replaced:
        if new_lines and new_lines[-1] != "":
            new_lines.append("")
        new_lines.append(f"TELEGRAM_CHAT_ID={chat_id}")
    env_path.write_text("\n".join(new_lines) + "\n", encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser(description="Find Telegram chat ID from getUpdates.")
    parser.add_argument(
        "--write",
        action="store_true",
        help="Write TELEGRAM_CHAT_ID to backend/.env after explicit confirmation.",
    )
    args = parser.parse_args()

    if ENV_FILE.exists():
        load_dotenv(ENV_FILE, override=False)

    token = os.getenv("TELEGRAM_BOT_TOKEN", "").strip()
    if not token:
        print("TELEGRAM_BOT_TOKEN is EMPTY. Set it in backend/.env first.")
        return 1

    url = f"{api_base()}/bot{token}/getUpdates"
    try:
        resp = requests.get(url, timeout=15)
    except requests.exceptions.RequestException as exc:
        print(f"Could not reach Telegram API ({type(exc).__name__}).")
        return 1

    try:
        data = resp.json()
    except ValueError:
        print(f"Telegram API returned non-JSON response (HTTP {resp.status_code}).")
        return 1

    if not resp.ok or not data.get("ok"):
        desc = data.get("description") or f"HTTP {resp.status_code}"
        print(f"Telegram API error: {desc}")
        return 1

    chats = _extract_chats(data.get("result") or [])
    if not chats:
        print('No updates found. open @roadguard_aalerts_bot, press Start, send "hi", rerun.')
        return 0

    for cid, ctype, name in chats:
        print(f"chat_id={cid}  type={ctype}  name={name}")

    if args.write:
        target_id = chats[-1][0]
        reply = input(f"Update TELEGRAM_CHAT_ID in {ENV_FILE.name} with chat #{len(chats)}? [y/N]: ").strip().lower()
        if reply in {"y", "yes"}:
            _write_chat_id(ENV_FILE, target_id)
            print(f"Updated TELEGRAM_CHAT_ID in {ENV_FILE} (other lines preserved).")
        else:
            print("Aborted; backend/.env was not modified.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
