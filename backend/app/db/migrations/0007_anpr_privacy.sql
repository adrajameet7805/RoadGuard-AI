-- 0007: additive ANPR plate recognition and privacy retention columns on incidents
ALTER TABLE incidents ADD COLUMN plate_number TEXT;
ALTER TABLE incidents ADD COLUMN plate_confidence REAL;
ALTER TABLE incidents ADD COLUMN plate_status TEXT;
ALTER TABLE incidents ADD COLUMN plate_note TEXT;
ALTER TABLE incidents ADD COLUMN plate_detected_at DATETIME;
ALTER TABLE incidents ADD COLUMN plate_detector_used TEXT;
