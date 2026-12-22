-- 0003_upload_source_type.sql
-- Additive: remembers whether an upload was a real video or the labelled simulated demo,
-- so the UI can show the right source badge and "Sample data" label.
-- Existing rows keep NULL, which the app treats as a normal uploaded video.
ALTER TABLE uploads ADD COLUMN source_type VARCHAR;
