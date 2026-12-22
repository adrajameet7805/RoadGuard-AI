-- 0001_baseline.sql
-- Describes the two tables RoadGuard AI already had (created earlier by
-- SQLAlchemy's create_all). Every statement is IF NOT EXISTS, so on a
-- database that already has these tables this migration changes nothing
-- and your rows are untouched. On a brand-new database it creates them.

CREATE TABLE IF NOT EXISTS incidents (
    id VARCHAR NOT NULL PRIMARY KEY,
    created_at DATETIME,
    confidence FLOAT NOT NULL,
    severity VARCHAR NOT NULL,
    triggered_rules TEXT NOT NULL,
    explanation TEXT,
    track_ids TEXT NOT NULL,
    class_names TEXT,
    video_source VARCHAR,
    frame_index INTEGER,
    video_timestamp_seconds FLOAT,
    location_lat FLOAT,
    location_lng FLOAT,
    location_label VARCHAR,
    snapshot_path VARCHAR,
    clip_path VARCHAR,
    status VARCHAR,
    reviewed_at DATETIME
);

CREATE INDEX IF NOT EXISTS ix_incidents_id ON incidents (id);
CREATE INDEX IF NOT EXISTS ix_incidents_created_at ON incidents (created_at);
CREATE INDEX IF NOT EXISTS ix_incidents_severity ON incidents (severity);
CREATE INDEX IF NOT EXISTS ix_incidents_status ON incidents (status);

CREATE TABLE IF NOT EXISTS app_settings (
    id INTEGER NOT NULL PRIMARY KEY,
    sensitivity FLOAT,
    telegram_enabled BOOLEAN,
    dark_mode_default BOOLEAN
);
