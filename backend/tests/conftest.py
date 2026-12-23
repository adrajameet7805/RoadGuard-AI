"""Shared fixtures: a throw-away, fully migrated SQLite database per test."""
import os
import sys
import tempfile
import types
from pathlib import Path

# The app reads these at import time, so they must be set BEFORE any `app` import.
# Tests therefore never touch your real roadguard.db or data/ folder.
_TMP = tempfile.mkdtemp(prefix="roadguard-test-")
os.environ.setdefault("ROADGUARD_DATA_DIR", _TMP)
os.environ.setdefault("ROADGUARD_DB_PATH", os.path.join(_TMP, "api-test.db"))
# Isolate tests from any local backend/.env alert credentials so test assertions stay deterministic.
os.environ["TELEGRAM_BOT_TOKEN"] = ""
os.environ["TELEGRAM_CHAT_ID"] = ""
os.environ["DISCORD_WEBHOOK_URL"] = ""

# ultralytics (YOLO + PyTorch) is only needed to run the REAL model. If it is not
# installed, a stub lets the API import; tests inject a fake detector instead.
try:
    import ultralytics  # noqa: F401
except ImportError:
    _stub = types.ModuleType("ultralytics")
    class _NoYOLO:
        def __init__(self, *a, **k):
            raise RuntimeError("ultralytics is not installed (test stub)")
    _stub.YOLO = _NoYOLO
    sys.modules["ultralytics"] = _stub

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.db.migrate import run_migrations  # noqa: E402


@pytest.fixture
def db_path(tmp_path):
    path = tmp_path / "test.db"
    run_migrations(path)
    return path


@pytest.fixture
def db(db_path):
    engine = create_engine(f"sqlite:///{db_path}", connect_args={"check_same_thread": False})
    session = sessionmaker(bind=engine)()
    yield session
    session.close()
    engine.dispose()
