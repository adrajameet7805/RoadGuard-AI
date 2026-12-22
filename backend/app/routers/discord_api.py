"""discord_api.py — server env status and real test-message dispatch for Discord alerts."""

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app import flags
from app.db.database import get_db
from app.services.alerts import discord_enabled, discord_webhook
from app.utils import discord

router = APIRouter(prefix="/api/discord", tags=["discord"])


@router.get("/status")
def status(db: Session = Depends(get_db)):
    url = discord_webhook()
    return {
        "flag_enabled": flags.is_enabled("discord_alerts"),
        "configured": bool(url),
        "enabled": discord_enabled(db),
        "masked_webhook": discord.mask_webhook(url) if url else None,
    }


@router.post("/test")
def send_test():
    if not flags.is_enabled("discord_alerts"):
        raise HTTPException(
            400,
            "Discord alerts feature flag is OFF. Set ROADGUARD_FLAG_DISCORD_ALERTS=true on the server first.",
        )
    url = discord_webhook()
    if not url:
        raise HTTPException(
            400,
            "DISCORD_WEBHOOK_URL environment variable is not set on the server.",
        )
    result = discord.send_test_message(url)
    if not result.ok:
        raise HTTPException(502, discord.sanitize_text(result.error or "Discord test failed", url))
    return {"ok": True, "message": "Test alert sent. Check your Discord channel."}
