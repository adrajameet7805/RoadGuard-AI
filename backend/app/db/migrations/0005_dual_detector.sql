-- 0005: additive dual-detector confidence and mode columns on incidents
ALTER TABLE incidents ADD COLUMN rule_confidence REAL;
ALTER TABLE incidents ADD COLUMN model_confidence REAL;
ALTER TABLE incidents ADD COLUMN detector_mode TEXT;
