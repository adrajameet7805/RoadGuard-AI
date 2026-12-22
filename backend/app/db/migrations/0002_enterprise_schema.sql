-- 0002_enterprise_schema.sql
-- Additive only: new columns on incidents + five new tables.
-- Nothing is dropped, renamed or deleted. Existing incident rows keep every
-- value they had; the new columns are NULL for them (the UI shows
-- "Not available" rather than inventing a value).

-- ---- incidents: explainability, provenance, evidence -------------------
ALTER TABLE incidents ADD COLUMN plain_explanation TEXT;
ALTER TABLE incidents ADD COLUMN short_label VARCHAR;
ALTER TABLE incidents ADD COLUMN signals_json TEXT;
ALTER TABLE incidents ADD COLUMN persistence_frames INTEGER;
ALTER TABLE incidents ADD COLUMN onset_frame INTEGER;
ALTER TABLE incidents ADD COLUMN onset_timestamp_seconds FLOAT;
ALTER TABLE incidents ADD COLUMN camera_id VARCHAR;
ALTER TABLE incidents ADD COLUMN upload_id VARCHAR;
ALTER TABLE incidents ADD COLUMN source_type VARCHAR;
ALTER TABLE incidents ADD COLUMN is_sample BOOLEAN NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS ix_incidents_camera_id ON incidents (camera_id);
CREATE INDEX IF NOT EXISTS ix_incidents_upload_id ON incidents (upload_id);

-- ---- cameras: named sources with a real, user-entered location --------
CREATE TABLE IF NOT EXISTS cameras (
    id VARCHAR NOT NULL PRIMARY KEY,
    name VARCHAR NOT NULL,
    latitude FLOAT NOT NULL,
    longitude FLOAT NOT NULL,
    source_type VARCHAR NOT NULL,
    notes TEXT,
    is_sample BOOLEAN NOT NULL DEFAULT 0,
    created_at DATETIME
);

-- ---- uploads: one row per uploaded video -------------------------------
CREATE TABLE IF NOT EXISTS uploads (
    id VARCHAR NOT NULL PRIMARY KEY,
    original_filename VARCHAR NOT NULL,
    stored_path VARCHAR,
    size_bytes INTEGER,
    status VARCHAR NOT NULL,
    stage VARCHAR,
    camera_id VARCHAR,
    location_lat FLOAT,
    location_lng FLOAT,
    location_label VARCHAR,
    frames_total INTEGER,
    frames_processed INTEGER,
    detections_count INTEGER,
    incidents_found INTEGER,
    avg_fps FLOAT,
    error_message TEXT,
    is_sample BOOLEAN NOT NULL DEFAULT 0,
    created_at DATETIME,
    completed_at DATETIME
);

CREATE INDEX IF NOT EXISTS ix_uploads_status ON uploads (status);
CREATE INDEX IF NOT EXISTS ix_uploads_created_at ON uploads (created_at);

-- ---- reports: history of generated PDF/CSV exports ---------------------
CREATE TABLE IF NOT EXISTS reports (
    id VARCHAR NOT NULL PRIMARY KEY,
    report_type VARCHAR NOT NULL,
    format VARCHAR NOT NULL,
    filters_json TEXT,
    file_path VARCHAR,
    row_count INTEGER,
    data_source VARCHAR,
    includes_sample BOOLEAN NOT NULL DEFAULT 0,
    created_at DATETIME
);

CREATE INDEX IF NOT EXISTS ix_reports_created_at ON reports (created_at);

-- ---- settings: key/value store (values are JSON text) -----------------
CREATE TABLE IF NOT EXISTS settings (
    key VARCHAR NOT NULL PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at DATETIME
);

-- ---- action_history: audit trail of what a human did to an incident ---
CREATE TABLE IF NOT EXISTS action_history (
    id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    incident_id VARCHAR NOT NULL,
    action VARCHAR NOT NULL,
    from_status VARCHAR,
    to_status VARCHAR,
    actor VARCHAR NOT NULL,
    note TEXT,
    created_at DATETIME
);

CREATE INDEX IF NOT EXISTS ix_action_history_incident_id ON action_history (incident_id);
