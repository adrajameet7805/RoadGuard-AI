"""telegram_api.py — the Settings page's "Send test message" button (really sends)."""

from fastapi import APIRouter, Body, Depends, HTTPException
from sqlalchemy.orm import Session

from app.db import crud
from app.db.database import get_db
from app.models.schemas_v2 import TelegramTestIn
from app.services.alerts import telegram_credentials
from app.utils import telegram

router = APIRouter(prefix="/api/telegram", tags=["telegram"])


@router.get("/status")
def status(db: Session = Depends(get_db)):
    token, chat = telegram_credentials(db)
    return {"configured": bool(token and chat),
            "enabled": bool(crud.get_settings(db).telegram_enabled)}


@router.post("/test")
def send_test(payload: TelegramTestIn = Body(default_factory=TelegramTestIn),
              db: Session = Depends(get_db)):
    saved_token, saved_chat = telegram_credentials(db)
    token = (payload.bot_token or saved_token or "").strip()
    chat = (payload.chat_id or saved_chat or "").strip()
    if not token or not chat:
        raise HTTPException(400, "Enter a bot token and a chat ID first. Create a free bot with "
                                 "@BotFather, then message it once to get your chat ID.")
    result = telegram.send_message(
        token, chat,
        "RoadGuard AI: test message. If you can read this, accident alerts will reach this chat.")
    if not result.ok:
        raise HTTPException(502, result.error)
    return {"ok": True, "message": "Test message sent. Check your Telegram chat."}
