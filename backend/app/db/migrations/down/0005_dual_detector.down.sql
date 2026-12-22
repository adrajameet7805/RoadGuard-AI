-- Rollback 0005: drop dual-detector columns from incidents
ALTER TABLE incidents DROP COLUMN detector_mode;
ALTER TABLE incidents DROP COLUMN model_confidence;
ALTER TABLE incidents DROP COLUMN rule_confidence;
