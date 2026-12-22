-- 0006: additive per-camera speed calibration and incident speed estimation columns
ALTER TABLE cameras ADD COLUMN calibration_json TEXT;
ALTER TABLE incidents ADD COLUMN estimated_speed_kmh REAL;
ALTER TABLE incidents ADD COLUMN speed_error_kmh REAL;
ALTER TABLE incidents ADD COLUMN speed_note TEXT;
