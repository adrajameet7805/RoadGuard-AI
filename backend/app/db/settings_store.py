"""
settings_store.py — persistent, validated settings (the `settings` table).

Every tunable the Settings page exposes is declared ONCE in SPECS with its
default, allowed range and a plain-language help text. That single table
drives: validation here, the API (Phase 2) and the Settings form (Phase 7),
so the three can never disagree.

Values are stored as JSON text, so ints/floats/bools/lists keep their type.
The original `sensitivity` multiplier stays in the existing `app_settings`
table (we do not duplicate it); build_detector_config() reads both.
"""

import datetime as dt
import json
from typing import Any, Dict, List

from sqlalchemy.orm import Session

from app import flags
from app.db.models import Setting
from app.detection.signals import DetectorConfig

# Extensions the backend is able to decode at all (OpenCV + FFmpeg).
ALL_SUPPORTED_EXTENSIONS = [".mp4", ".avi", ".mov", ".mkv", ".webm"]

SPECS: Dict[str, Dict[str, Any]] = {
    "persistence_frames": dict(
        default=8, type="int", min=1, max=15,
        label="Persistence frames (N)",
        help="Signals must hold for this many analysed frames in a row before an alert fires. "
             "Higher = fewer false alarms but slower to alert.",
    ),
    "cooldown_seconds": dict(
        default=15.0, type="float", min=1, max=300,
        label="Cooldown (seconds)",
        help="After an alert, further alerts at the same place are ignored for this long, "
             "so one accident gives one alert.",
    ),
    "min_signals": dict(
        default=2, type="int", min=1, max=4,
        label="Minimum agreeing signals",
        help="How many different rules must agree. 1 = any single rule can alert (many false "
             "alarms); 2 = recommended.",
    ),
    "process_every_nth_frame": dict(
        default=2, type="int", min=1, max=10,
        label="Process every Nth frame",
        help="2 = analyse every second frame. Higher is faster on slow laptops but may miss "
             "very short events.",
    ),
    "resize_width": dict(
        default=640, type="int", min=320, max=1280,
        label="Analysis width (px)",
        help="Frames are resized to this width before detection. 640 is the speed/accuracy "
             "sweet spot for yolov8n on a CPU.",
    ),
    "false_alarm_countdown_seconds": dict(
        default=10, type="int", min=3, max=120,
        label="False-alarm countdown (seconds)",
        help="Time an operator has to confirm or dismiss an alert. When it runs out the "
             "incident becomes 'Unverified' — it is never auto-confirmed.",
    ),
    "max_upload_mb": dict(
        default=500, type="int", min=1, max=2048,
        label="Maximum upload size (MB)",
        help="Larger videos are rejected with a clear error.",
    ),
    "allowed_extensions": dict(
        default=[".mp4", ".avi", ".mov", ".mkv"], type="ext_list",
        label="Allowed video formats",
        help="File types accepted by Upload & Analyze.",
    ),
    "notification_sound": dict(
        default=True, type="bool",
        label="Notification sound",
        help="Play a short sound when a new incident is detected.",
    ),
    "theme": dict(
        default="dark", type="str", choices=["dark", "light", "system"],
        label="Theme", help="Dark, light, or follow the operating system.",
    ),
    "telegram_bot_token": dict(
        default="", type="str", secret=True, max_len=200,
        label="Telegram bot token",
        help="Free token from @BotFather. Stored in the local database on this machine only.",
    ),
    "telegram_chat_id": dict(
        default="", type="str", max_len=64,
        label="Telegram chat ID", help="Numeric chat ID that should receive alerts.",
    ),
    "near_miss_min_score": dict(
        default=15, type="int", min=5, max=70,
        label="Near-miss minimum score",
        help="Minimum rule score for logging a sub-accident near-miss when near_miss flag is ON.",
    ),
    "near_miss_max_score": dict(
        default=44, type="int", min=10, max=90,
        label="Near-miss maximum score",
        help="Maximum rule score for a near-miss (incidents above this require full accident rules).",
    ),
    "near_miss_persistence_frames": dict(
        default=4, type="int", min=1, max=15,
        label="Near-miss persistence frames",
        help="Consecutive analysed frames a sub-accident signal must hold before logging a near-miss.",
    ),
    "dbscan_eps_meters": dict(
        default=200, type="int", min=25, max=5000,
        label="DBSCAN radius (meters)",
        help="Maximum Haversine distance in meters between incidents in the same hotspot cluster.",
    ),
    "dbscan_min_samples": dict(
        default=3, type="int", min=2, max=50,
        label="DBSCAN min samples",
        help="Minimum located incidents within the radius to form a dense hotspot cluster.",
    ),
    "dbscan_min_incidents": dict(
        default=5, type="int", min=2, max=50,
        label="DBSCAN fallback threshold (N)",
        help="If fewer than N located incidents exist, fall back to coarse grid hotspot grouping.",
    ),
    "discord_enabled": dict(
        default=False, type="bool",
        label="Send Discord alerts",
        help="When on (with ROADGUARD_FLAG_DISCORD_ALERTS and DISCORD_WEBHOOK_URL set), send alerts to Discord.",
    ),
    "dual_detector_enabled": dict(
        default=False, type="bool",
        label="Use secondary fine-tuned model",
        help="When ROADGUARD_FLAG_DUAL_DETECTOR is ON and a local fine-tuned weights file exists, blend it with rules.",
    ),
    "dual_detector_weight": dict(
        default=0.4, type="float", min=0.1, max=0.9,
        label="Fine-tuned model weight",
        help="Blend weight (0.1–0.9) given to the secondary fine-tuned accident model vs rule score.",
    ),
    "anpr_enabled": dict(
        default=False, type="bool",
        label="Enable ANPR on confirmed accidents",
        help="Run local license-plate OCR only after a human confirms a real accident (requires ROADGUARD_FLAG_ANPR_PRIVACY).",
    ),
    "anpr_confidence_threshold": dict(
        default=0.60, type="float", min=0.1, max=0.99,
        label="ANPR OCR confidence threshold",
        help="Minimum OCR confidence (0.10–0.99) required before accepting a detected Indian plate.",
    ),
    "anpr_retention_days": dict(
        default=30, type="int", min=1, max=365,
        label="Plate retention period (days)",
        help="Stored plate numbers older than this many days are automatically purged on startup or cleanup.",
    ),
    "anpr_include_in_alerts": dict(
        default=False, type="bool",
        label="Include plate in alert messages",
        help="Off by default for privacy: plate numbers are never included in Telegram or Discord alerts unless explicitly enabled.",
    ),
    "telegram_bot_poll_timeout_seconds": dict(
        default=30, type="int", min=5, max=55,
        label="Telegram bot poll timeout (s)",
        help="Long-polling timeout for the two-way Telegram bot getUpdates loop.",
    ),
    "telegram_bot_open_subscribe": dict(
        default=False, type="bool",
        label="Allow open /subscribe",
        help="Off by default: when ON, unapproved users can self-register as read-only subscribers via /subscribe.",
    ),
    "telegram_bot_digest_hour_utc": dict(
        default=8, type="int", min=0, max=23,
        label="Daily Telegram digest hour (UTC)",
        help="UTC hour (0–23) when daily summaries are dispatched to digest subscribers.",
    ),
    "telegram_bot_retention_days": dict(
        default=30, type="int", min=1, max=365,
        label="Telegram bot media retention (days)",
        help="Days before personal chat IDs and user-submitted media in bot tables expire.",
    ),
    "telegram_bot_include_plates": dict(
        default=False, type="bool",
        label="Include plates in admin bot replies",
        help="Off by default: license plates never appear in Telegram bot replies unless explicitly allowed for admins.",
    ),
}


class SettingsValidationError(ValueError):
    """Carries one human-readable message per invalid key."""

    def __init__(self, errors: Dict[str, str]):
        self.errors = errors
        super().__init__("; ".join(f"{k}: {v}" for k, v in errors.items()))


def _coerce(key: str, spec: dict, value: Any) -> Any:
    """Validate + normalise one value. Raises ValueError with a clear message."""
    t = spec["type"]
    if t in ("int", "float"):
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise ValueError("must be a number")
        if t == "int":
            if isinstance(value, float) and not value.is_integer():
                raise ValueError("must be a whole number")
            value = int(value)
        else:
            value = float(value)
        if value < spec["min"] or value > spec["max"]:
            raise ValueError(f"must be between {spec['min']} and {spec['max']}")
        return value
    if t == "bool":
        if not isinstance(value, bool):
            raise ValueError("must be true or false")
        return value
    if t == "str":
        if not isinstance(value, str):
            raise ValueError("must be text")
        value = value.strip()
        if "choices" in spec and value not in spec["choices"]:
            raise ValueError(f"must be one of {spec['choices']}")
        if len(value) > spec.get("max_len", 200):
            raise ValueError("is too long")
        return value
    if t == "ext_list":
        if not isinstance(value, list) or not value:
            raise ValueError("must be a non-empty list")
        cleaned: List[str] = []
        for ext in value:
            ext = str(ext).strip().lower()
            if not ext.startswith("."):
                ext = "." + ext
            if ext not in ALL_SUPPORTED_EXTENSIONS:
                raise ValueError(f"'{ext}' is not supported. Supported: {ALL_SUPPORTED_EXTENSIONS}")
            if ext not in cleaned:
                cleaned.append(ext)
        return cleaned
    raise ValueError(f"unknown type {t}")  # programmer error


def defaults() -> Dict[str, Any]:
    return {k: spec["default"] for k, spec in SPECS.items()}


def get_all(db: Session) -> Dict[str, Any]:
    """Every setting, with defaults filled in for keys never saved."""
    values = defaults()
    for row in db.query(Setting).all():
        if row.key in SPECS:
            try:
                values[row.key] = json.loads(row.value)
            except json.JSONDecodeError:
                pass  # corrupt row -> fall back to the default, never crash
    return values


def get(db: Session, key: str) -> Any:
    if key not in SPECS:
        raise KeyError(f"Unknown setting '{key}'")
    return get_all(db)[key]


def validate_many(new_values: Dict[str, Any]):
    """Returns (cleaned_values, errors). Writes nothing."""
    errors: Dict[str, str] = {}
    cleaned: Dict[str, Any] = {}
    for key, value in new_values.items():
        if key not in SPECS:
            errors[key] = "is not a known setting"
            continue
        try:
            cleaned[key] = _coerce(key, SPECS[key], value)
        except ValueError as exc:
            errors[key] = str(exc)
    return cleaned, errors


def update_many(db: Session, new_values: Dict[str, Any]) -> Dict[str, Any]:
    """Validate ALL keys first; write only if every one is valid (atomic)."""
    cleaned, errors = validate_many(new_values)
    if errors:
        raise SettingsValidationError(errors)

    now = dt.datetime.utcnow()
    for key, value in cleaned.items():
        row = db.query(Setting).filter(Setting.key == key).first()
        if row:
            row.value = json.dumps(value)
            row.updated_at = now
        else:
            db.add(Setting(key=key, value=json.dumps(value), updated_at=now))
    db.commit()
    return get_all(db)


def public_view(values: Dict[str, Any]) -> Dict[str, Any]:
    """Copy safe to send to the browser: secrets are replaced by an *_is_set flag."""
    out = dict(values)
    for key, spec in SPECS.items():
        if spec.get("secret"):
            out[f"{key}_is_set"] = bool(out.get(key))
            out[key] = ""
    return out


def describe() -> List[Dict[str, Any]]:
    """Metadata the Settings form uses to render labels, ranges and help text."""
    return [
        {"key": k, **{kk: vv for kk, vv in spec.items()}}
        for k, spec in SPECS.items()
    ]


def dbscan_params(db: Session) -> Dict[str, Any]:
    """Return validated DBSCAN clustering parameters from persisted settings."""
    values = get_all(db)
    return {
        "eps_meters": float(values["dbscan_eps_meters"]),
        "min_samples": int(values["dbscan_min_samples"]),
        "min_incidents_fallback": int(values["dbscan_min_incidents"]),
    }


def build_detector_config(db: Session) -> DetectorConfig:
    """Assemble the detection engine's config from persisted settings."""
    from app.db import crud  # local import: crud is only needed here

    values = get_all(db)
    legacy = crud.get_settings(db)  # original app_settings row (sensitivity)
    return DetectorConfig(
        persistence_frames=values["persistence_frames"],
        cooldown_seconds=values["cooldown_seconds"],
        min_signals=values["min_signals"],
        sensitivity=legacy.sensitivity or 1.0,
        frame_width=values["resize_width"],
        inspect=flags.is_enabled("inspect_mode"),
        probable_cause=flags.is_enabled("probable_cause"),
        near_miss=flags.is_enabled("near_miss"),
        near_miss_min_score=float(values["near_miss_min_score"]),
        near_miss_max_score=float(values["near_miss_max_score"]),
        near_miss_persistence_frames=int(values["near_miss_persistence_frames"]),
        dual_detector=flags.is_enabled("dual_detector") and bool(values["dual_detector_enabled"]),
        dual_detector_weight=float(values["dual_detector_weight"]),
        speed_calibration=flags.is_enabled("speed_calibration"),
    )
