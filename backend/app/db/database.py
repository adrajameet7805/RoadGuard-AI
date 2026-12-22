"""
database.py — SQLite engine + session factory.

SQLite is used because it is free, zero-config, and ships with Python —
perfect for a laptop-only college project. `check_same_thread=False` is
required because the video processor runs in a background thread while
FastAPI's event loop runs in the main thread; each piece of code still
gets its OWN session (see get_db / SessionLocal usage), so this is safe.
"""

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker, declarative_base

from app.config import DB_PATH

SQLALCHEMY_DATABASE_URL = f"sqlite:///{DB_PATH}"

engine = create_engine(
    SQLALCHEMY_DATABASE_URL,
    connect_args={"check_same_thread": False},
)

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
    """Create all tables. Safe to call every startup (no-op if they exist)."""
    from app.db import models  # noqa: F401 (ensures models are registered on Base)
    from app.db.migrate import run_migrations

    # 1) Versioned, additive, data-preserving migrations are the source of
    #    truth for the schema (see app/db/migrate.py).
    run_migrations(DB_PATH)
    # 2) create_all is kept as a harmless safety net: every table already
    #    exists after step 1, so it does nothing to existing data.
    Base.metadata.create_all(bind=engine)
