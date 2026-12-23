"""
models.py — SQLAlchemy ORM models.

Tables (schema is created/extended by versioned migrations in
app/db/migrations; these classes must stay in sync with them — a test in
tests/test_migrations.py fails if they drift apart):
  - incidents: one row per detected accident event.
  - app_settings: original single-row settings (sensitivity, Telegram toggle).
  - settings: key/value store for all newer settings (persistence, cooldown, ...).
  - cameras, uploads, reports, action_history: added in migration 0002.
"""

import datetime as dt

from sqlalchemy import Column, String, Float, Integer, DateTime, Text, Boolean
from sqlalchemy.orm import validates

from app.db.database import Base


INCIDENT_STATUSES = ("pending_review", "confirmed", "false_alarm", "unverified")
SOURCE_TYPES = ("webcam", "uploaded_video", "simulated_demo")


class Incident(Base):
    __tablename__ = "incidents"

    id = Column(String, primary_key=True, index=True)           # uuid4[:12]
    created_at = Column(DateTime, default=dt.datetime.utcnow, index=True)

    # --- what happened ---
    confidence = Column(Float, nullable=False)                   # 0-100
    severity = Column(String, nullable=False, index=True)        # Low / Medium / High
    triggered_rules = Column(Text, nullable=False)                # JSON-encoded list[str]
    explanation = Column(Text, nullable=True)                    # human-readable reason
    track_ids = Column(Text, nullable=False)                      # JSON-encoded list[int]
    class_names = Column(Text, nullable=True)                     # JSON-encoded list[str]

    # --- where / when in the source video ---
    video_source = Column(String, nullable=True)                 # original filename
    frame_index = Column(Integer, nullable=True)
    video_timestamp_seconds = Column(Float, nullable=True)

    # --- location (user-selected on the map at upload time) ---
    location_lat = Column(Float, nullable=True)
    location_lng = Column(Float, nullable=True)
    location_label = Column(String, nullable=True)

    # --- media ---
    snapshot_path = Column(String, nullable=True)
    clip_path = Column(String, nullable=True)

    # --- human-in-the-loop status ---
    # pending_review / confirmed / false_alarm / unverified
    # ("unverified" = the operator's false-alarm countdown expired with no
    #  decision. It is NEVER auto-confirmed.)
    status = Column(String, default="pending_review", index=True)
    reviewed_at = Column(DateTime, nullable=True)

    # --- added in migration 0002 (NULL for rows created before it) ---
    plain_explanation = Column(Text, nullable=True)        # plain-language "why", shown in the UI
    short_label = Column(String, nullable=True)            # e.g. "overlap + sudden stop"
    signals_json = Column(Text, nullable=True)             # JSON: per-rule technical details
    persistence_frames = Column(Integer, nullable=True)    # N that was in force when it fired
    onset_frame = Column(Integer, nullable=True)           # first frame of the suspicious episode
    onset_timestamp_seconds = Column(Float, nullable=True)
    camera_id = Column(String, nullable=True, index=True)
    upload_id = Column(String, nullable=True, index=True)
    source_type = Column(String, nullable=True)            # webcam / uploaded_video / simulated_demo
    is_sample = Column(Boolean, nullable=False, default=False)  # True => shown with a "Sample data" label
    # --- added in migration 0004 (Ph12 probable cause + near-miss) ---
    probable_causes = Column(Text, nullable=True)          # JSON-encoded list[str] when flag ON
    is_near_miss = Column(Boolean, nullable=False, default=False, index=True)
    # --- added in migration 0005 (Ph11 dual-detector) ---
    rule_confidence = Column(Float, nullable=True)
    model_confidence = Column(Float, nullable=True)
    detector_mode = Column(String, nullable=True)
    # --- added in migration 0006 (Ph13 speed calibration) ---
    estimated_speed_kmh = Column(Float, nullable=True)
    speed_error_kmh = Column(Float, nullable=True)
    speed_note = Column(Text, nullable=True)
    # --- added in migration 0007 (Ph16 ANPR & privacy) ---
    plate_number = Column(String, nullable=True)
    plate_confidence = Column(Float, nullable=True)
    plate_status = Column(String, nullable=True)
    plate_note = Column(Text, nullable=True)
    plate_detected_at = Column(DateTime, nullable=True)
    plate_detector_used = Column(String, nullable=True)

    @validates("severity")
    def validate_severity(self, key, value):
        assert value in ("Low", "Medium", "High"), f"invalid severity {value}"
        return value

    @validates("status")
    def validate_status(self, key, value):
        assert value in INCIDENT_STATUSES, f"invalid status {value}"
        return value


class AppSettings(Base):
    __tablename__ = "app_settings"

    id = Column(Integer, primary_key=True, default=1)
    sensitivity = Column(Float, default=1.0)
    telegram_enabled = Column(Boolean, default=False)
    dark_mode_default = Column(Boolean, default=True)


class Setting(Base):
    """One row per setting; `value` is JSON text (see app/db/settings_store.py)."""
    __tablename__ = "settings"

    key = Column(String, primary_key=True)
    value = Column(Text, nullable=False)
    updated_at = Column(DateTime, default=dt.datetime.utcnow)


class Camera(Base):
    __tablename__ = "cameras"

    id = Column(String, primary_key=True)
    name = Column(String, nullable=False)
    latitude = Column(Float, nullable=False)     # entered by the user, never guessed
    longitude = Column(Float, nullable=False)
    source_type = Column(String, nullable=False)
    notes = Column(Text, nullable=True)
    is_sample = Column(Boolean, nullable=False, default=False)
    created_at = Column(DateTime, default=dt.datetime.utcnow)
    calibration_json = Column(Text, nullable=True)

    @validates("source_type")
    def validate_source_type(self, key, value):
        assert value in SOURCE_TYPES, f"invalid source_type {value}"
        return value

    @validates("latitude")
    def validate_lat(self, key, value):
        assert -90 <= value <= 90, "latitude must be between -90 and 90"
        return value

    @validates("longitude")
    def validate_lng(self, key, value):
        assert -180 <= value <= 180, "longitude must be between -180 and 180"
        return value


class Upload(Base):
    __tablename__ = "uploads"

    id = Column(String, primary_key=True)
    original_filename = Column(String, nullable=False)
    stored_path = Column(String, nullable=True)
    size_bytes = Column(Integer, nullable=True)
    status = Column(String, nullable=False, index=True)   # queued / processing / completed / failed
    stage = Column(String, nullable=True)                 # uploaded / validation / frame_extraction / ...
    camera_id = Column(String, nullable=True)
    source_type = Column(String, nullable=True)           # uploaded_video / simulated_demo (NULL = uploaded_video)
    location_lat = Column(Float, nullable=True)
    location_lng = Column(Float, nullable=True)
    location_label = Column(String, nullable=True)
    frames_total = Column(Integer, nullable=True)
    frames_processed = Column(Integer, nullable=True)
    detections_count = Column(Integer, nullable=True)
    incidents_found = Column(Integer, nullable=True)
    avg_fps = Column(Float, nullable=True)
    error_message = Column(Text, nullable=True)
    is_sample = Column(Boolean, nullable=False, default=False)
    created_at = Column(DateTime, default=dt.datetime.utcnow, index=True)
    completed_at = Column(DateTime, nullable=True)


class Report(Base):
    __tablename__ = "reports"

    id = Column(String, primary_key=True)
    report_type = Column(String, nullable=False)   # incident_summary / single_incident / analytics_summary
    format = Column(String, nullable=False)        # pdf / csv
    filters_json = Column(Text, nullable=True)
    file_path = Column(String, nullable=True)
    row_count = Column(Integer, nullable=True)
    data_source = Column(String, nullable=True)
    includes_sample = Column(Boolean, nullable=False, default=False)
    created_at = Column(DateTime, default=dt.datetime.utcnow, index=True)


class ActionHistory(Base):
    """Audit trail: who did what to an incident, and when."""
    __tablename__ = "action_history"

    id = Column(Integer, primary_key=True, autoincrement=True)
    incident_id = Column(String, nullable=False, index=True)
    action = Column(String, nullable=False)        # created / confirmed / marked_false_alarm / expired_unverified / telegram_sent ...
    from_status = Column(String, nullable=True)
    to_status = Column(String, nullable=True)
    actor = Column(String, nullable=False, default="operator")  # operator / system
    note = Column(Text, nullable=True)
    created_at = Column(DateTime, default=dt.datetime.utcnow)


class User(Base):
    """Operator/admin/viewer account (active only when ROADGUARD_FLAG_AUTH=true)."""
    __tablename__ = "users"

    id = Column(String, primary_key=True)
    username = Column(String, nullable=False, unique=True, index=True)
    password_hash = Column(String, nullable=False)
    role = Column(String, nullable=False, default="viewer")       # admin / operator / viewer
    is_active = Column(Boolean, nullable=False, default=True)
    token_version = Column(Integer, nullable=False, default=1)
    created_at = Column(DateTime, nullable=False, default=dt.datetime.utcnow)
    updated_at = Column(DateTime, nullable=False, default=dt.datetime.utcnow)
    last_login_at = Column(DateTime, nullable=True)


class LoginAttempt(Base):
    """Brute-force failure counter & temporary lockout per IP / username."""
    __tablename__ = "login_attempts"

    id = Column(Integer, primary_key=True, autoincrement=True)
    ip_address = Column(String, nullable=False)
    username = Column(String, nullable=False)
    failed_count = Column(Integer, nullable=False, default=0)
    first_failed_at = Column(DateTime, nullable=True)
    locked_until = Column(DateTime, nullable=True)
    updated_at = Column(DateTime, nullable=False, default=dt.datetime.utcnow)


class AuthAuditLog(Base):
    """Audit trail for logins, failures, lockouts, password changes, user changes, ANPR unmask."""
    __tablename__ = "auth_audit_logs"

    id = Column(Integer, primary_key=True, autoincrement=True)
    event = Column(String, nullable=False)
    actor_username = Column(String, nullable=True)
    target_username = Column(String, nullable=True)
    ip_address = Column(String, nullable=True)
    detail = Column(Text, nullable=True)
    created_at = Column(DateTime, nullable=False, default=dt.datetime.utcnow, index=True)
