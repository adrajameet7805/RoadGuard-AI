-- Down migration for 0004_probable_cause_near_miss.
-- Kept in migrations/down/ so forward migrate.py discovery never runs it automatically.

DROP INDEX IF EXISTS ix_incidents_is_near_miss;
ALTER TABLE incidents DROP COLUMN is_near_miss;
ALTER TABLE incidents DROP COLUMN probable_causes;
