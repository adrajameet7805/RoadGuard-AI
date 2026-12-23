"""
Proves the migration system keeps existing data and is safe to re-run.
Run:  cd backend && pytest tests/test_migrations.py -v
"""
import sqlite3

import pytest

from app.db.migrate import MigrationError, run_migrations

# The tables exactly as the ORIGINAL project created them (before this upgrade).
LEGACY_SCHEMA = """
CREATE TABLE incidents (
    id VARCHAR NOT NULL PRIMARY KEY, created_at DATETIME, confidence FLOAT NOT NULL,
    severity VARCHAR NOT NULL, triggered_rules TEXT NOT NULL, explanation TEXT,
    track_ids TEXT NOT NULL, class_names TEXT, video_source VARCHAR, frame_index INTEGER,
    video_timestamp_seconds FLOAT, location_lat FLOAT, location_lng FLOAT,
    location_label VARCHAR, snapshot_path VARCHAR, clip_path VARCHAR, status VARCHAR,
    reviewed_at DATETIME);
CREATE TABLE app_settings (id INTEGER NOT NULL PRIMARY KEY, sensitivity FLOAT,
    telegram_enabled BOOLEAN, dark_mode_default BOOLEAN);
"""


def tables(path):
    with sqlite3.connect(path) as c:
        return {r[0] for r in c.execute("SELECT name FROM sqlite_master WHERE type='table'")}


def columns(path, table):
    with sqlite3.connect(path) as c:
        return [r[1] for r in c.execute(f"PRAGMA table_info({table})")]


def make_legacy_db(path):
    with sqlite3.connect(path) as c:
        c.executescript(LEGACY_SCHEMA)
        c.execute(
            "INSERT INTO incidents (id, confidence, severity, triggered_rules, explanation, "
            "track_ids, status, location_lat, location_lng) VALUES "
            "('abc123', 82.5, 'High', '[\"collision_overlap\"]', 'old text', '[1,2]', 'confirmed', 23.02, 72.57)"
        )
        c.execute("INSERT INTO app_settings VALUES (1, 1.3, 1, 1)")


def test_fresh_database_gets_every_table(tmp_path):
    path = tmp_path / "fresh.db"
    applied = run_migrations(path)
    assert applied == ["0001", "0002", "0003", "0004", "0005", "0006", "0007", "0008"]
    assert {"incidents", "app_settings", "cameras", "uploads", "reports",
            "settings", "action_history", "schema_migrations",
            "users", "login_attempts", "auth_audit_logs"} <= tables(path)


def test_rollback_0004_drops_columns_and_reapplies(tmp_path):
    from app.db.migrate import rollback_migration
    path = tmp_path / "rb.db"
    run_migrations(path)
    assert rollback_migration(path, "0008") is True
    assert "users" not in tables(path)
    assert run_migrations(path) == ["0008"]
    assert "users" in tables(path)
    assert {"plate_number", "plate_status", "plate_detected_at"} <= set(columns(path, "incidents"))
    assert rollback_migration(path, "0007") is True
    assert "plate_number" not in set(columns(path, "incidents"))
    assert run_migrations(path) == ["0007"]
    assert {"estimated_speed_kmh", "speed_error_kmh", "speed_note"} <= set(columns(path, "incidents"))
    assert "calibration_json" in set(columns(path, "cameras"))
    assert rollback_migration(path, "0006") is True
    assert "estimated_speed_kmh" not in set(columns(path, "incidents"))
    assert "calibration_json" not in set(columns(path, "cameras"))
    assert run_migrations(path) == ["0006"]
    assert {"rule_confidence", "model_confidence", "detector_mode"} <= set(columns(path, "incidents"))
    assert rollback_migration(path, "0005") is True
    assert "model_confidence" not in set(columns(path, "incidents"))
    assert run_migrations(path) == ["0005"]
    assert {"probable_causes", "is_near_miss"} <= set(columns(path, "incidents"))
    rolled = rollback_migration(path, "0004")
    assert rolled is True
    assert "probable_causes" not in set(columns(path, "incidents"))
    assert "is_near_miss" not in set(columns(path, "incidents"))
    assert run_migrations(path) == ["0004"]
    assert {"probable_causes", "is_near_miss"} <= set(columns(path, "incidents"))


def test_second_run_does_nothing(tmp_path):
    path = tmp_path / "x.db"
    run_migrations(path)
    assert run_migrations(path) == []


def test_existing_data_is_preserved(tmp_path):
    path = tmp_path / "legacy.db"
    make_legacy_db(path)
    run_migrations(path)
    with sqlite3.connect(path) as c:
        row = c.execute(
            "SELECT id, confidence, severity, explanation, status, location_lat, "
            "plain_explanation, is_sample FROM incidents").fetchone()
        settings = c.execute("SELECT sensitivity, telegram_enabled FROM app_settings").fetchone()
    assert row == ("abc123", 82.5, "High", "old text", "confirmed", 23.02, None, 0)
    assert settings == (1.3, 1)   # old settings untouched


def test_backup_is_created_for_existing_database(tmp_path):
    path = tmp_path / "legacy.db"
    make_legacy_db(path)
    run_migrations(path)
    backups = list(tmp_path.glob("legacy.db.bak-*"))
    assert len(backups) == 1
    # the backup is the PRE-migration state (no new columns)
    assert "plain_explanation" not in columns(backups[0], "incidents")


def test_fresh_database_needs_no_backup(tmp_path):
    run_migrations(tmp_path / "fresh.db")
    assert not list(tmp_path.glob("*.bak-*"))


def test_partially_applied_columns_are_skipped(tmp_path):
    """Simulates a half-migrated database: a column already exists."""
    path = tmp_path / "half.db"
    make_legacy_db(path)
    with sqlite3.connect(path) as c:
        c.execute("ALTER TABLE incidents ADD COLUMN plain_explanation TEXT")
    run_migrations(path)  # must not raise 'duplicate column'
    assert "short_label" in columns(path, "incidents")


def test_destructive_sql_is_rejected(tmp_path):
    mdir = tmp_path / "migs"
    mdir.mkdir()
    (mdir / "0001_bad.sql").write_text("DROP TABLE incidents;")
    with pytest.raises(MigrationError, match="forbidden"):
        run_migrations(tmp_path / "d.db", migrations_dir=mdir)


def test_failed_migration_rolls_back(tmp_path):
    mdir = tmp_path / "migs"
    mdir.mkdir()
    (mdir / "0001_half_bad.sql").write_text(
        "CREATE TABLE good (id INTEGER);\nCREATE TABLE bad (id INTEGER, ;")
    path = tmp_path / "r.db"
    with pytest.raises(MigrationError, match="rolled back"):
        run_migrations(path, migrations_dir=mdir)
    assert "good" not in tables(path)   # first statement was rolled back too


def test_orm_models_match_migrated_schema(db_path):
    """Drift guard: every ORM column must exist in the migrated database."""
    from app.db.database import Base
    from app.db import models  # noqa: F401
    for table in Base.metadata.sorted_tables:
        db_cols = set(columns(db_path, table.name))
        orm_cols = {c.name for c in table.columns}
        assert orm_cols == db_cols, f"{table.name}: ORM {orm_cols ^ db_cols} differ from migrations"
