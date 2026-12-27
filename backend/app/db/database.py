"""
database.py — SQLite engine + session factory (with optional DATABASE_URL support).

SQLite is the default because it is free, zero-config, and ships with Python —
perfect for a laptop-only deployment. `check_same_thread=False` is passed only
for SQLite because background video threads run alongside FastAPI's event loop.
Setting `DATABASE_URL` allows connecting an external SQLAlchemy database (for
example PostgreSQL) in cloud deployments.
"""

import os
from pathlib import Path
from typing import Optional, Tuple

from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker, declarative_base

from app.config import DB_PATH


def resolve_database_url(
    db_url_env: Optional[str] = None,
    default_db_path: Path = DB_PATH,
) -> Tuple[str, Optional[Path]]:
    """Resolve SQLAlchemy URL from DATABASE_URL or fall back to local SQLite DB_PATH."""
    raw = (os.getenv("DATABASE_URL", "") if db_url_env is None else db_url_env).strip()
    if not raw:
        return f"sqlite:///{default_db_path}", default_db_path

    if raw.startswith("postgres://"):
        raw = "postgresql://" + raw[len("postgres://") :]

    if raw.startswith("sqlite:///"):
        sqlite_target = raw[len("sqlite:///") :]
        if sqlite_target and sqlite_target != ":memory:":
            return raw, Path(sqlite_target)
        return raw, None

    if raw.startswith("sqlite://"):
        return raw, None

    return raw, None


SQLALCHEMY_DATABASE_URL, _SQLITE_MIGRATION_PATH = resolve_database_url()
_IS_SQLITE = SQLALCHEMY_DATABASE_URL.startswith("sqlite")

engine = create_engine(
    SQLALCHEMY_DATABASE_URL,
    connect_args={"check_same_thread": False} if _IS_SQLITE else {},
)

if _IS_SQLITE:
    @event.listens_for(engine, "connect")
    def _configure_sqlite(dbapi_conn, _connection_record):
        cur = dbapi_conn.cursor()
        try:
            cur.execute("PRAGMA busy_timeout=5000")
        except Exception:  # noqa: BLE001 — e.g. read-only handles
            pass
        finally:
            cur.close()

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

Base = declarative_base()


def get_db():
    """FastAPI dependency — yields a request-scoped session."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def init_db():
    """Apply additive SQLite migrations (when on SQLite) and ensure tables exist."""
    from app.db import models  # noqa: F401 (ensures models are registered on Base)
    from app.db.migrate import run_migrations

    if _SQLITE_MIGRATION_PATH is not None:
        run_migrations(_SQLITE_MIGRATION_PATH)
    Base.metadata.create_all(bind=engine)
