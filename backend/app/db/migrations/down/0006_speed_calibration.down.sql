-- Rollback 0006: drop per-camera calibration and incident speed estimation columns
ALTER TABLE incidents DROP COLUMN speed_note;
ALTER TABLE incidents DROP COLUMN speed_error_kmh;
ALTER TABLE incidents DROP COLUMN estimated_speed_kmh;
ALTER TABLE cameras DROP COLUMN calibration_json;
