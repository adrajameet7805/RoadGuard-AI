"""Per-chat multi-step state machine persistence (`telegram_chat_state`)."""

from __future__ import annotations

import datetime as dt
import json
from typing import Any, Optional

from sqlalchemy import text
from sqlalchemy.orm import Session

DEFAULT_STATE_TTL_MINUTES = 10


def _utcnow() -> dt.datetime:
    return dt.datetime.utcnow().replace(microsecond=0)


def _parse_dt(val: Any) -> Optional[dt.datetime]:
    if val is None or isinstance(val, dt.datetime):
        return val
    try:
        return dt.datetime.fromisoformat(str(val))
    except ValueError:
        return None


def get_chat_state(db: Session, chat_id: str | int) -> Optional[dict[str, Any]]:
    """Return active non-expired state for chat_id, deleting expired entries automatically."""
    cid = str(chat_id)
    row = db.execute(
        text(
            "SELECT chat_id, flow, step, data_json, expires_at, updated_at "
            "FROM telegram_chat_state WHERE chat_id = :cid"
        ),
        {"cid": cid},
    ).mappings().first()
    if row is None:
        return None
    expires_at = _parse_dt(row["expires_at"])
    if expires_at is not None and expires_at <= _utcnow():
        clear_chat_state(db, cid)
        return None
    try:
        data = json.loads(row["data_json"] or "{}")
        if not isinstance(data, dict):
            data = {}
    except ValueError:
        data = {}
    return {
        "chat_id": cid,
        "flow": row["flow"],
        "step": row["step"],
        "data": data,
        "expires_at": expires_at,
    }


def set_chat_state(
    db: Session,
    chat_id: str | int,
    *,
    flow: str,
    step: str,
    data: Optional[dict[str, Any]] = None,
    ttl_minutes: int = DEFAULT_STATE_TTL_MINUTES,
) -> dict[str, Any]:
    cid = str(chat_id)
    now = _utcnow()
    expires = now + dt.timedelta(minutes=max(1, int(ttl_minutes)))
    payload = json.dumps(data or {})
    existing = db.execute(
        text("SELECT 1 FROM telegram_chat_state WHERE chat_id = :cid"),
        {"cid": cid},
    ).first()
    if existing is None:
        db.execute(
            text(
                "INSERT INTO telegram_chat_state (chat_id, flow, step, data_json, expires_at, updated_at) "
                "VALUES (:cid, :flow, :step, :data, :exp, :now)"
            ),
            {"cid": cid, "flow": flow, "step": step, "data": payload, "exp": expires, "now": now},
        )
    else:
        db.execute(
            text(
                "UPDATE telegram_chat_state SET flow = :flow, step = :step, data_json = :data, "
                "expires_at = :exp, updated_at = :now WHERE chat_id = :cid"
            ),
            {"cid": cid, "flow": flow, "step": step, "data": payload, "exp": expires, "now": now},
        )
    db.commit()
    return {"chat_id": cid, "flow": flow, "step": step, "data": data or {}, "expires_at": expires}


def clear_chat_state(db: Session, chat_id: str | int) -> None:
    db.execute(text("DELETE FROM telegram_chat_state WHERE chat_id = :cid"), {"cid": str(chat_id)})
    db.commit()
