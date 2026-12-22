-- Rollback 0007: drop ANPR plate columns from incidents
ALTER TABLE incidents DROP COLUMN plate_detector_used;
ALTER TABLE incidents DROP COLUMN plate_detected_at;
ALTER TABLE incidents DROP COLUMN plate_note;
ALTER TABLE incidents DROP COLUMN plate_status;
ALTER TABLE incidents DROP COLUMN plate_confidence;
ALTER TABLE incidents DROP COLUMN plate_number;
