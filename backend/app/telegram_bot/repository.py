"""Database repository for the isolated two-way Telegram bot.

Rules:
- Read/write ONLY to the bot's own tables (`telegram_*`).
- Core tables (`incidents`, `uploads`, `settings`) are read-only here; any
  incident review action goes through `app.db.history.change_status`.
- Never stores or logs raw bot tokens; audit logs store masked chat IDs only.
"""

from __future__ import annotations

import datetime as dt
import json
from pathlib import Path
from typing import Any, Optional

from sqlalchemy import func, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from app.config import DB_PATH, DATA_DIR
from app.db import crud
from app.db.database import engine as default_engine
from app.db.migrate import rollback_migration, run_migrations
from app.db.models import Incident, Upload
from app.telegram_bot.security import VALID_LANGS, VALID_ROLES, hash_chat_id, mask_chat_id

MIGRATIONS_DIR = Path(__file__).resolve().parent / "migrations"
BOT_MEDIA_DIR = DATA_DIR / "telegram_bot_media"


def ensure_bot_tables(bind_engine: Optional[Engine] = None, db_path: Optional[Path] = None) -> list[str]:
    """Apply the additive 0009 migration on SQLite via app.db.migrate, or DDL on Postgres."""
    eng = bind_engine or default_engine
    if db_path is not None or eng.dialect.name == "sqlite":
        target = Path(db_path) if db_path is not None else Path(eng.url.database or str(DB_PATH))
        return run_migrations(target, migrations_dir=MIGRATIONS_DIR)

    # PostgreSQL / non-SQLite fallback: idempotent DDL mirroring 0009_telegram_bot.sql
    stmts = [
        """CREATE TABLE IF NOT EXISTS telegram_users (
            chat_id TEXT PRIMARY KEY,
            role TEXT NOT NULL DEFAULT 'subscriber',
            display_label TEXT,
            lang TEXT NOT NULL DEFAULT 'en',
            subscribed INTEGER NOT NULL DEFAULT 0,
            digest INTEGER NOT NULL DEFAULT 0,
            muted_until TIMESTAMP,
            blocked INTEGER NOT NULL DEFAULT 0,
            created_at TIMESTAMP NOT NULL,
            updated_at TIMESTAMP NOT NULL
        )""",
        """CREATE TABLE IF NOT EXISTS telegram_chat_state (
            chat_id TEXT PRIMARY KEY,
            flow TEXT NOT NULL,
            step TEXT NOT NULL,
            data_json TEXT NOT NULL DEFAULT '{}',
            expires_at TIMESTAMP NOT NULL,
            updated_at TIMESTAMP NOT NULL
        )""",
        """CREATE TABLE IF NOT EXISTS telegram_reports (
            id TEXT PRIMARY KEY,
            chat_id TEXT,
            chat_id_hash TEXT NOT NULL,
            media_type TEXT NOT NULL,
            media_path TEXT,
            file_sha256 TEXT NOT NULL,
            location_lat DOUBLE PRECISION,
            location_lng DOUBLE PRECISION,
            summary TEXT,
            status TEXT NOT NULL DEFAULT 'Unverified, user-submitted',
            created_at TIMESTAMP NOT NULL
        )""",
        "CREATE INDEX IF NOT EXISTS ix_telegram_reports_sha ON telegram_reports (file_sha256)",
        "CREATE INDEX IF NOT EXISTS ix_telegram_reports_hash_time ON telegram_reports (chat_id_hash, created_at)",
        """CREATE TABLE IF NOT EXISTS telegram_bot_audit (
            id SERIAL PRIMARY KEY,
            event TEXT NOT NULL,
            chat_id_masked TEXT,
            actor_role TEXT,
            target_id TEXT,
            detail TEXT,
            created_at TIMESTAMP NOT NULL
        )""",
        "CREATE INDEX IF NOT EXISTS ix_telegram_bot_audit_created_at ON telegram_bot_audit (created_at)",
        """CREATE TABLE IF NOT EXISTS telegram_offsets (
            id INTEGER PRIMARY KEY,
            last_update_id BIGINT NOT NULL DEFAULT 0,
            lock_owner TEXT,
            lock_expires_at TIMESTAMP,
            last_poll_at TIMESTAMP,
            last_error TEXT,
            updated_at TIMESTAMP NOT NULL
        )""",
        """CREATE TABLE IF NOT EXISTS telegram_watcher_state (
            incident_id TEXT PRIMARY KEY,
            notified_status TEXT NOT NULL,
            notified_at TIMESTAMP NOT NULL
        )""",
    ]
    with eng.begin() as conn:
        for s in stmts:
            conn.execute(text(s))
    return ["0009"]


def rollback_bot_tables(db_path: Optional[Path] = None) -> bool:
    target = Path(db_path) if db_path is not None else Path(DB_PATH)
    return rollback_migration(target, "0009", down_dir=MIGRATIONS_DIR / "down")


def _utcnow() -> dt.datetime:
    return dt.datetime.utcnow().replace(microsecond=0)


def _parse_dt(val: Any) -> Optional[dt.datetime]:
    if val is None or isinstance(val, dt.datetime):
        return val
    try:
        return dt.datetime.fromisoformat(str(val))
    except ValueError:
        return None


# ---------------------------------------------------------------------------
# Users & Roles
# ---------------------------------------------------------------------------

def get_user(db: Session, chat_id: str | int) -> Optional[dict[str, Any]]:
    row = db.execute(
        text(
            "SELECT chat_id, role, display_label, lang, subscribed, digest, muted_until, blocked, created_at, updated_at "
            "FROM telegram_users WHERE chat_id = :cid"
        ),
        {"cid": str(chat_id)},
    ).mappings().first()
    if row is None:
        return None
    d = dict(row)
    d["subscribed"] = bool(d["subscribed"])
    d["digest"] = bool(d["digest"])
    d["blocked"] = bool(d["blocked"])
    d["muted_until"] = _parse_dt(d.get("muted_until"))
    d["created_at"] = _parse_dt(d.get("created_at"))
    d["updated_at"] = _parse_dt(d.get("updated_at"))
    return d


def list_users(db: Session) -> list[dict[str, Any]]:
    rows = db.execute(
        text(
            "SELECT chat_id, role, display_label, lang, subscribed, digest, muted_until, blocked, created_at, updated_at "
            "FROM telegram_users ORDER BY created_at DESC"
        )
    ).mappings().all()
    out = []
    for row in rows:
        d = dict(row)
        d["chat_id_masked"] = mask_chat_id(d["chat_id"])
        d["subscribed"] = bool(d["subscribed"])
        d["digest"] = bool(d["digest"])
        d["blocked"] = bool(d["blocked"])
        out.append(d)
    return out


def upsert_user(
    db: Session,
    chat_id: str | int,
    *,
    role: str = "subscriber",
    display_label: Optional[str] = None,
    lang: str = "en",
    subscribed: bool = False,
    digest: bool = False,
    blocked: bool = False,
) -> dict[str, Any]:
    cid = str(chat_id).strip()
    if role not in VALID_ROLES:
        raise ValueError(f"Invalid role '{role}'")
    if lang not in VALID_LANGS:
        lang = "en"
    now = _utcnow()
    existing = get_user(db, cid)
    if existing is None:
        db.execute(
            text(
                "INSERT INTO telegram_users "
                "(chat_id, role, display_label, lang, subscribed, digest, muted_until, blocked, created_at, updated_at) "
                "VALUES (:cid, :role, :lbl, :lang, :sub, :dig, NULL, :blk, :now, :now)"
            ),
            {
                "cid": cid,
                "role": role,
                "lbl": (display_label or "")[:80] or None,
                "lang": lang,
                "sub": 1 if subscribed else 0,
                "dig": 1 if digest else 0,
                "blk": 1 if blocked else 0,
                "now": now,
            },
        )
    else:
        db.execute(
            text(
                "UPDATE telegram_users SET role=:role, display_label=COALESCE(:lbl, display_label), "
                "lang=:lang, subscribed=:sub, digest=:dig, blocked=:blk, updated_at=:now WHERE chat_id=:cid"
            ),
            {
                "cid": cid,
                "role": role,
                "lbl": display_label[:80] if display_label is not None else None,
                "lang": lang,
                "sub": 1 if subscribed else 0,
                "dig": 1 if digest else 0,
                "blk": 1 if blocked else 0,
                "now": now,
            },
        )
    db.commit()
    return get_user(db, cid)  # type: ignore[return-value]


def update_user_fields(db: Session, chat_id: str | int, **fields: Any) -> Optional[dict[str, Any]]:
    cid = str(chat_id).strip()
    existing = get_user(db, cid)
    if existing is None:
        return None
    allowed = {"role", "display_label", "lang", "subscribed", "digest", "muted_until", "blocked"}
    updates: dict[str, Any] = {"cid": cid, "now": _utcnow()}
    sets = ["updated_at = :now"]
    for k, v in fields.items():
        if k not in allowed:
            continue
        if k == "role" and v not in VALID_ROLES:
            raise ValueError(f"Invalid role '{v}'")
        if k == "lang" and v not in VALID_LANGS:
            raise ValueError(f"Invalid language '{v}'")
        if k in ("subscribed", "digest", "blocked"):
            v = 1 if bool(v) else 0
        sets.append(f"{k} = :{k}")
        updates[k] = v
    db.execute(text(f"UPDATE telegram_users SET {', '.join(sets)} WHERE chat_id = :cid"), updates)
    db.commit()
    return get_user(db, cid)


def delete_user(db: Session, chat_id: str | int) -> bool:
    res = db.execute(text("DELETE FROM telegram_users WHERE chat_id = :cid"), {"cid": str(chat_id)})
    db.commit()
    return (res.rowcount or 0) > 0


def resolve_chat_id_by_ref(db: Session, user_ref: str) -> Optional[str]:
    """Resolve an opaque user_ref (hash_chat_id) or literal chat_id to the stored chat_id."""
    ref = str(user_ref or "").strip()
    if not ref:
        return None
    direct = get_user(db, ref)
    if direct is not None:
        return str(direct["chat_id"])
    rows = db.execute(text("SELECT chat_id FROM telegram_users")).all()
    for (cid,) in rows:
        if hash_chat_id(cid) == ref:
            return str(cid)
    return None


def list_active_subscribers(db: Session, *, exclude_chat_id: Optional[str] = None) -> list[dict[str, Any]]:
    now = _utcnow()
    rows = db.execute(
        text(
            "SELECT chat_id, role, lang, muted_until FROM telegram_users "
            "WHERE blocked = 0 AND (subscribed = 1 OR role IN ('reviewer', 'admin'))"
        )
    ).mappings().all()
    out = []
    for r in rows:
        cid = str(r["chat_id"])
        if exclude_chat_id and cid == str(exclude_chat_id).strip():
            continue
        muted_until = _parse_dt(r["muted_until"])
        if muted_until is not None and muted_until > now:
            continue
        out.append({"chat_id": cid, "role": r["role"], "lang": r["lang"] or "en"})
    return out


# ---------------------------------------------------------------------------
# Audit log (masked chat IDs only)
# ---------------------------------------------------------------------------

def record_audit(
    db: Session,
    event: str,
    *,
    chat_id: Any = None,
    actor_role: Optional[str] = None,
    target_id: Optional[str] = None,
    detail: Optional[str] = None,
) -> None:
    db.execute(
        text(
            "INSERT INTO telegram_bot_audit (event, chat_id_masked, actor_role, target_id, detail, created_at) "
            "VALUES (:event, :masked, :role, :target, :detail, :now)"
        ),
        {
            "event": str(event)[:64],
            "masked": mask_chat_id(chat_id) if chat_id else None,
            "role": actor_role,
            "target": target_id,
            "detail": (detail or "")[:400] or None,
            "now": _utcnow(),
        },
    )
    db.commit()


def list_audit_logs(db: Session, limit: int = 50) -> list[dict[str, Any]]:
    rows = db.execute(
        text(
            "SELECT id, event, chat_id_masked, actor_role, target_id, detail, created_at "
            "FROM telegram_bot_audit ORDER BY id DESC LIMIT :lim"
        ),
        {"lim": int(limit)},
    ).mappings().all()
    return [dict(r) for r in rows]


# ---------------------------------------------------------------------------
# Poller offsets + atomic reload/multi-worker lease
# ---------------------------------------------------------------------------

def _ensure_offset_row(db: Session) -> None:
    row = db.execute(text("SELECT id FROM telegram_offsets WHERE id = 1")).first()
    if row is None:
        now = _utcnow()
        db.execute(
            text(
                "INSERT INTO telegram_offsets (id, last_update_id, lock_owner, lock_expires_at, last_poll_at, last_error, updated_at) "
                "VALUES (1, 0, NULL, NULL, NULL, NULL, :now)"
            ),
            {"now": now},
        )
        db.commit()


def acquire_poll_lease(db: Session, owner: str, ttl_seconds: int = 45) -> bool:
    """Acquire or renew singleton long-poll lease to prevent duplicate pollers under --reload."""
    _ensure_offset_row(db)
    now = _utcnow()
    expires = now + dt.timedelta(seconds=max(10, int(ttl_seconds)))
    res = db.execute(
        text(
            "UPDATE telegram_offsets "
            "SET lock_owner = :owner, lock_expires_at = :exp, updated_at = :now "
            "WHERE id = 1 AND (lock_owner IS NULL OR lock_owner = :owner OR lock_expires_at IS NULL OR lock_expires_at <= :now)"
        ),
        {"owner": owner, "exp": expires, "now": now},
    )
    db.commit()
    return (res.rowcount or 0) > 0


def release_poll_lease(db: Session, owner: str) -> None:
    db.execute(
        text(
            "UPDATE telegram_offsets SET lock_owner = NULL, lock_expires_at = NULL, updated_at = :now "
            "WHERE id = 1 AND lock_owner = :owner"
        ),
        {"owner": owner, "now": _utcnow()},
    )
    db.commit()


def get_offset_state(db: Session) -> dict[str, Any]:
    _ensure_offset_row(db)
    row = db.execute(
        text(
            "SELECT last_update_id, lock_owner, lock_expires_at, last_poll_at, last_error, updated_at "
            "FROM telegram_offsets WHERE id = 1"
        )
    ).mappings().first()
    return dict(row) if row else {"last_update_id": 0}


def save_poll_progress(
    db: Session,
    *,
    last_update_id: Optional[int] = None,
    last_error: Optional[str] = None,
) -> None:
    _ensure_offset_row(db)
    now = _utcnow()
    if last_update_id is not None:
        db.execute(
            text(
                "UPDATE telegram_offsets SET last_update_id = :uid, last_poll_at = :now, "
                "last_error = :err, updated_at = :now WHERE id = 1"
            ),
            {"uid": int(last_update_id), "err": last_error, "now": now},
        )
    else:
        db.execute(
            text(
                "UPDATE telegram_offsets SET last_poll_at = :now, last_error = :err, updated_at = :now WHERE id = 1"
            ),
            {"err": last_error, "now": now},
        )
    db.commit()


# ---------------------------------------------------------------------------
# Read-only queries on core Incident / Upload tables
# ---------------------------------------------------------------------------

def get_latest_confirmed_incident(db: Session) -> Optional[Incident]:
    return (
        db.query(Incident)
        .filter(Incident.status == "confirmed", Incident.is_near_miss.is_(False))
        .order_by(Incident.created_at.desc())
        .first()
    )


def get_incident_by_id(db: Session, incident_id: str) -> Optional[Incident]:
    return db.query(Incident).filter(Incident.id == incident_id).first()


def list_pending_incidents(db: Session, limit: int = 5) -> list[Incident]:
    return (
        db.query(Incident)
        .filter(
            Incident.is_near_miss.is_(False),
            Incident.status.in_(["pending_review", "unverified"]),
        )
        .order_by(Incident.created_at.desc())
        .limit(max(1, min(10, int(limit))))
        .all()
    )


def get_last_analysis_time(db: Session) -> Optional[dt.datetime]:
    row = (
        db.query(Upload.completed_at, Upload.created_at)
        .filter(Upload.status == "completed")
        .order_by(Upload.completed_at.desc(), Upload.created_at.desc())
        .first()
    )
    if row is None:
        return None
    return row[0] or row[1]


def get_incident_stats(db: Session, *, since: Optional[dt.datetime] = None) -> dict[str, int]:
    """Return confirmed, false_alarm, unverified, pending_review and SEPARATE near_misses."""
    base = db.query(Incident.status, func.count(Incident.id)).filter(Incident.is_near_miss.is_(False))
    if since is not None:
        base = base.filter(Incident.created_at >= since)
    counts = {status: int(cnt) for status, cnt in base.group_by(Incident.status).all()}

    nm_q = db.query(func.count(Incident.id)).filter(Incident.is_near_miss.is_(True))
    if since is not None:
        nm_q = nm_q.filter(Incident.created_at >= since)
    near_misses = int(nm_q.scalar() or 0)

    rep_q = db.execute(
        text(
            "SELECT COUNT(*) FROM telegram_reports"
            + (" WHERE created_at >= :since" if since is not None else "")
        ),
        {"since": since} if since is not None else {},
    ).scalar()

    return {
        "confirmed": counts.get("confirmed", 0),
        "false_alarm": counts.get("false_alarm", 0),
        "unverified": counts.get("unverified", 0),
        "pending_review": counts.get("pending_review", 0),
        "near_misses": near_misses,
        "user_reports_unverified": int(rep_q or 0),
    }


def list_reports(db: Session, limit: int = 50) -> list[dict[str, Any]]:
    rows = db.execute(
        text(
            "SELECT id, media_type, media_path, location_lat, location_lng, summary, status, created_at "
            "FROM telegram_reports ORDER BY created_at DESC LIMIT :lim"
        ),
        {"lim": int(limit)},
    ).mappings().all()
    return [dict(r) for r in rows]


def purge_personal_data(db: Session, *, older_than_days: Optional[int] = None) -> dict[str, int]:
    """Purge chat IDs, chat state, and bot-uploaded media files."""
    cutoff = _utcnow() - dt.timedelta(days=int(older_than_days)) if older_than_days is not None else None
    media_deleted = 0

    if cutoff is None:
        rows = db.execute(text("SELECT media_path FROM telegram_reports WHERE media_path IS NOT NULL")).all()
        db.execute(text("UPDATE telegram_reports SET chat_id = NULL, media_path = NULL"))
        state_res = db.execute(text("DELETE FROM telegram_chat_state"))
    else:
        rows = db.execute(
            text("SELECT media_path FROM telegram_reports WHERE created_at <= :c AND media_path IS NOT NULL"),
            {"c": cutoff},
        ).all()
        db.execute(
            text("UPDATE telegram_reports SET chat_id = NULL, media_path = NULL WHERE created_at <= :c"),
            {"c": cutoff},
        )
        state_res = db.execute(text("DELETE FROM telegram_chat_state WHERE updated_at <= :c"), {"c": cutoff})

    for (raw_path,) in rows:
        if not raw_path:
            continue
        p = Path(str(raw_path))
        try:
            if p.is_file() and p.resolve().is_relative_to(BOT_MEDIA_DIR.resolve()):
                p.unlink(missing_ok=True)
                media_deleted += 1
        except OSError:
            pass

    db.commit()
    return {
        "media_deleted": media_deleted,
        "states_cleared": int(state_res.rowcount or 0),
    }


def decode_json_list(raw: Any) -> list[str]:
    if not raw:
        return []
    if isinstance(raw, list):
        return [str(x) for x in raw]
    try:
        parsed = json.loads(str(raw))
        return [str(x) for x in parsed] if isinstance(parsed, list) else []
    except ValueError:
        return []


def clear_chat_state(db: Session, chat_id: str | int) -> None:
    db.execute(text("DELETE FROM telegram_chat_state WHERE chat_id = :cid"), {"cid": str(chat_id)})
    db.commit()
