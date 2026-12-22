-- 0004_probable_cause_near_miss.sql
-- Additive only: probable_causes (JSON list) and is_near_miss flag on incidents.

ALTER TABLE incidents ADD COLUMN probable_causes TEXT;
ALTER TABLE incidents ADD COLUMN is_near_miss BOOLEAN NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS ix_incidents_is_near_miss ON incidents (is_near_miss);
