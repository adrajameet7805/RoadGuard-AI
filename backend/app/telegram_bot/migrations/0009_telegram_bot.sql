-- 0009: isolated two-way Telegram bot tables (applied only when ROADGUARD_FLAG_TELEGRAM_BOT is ON)

CREATE TABLE IF NOT EXISTS telegram_users (
    chat_id TEXT PRIMARY KEY,
    role TEXT NOT NULL DEFAULT 'subscriber',
    display_label TEXT,
    lang TEXT NOT NULL DEFAULT 'en',
    subscribed INTEGER NOT NULL DEFAULT 0,
    digest INTEGER NOT NULL DEFAULT 0,
    muted_until DATETIME,
    blocked INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL
);

CREATE TABLE IF NOT EXISTS telegram_chat_state (
    chat_id TEXT PRIMARY KEY,
    flow TEXT NOT NULL,
    step TEXT NOT NULL,
    data_json TEXT NOT NULL DEFAULT '{}',
    expires_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL
);

CREATE TABLE IF NOT EXISTS telegram_reports (
    id TEXT PRIMARY KEY,
    chat_id TEXT,
    chat_id_hash TEXT NOT NULL,
    media_type TEXT NOT NULL,
    media_path TEXT,
    file_sha256 TEXT NOT NULL,
    location_lat REAL,
    location_lng REAL,
    summary TEXT,
    status TEXT NOT NULL DEFAULT 'Unverified, user-submitted',
    created_at DATETIME NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_telegram_reports_sha ON telegram_reports (file_sha256);
CREATE INDEX IF NOT EXISTS ix_telegram_reports_hash_time ON telegram_reports (chat_id_hash, created_at);

CREATE TABLE IF NOT EXISTS telegram_bot_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event TEXT NOT NULL,
    chat_id_masked TEXT,
    actor_role TEXT,
    target_id TEXT,
    detail TEXT,
    created_at DATETIME NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_telegram_bot_audit_created_at ON telegram_bot_audit (created_at);

CREATE TABLE IF NOT EXISTS telegram_offsets (
    id INTEGER PRIMARY KEY,
    last_update_id INTEGER NOT NULL DEFAULT 0,
    lock_owner TEXT,
    lock_expires_at DATETIME,
    last_poll_at DATETIME,
    last_error TEXT,
    updated_at DATETIME NOT NULL
);

CREATE TABLE IF NOT EXISTS telegram_watcher_state (
    incident_id TEXT PRIMARY KEY,
    notified_status TEXT NOT NULL,
    notified_at DATETIME NOT NULL
);
