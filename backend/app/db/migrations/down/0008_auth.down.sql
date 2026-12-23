-- Down migration for 0008_auth.sql (run manually only when rolling back auth tables)
DROP INDEX IF EXISTS ix_auth_audit_logs_created_at;
DROP TABLE IF EXISTS auth_audit_logs;
DROP INDEX IF EXISTS ix_login_attempts_ip_user;
DROP TABLE IF EXISTS login_attempts;
DROP TABLE IF EXISTS users;
