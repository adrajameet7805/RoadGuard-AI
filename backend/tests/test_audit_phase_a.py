"""Regression tests for Phase A security & correctness fixes (SEC-01 check, SEC-02, BUG-01)."""

import datetime as dt
import logging
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db import crud
from app.db.database import Base
from app.db.models import Incident
from app.models.schemas import IncidentOut
from app.utils import telegram


def test_sec01_plate_number_masked_when_auth_enabled(monkeypatch):
    inc = Incident(
        id="inc_sec01",
        created_at=dt.datetime.utcnow(),
        confidence=82.0,
        severity="High",
        triggered_rules='["collision_overlap"]',
        track_ids="[1, 2]",
        status="confirmed",
        plate_number="GJ01AB1234",
        plate_confidence=0.92,
        plate_status="detected",
    )

    monkeypatch.setenv("ROADGUARD_FLAG_AUTH", "false")
    out_off = IncidentOut.from_orm_decoded(inc)
    assert out_off.plate_masked == "GJ01****34"
    assert out_off.plate_number == "GJ01AB1234"

    monkeypatch.setenv("ROADGUARD_FLAG_AUTH", "true")
    out_on = IncidentOut.from_orm_decoded(inc)
    assert out_on.plate_masked == "GJ01****34"
    assert out_on.plate_number is None


def test_sec02_legacy_telegram_alert_does_not_log_bot_token_on_error(monkeypatch, caplog):
    secret = "999999999:" + "FAKE_SECRET_TOKEN_NEVER_LOG_ME"
    monkeypatch.setattr(telegram, "TELEGRAM_BOT_TOKEN", secret)
    monkeypatch.setattr(telegram, "TELEGRAM_CHAT_ID", "123456")

    def _boom(*args, **kwargs):
        raise ConnectionError(f"HTTPSConnectionPool host failed for https://api.telegram.org/bot{secret}/sendMessage")

    monkeypatch.setattr(telegram.requests, "post", _boom)
    inc = SimpleNamespace(
        id="inc_sec02",
        severity="High",
        confidence=90.0,
        location_label="Main Junction",
        created_at="2026-12-24T10:00:00",
    )

    with caplog.at_level(logging.WARNING, logger="roadguard.telegram"):
        ok = telegram.send_accident_alert(inc)

    assert ok is False
    joined = "\n".join(rec.getMessage() for rec in caplog.records)
    assert secret not in joined
    assert "api.telegram.org" not in joined
    assert "ConnectionError" in joined


def test_bug01_non_sqlite_analytics_timeseries_and_peak_hours_parity(tmp_path, monkeypatch):
    db_file = tmp_path / "analytics_dialect.db"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(bind=engine)

    # 19:00 UTC today shifts to hour 00 NEXT day in +05:30 IST (330 min)
    base_utc = dt.datetime.utcnow().replace(hour=19, minute=15, second=0, microsecond=0)
    with Session() as db:
        db.add_all([
            Incident(
                id="inc_d1",
                created_at=base_utc,
                confidence=80.0,
                severity="High",
                triggered_rules='["collision_overlap"]',
                track_ids="[1, 2]",
                status="pending_review",
                is_sample=False,
                is_near_miss=False,
            ),
            Incident(
                id="inc_d_nm",
                created_at=base_utc,
                confidence=25.0,
                severity="Low",
                triggered_rules='["sudden_speed_drop"]',
                track_ids="[3]",
                status="unverified",
                is_sample=False,
                is_near_miss=True,
            ),
        ])
        db.commit()

        sqlite_days_utc = crud.incidents_per_day(db, days=7, tz_offset_minutes=0)
        sqlite_days_ist = crud.incidents_per_day(db, days=7, tz_offset_minutes=330)
        sqlite_hrs_utc = crud.incidents_by_hour_of_day(db, tz_offset_minutes=0)
        sqlite_hrs_ist = crud.incidents_by_hour_of_day(db, tz_offset_minutes=330)

        # Simulate PostgreSQL dialect (must avoid SQLite strftime/datetime SQL and match parity)
        monkeypatch.setattr(crud, "_db_dialect_name", lambda _db: "postgresql")
        pg_days_utc = crud.incidents_per_day(db, days=7, tz_offset_minutes=0)
        pg_days_ist = crud.incidents_per_day(db, days=7, tz_offset_minutes=330)
        pg_hrs_utc = crud.incidents_by_hour_of_day(db, tz_offset_minutes=0)
        pg_hrs_ist = crud.incidents_by_hour_of_day(db, tz_offset_minutes=330)

        assert pg_days_utc == sqlite_days_utc
        assert pg_days_ist == sqlite_days_ist
        assert pg_hrs_utc == sqlite_hrs_utc
        assert pg_hrs_ist == sqlite_hrs_ist
        assert pg_hrs_utc[19]["count"] == 1
        assert pg_hrs_ist[0]["count"] == 1
        assert sum(h["count"] for h in pg_hrs_utc) == 1  # near-miss excluded
    engine.dispose()
