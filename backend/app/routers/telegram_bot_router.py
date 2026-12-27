"""telegram_bot_router.py — isolated admin API endpoints for the two-way Telegram bot.

All endpoints return HTTP 404 when ROADGUARD_FLAG_TELEGRAM_BOT is OFF.
When ROADGUARD_FLAG_AUTH=true, AuthEnforcementMiddleware enforces the 'admin' role
for unmapped /api/* prefixes automatically.
"""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app import flags
from app.db.database import get_db
from app.telegram_bot import manager, repository
from app.telegram_bot.security import VALID_LANGS, VALID_ROLES, hash_chat_id, mask_chat_id

router = APIRouter(prefix="/api/telegram-bot", tags=["telegram-bot"])


def _require_flag(db: Session) -> None:
    if not flags.is_enabled("telegram_bot"):
        raise HTTPException(404, "Not Found")
    repository.ensure_bot_tables(bind_engine=db.get_bind())


class BotUserUpsertRequest(BaseModel):
    chat_id: str = Field(..., min_length=1, max_length=64)
    role: str = Field("subscriber")
    display_label: Optional[str] = Field(None, max_length=80)
    lang: str = Field("en")
    subscribed: bool = False
    digest: bool = False
    blocked: bool = False


class BotUserPatchRequest(BaseModel):
    role: Optional[str] = None
    display_label: Optional[str] = Field(None, max_length=80)
    lang: Optional[str] = None
    subscribed: Optional[bool] = None
    digest: Optional[bool] = None
    blocked: Optional[bool] = None


class BotTestMessageRequest(BaseModel):
    chat_id: Optional[str] = Field(None, max_length=64)


class BotPurgeRequest(BaseModel):
    older_than_days: Optional[int] = Field(None, ge=0, le=3650)


@router.get("/status")
def bot_status(db: Session = Depends(get_db)):
    _require_flag(db)
    return manager.get_status()


@router.get("/users")
def get_bot_users(db: Session = Depends(get_db)):
    _require_flag(db)
    users = repository.list_users(db)
    # Never expose full raw chat_id outside masked representation + opaque hash ref
    safe_users = [
        {
            "user_ref": hash_chat_id(u["chat_id"]),
            "chat_id_masked": u["chat_id_masked"],
            "role": u["role"],
            "display_label": u["display_label"],
            "lang": u["lang"],
            "subscribed": u["subscribed"],
            "digest": u["digest"],
            "blocked": u["blocked"],
            "muted_until": str(u["muted_until"]) if u.get("muted_until") else None,
            "created_at": str(u["created_at"]) if u.get("created_at") else None,
        }
        for u in users
    ]
    return {"users": safe_users}


@router.post("/users")
def upsert_bot_user(payload: BotUserUpsertRequest, db: Session = Depends(get_db)):
    _require_flag(db)
    if payload.role not in VALID_ROLES:
        raise HTTPException(422, f"Invalid role. Must be one of {VALID_ROLES}.")
    if payload.lang not in VALID_LANGS:
        raise HTTPException(422, f"Invalid language. Must be one of {VALID_LANGS}.")
    user = repository.upsert_user(
        db,
        payload.chat_id.strip(),
        role=payload.role,
        display_label=payload.display_label,
        lang=payload.lang,
        subscribed=payload.subscribed,
        digest=payload.digest,
        blocked=payload.blocked,
    )
    repository.record_audit(
        db,
        "admin_user_upserted",
        chat_id=payload.chat_id.strip(),
        actor_role="admin",
        detail=f"role={payload.role}, blocked={payload.blocked}",
    )
    return {
        "ok": True,
        "user": {
            "user_ref": hash_chat_id(user["chat_id"]),
            "chat_id_masked": mask_chat_id(user["chat_id"]),
            "role": user["role"],
            "display_label": user["display_label"],
            "lang": user["lang"],
            "subscribed": user["subscribed"],
            "digest": user["digest"],
            "blocked": user["blocked"],
        },
    }


@router.patch("/users/{user_ref}")
def patch_bot_user(user_ref: str, payload: BotUserPatchRequest, db: Session = Depends(get_db)):
    _require_flag(db)
    fields = payload.model_dump(exclude_none=True)
    if "role" in fields and fields["role"] not in VALID_ROLES:
        raise HTTPException(422, f"Invalid role. Must be one of {VALID_ROLES}.")
    if "lang" in fields and fields["lang"] not in VALID_LANGS:
        raise HTTPException(422, f"Invalid language. Must be one of {VALID_LANGS}.")
    chat_id = repository.resolve_chat_id_by_ref(db, user_ref)
    if chat_id is None:
        raise HTTPException(404, "Bot user not found.")
    updated = repository.update_user_fields(db, chat_id, **fields)
    if updated is None:
        raise HTTPException(404, "Bot user not found.")
    repository.record_audit(
        db,
        "admin_user_updated",
        chat_id=chat_id,
        actor_role="admin",
        detail=", ".join(f"{k}={v}" for k, v in fields.items()),
    )
    return {
        "ok": True,
        "user": {
            "user_ref": hash_chat_id(updated["chat_id"]),
            "chat_id_masked": mask_chat_id(updated["chat_id"]),
            "role": updated["role"],
            "display_label": updated["display_label"],
            "lang": updated["lang"],
            "subscribed": updated["subscribed"],
            "digest": updated["digest"],
            "blocked": updated["blocked"],
        },
    }


@router.delete("/users/{user_ref}")
def remove_bot_user(user_ref: str, db: Session = Depends(get_db)):
    _require_flag(db)
    chat_id = repository.resolve_chat_id_by_ref(db, user_ref)
    if chat_id is None:
        raise HTTPException(404, "Bot user not found.")
    deleted = repository.delete_user(db, chat_id)
    if not deleted:
        raise HTTPException(404, "Bot user not found.")
    repository.record_audit(db, "admin_user_deleted", chat_id=chat_id, actor_role="admin")
    return {"ok": True}


@router.get("/reports")
def get_bot_reports(db: Session = Depends(get_db)):
    _require_flag(db)
    return {"reports": repository.list_reports(db)}


@router.get("/audit")
def get_bot_audit(db: Session = Depends(get_db)):
    _require_flag(db)
    return {"entries": repository.list_audit_logs(db)}


@router.post("/test-message")
def post_test_message(payload: BotTestMessageRequest, db: Session = Depends(get_db)):
    _require_flag(db)
    res = manager.send_admin_test_message(payload.chat_id or "")
    if not res.ok:
        raise HTTPException(502, res.error or "Failed to send Telegram test message.")
    return {"ok": True, "message": "Test message sent."}


@router.post("/purge")
def post_purge_personal_data(payload: BotPurgeRequest, db: Session = Depends(get_db)):
    _require_flag(db)
    result = repository.purge_personal_data(db, older_than_days=payload.older_than_days)
    repository.record_audit(
        db,
        "admin_personal_data_purged",
        actor_role="admin",
        detail=f"older_than_days={payload.older_than_days}, media_deleted={result['media_deleted']}",
    )
    return {"ok": True, **result}
