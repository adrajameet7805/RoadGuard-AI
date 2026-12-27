"""
flags.py — centralized feature flags for Phase 10+ capabilities.

Every flag is OFF by default so baseline RoadGuard AI behaviour never changes
unless an operator explicitly enables a flag via environment variable
(`ROADGUARD_FLAG_<NAME>=true`).
"""

import os
from dataclasses import dataclass
from typing import Any, Dict

_TRUTHY = {"1", "true", "yes", "on"}
_FALSY = {"0", "false", "no", "off"}


@dataclass(frozen=True)
class FlagSpec:
    key: str
    env_var: str
    label: str
    description: str
    default: bool = False


FLAG_SPECS: Dict[str, FlagSpec] = {
    "inspect_mode": FlagSpec(
        key="inspect_mode",
        env_var="ROADGUARD_FLAG_INSPECT_MODE",
        label="Frame & Signal Inspection",
        description="Record per-frame normalized speeds, IoUs, rule candidates, and cooldown blocks during analysis.",
    ),
    "probable_cause": FlagSpec(
        key="probable_cause",
        env_var="ROADGUARD_FLAG_PROBABLE_CAUSE",
        label="Probable Cause Classification",
        description="Map active detection rule combinations to likely collision patterns via a deterministic lookup table (with 'Undetermined' fallback).",
    ),
    "near_miss": FlagSpec(
        key="near_miss",
        env_var="ROADGUARD_FLAG_NEAR_MISS",
        label="Near-Miss Detection",
        description="Log close-call trajectories that fall below full accident thresholds as near-miss events.",
    ),
    "dbscan_clustering": FlagSpec(
        key="dbscan_clustering",
        env_var="ROADGUARD_FLAG_DBSCAN_CLUSTERING",
        label="DBSCAN Hotspot Clustering",
        description="Use density-based spatial clustering (DBSCAN) instead of grid rounding for map/analytics hotspots.",
    ),
    "discord_alerts": FlagSpec(
        key="discord_alerts",
        env_var="ROADGUARD_FLAG_DISCORD_ALERTS",
        label="Discord Webhook Alerts",
        description="Send incident alerts to a Discord webhook configured via DISCORD_WEBHOOK_URL env var.",
    ),
    "dual_detector": FlagSpec(
        key="dual_detector",
        env_var="ROADGUARD_FLAG_DUAL_DETECTOR",
        label="Dual-Detector Fusion",
        description="Run a secondary fine-tuned accident model alongside base YOLOv8n vehicle tracking.",
    ),
    "speed_calibration": FlagSpec(
        key="speed_calibration",
        env_var="ROADGUARD_FLAG_SPEED_CALIBRATION",
        label="Camera Speed Calibration",
        description="Convert pixel motion to km/h on cameras with a user-supplied real-world reference line.",
    ),
    "anpr_privacy": FlagSpec(
        key="anpr_privacy",
        env_var="ROADGUARD_FLAG_ANPR_PRIVACY",
        label="ANPR & Privacy Redaction",
        description="Run local license-plate OCR on confirmed real accidents only, with masked exports, purge/retention controls, and audit logging.",
    ),
    "auth": FlagSpec(
        key="auth",
        env_var="ROADGUARD_FLAG_AUTH",
        label="Role-Based Authentication",
        description="Require login and enforce admin/operator/viewer permissions across API, WebSocket, and media routes.",
    ),
}

# Isolated add-on flag kept outside FLAG_SPECS so existing core /api/flags
# contract tests remain unchanged when the add-on is disabled.
TELEGRAM_BOT_FLAG = FlagSpec(
    key="telegram_bot",
    env_var="ROADGUARD_FLAG_TELEGRAM_BOT",
    label="Two-Way Telegram Bot",
    description="Enable the isolated long-polling interactive Telegram bot add-on.",
)


def _parse_bool_env(raw: str | None) -> bool | None:
    if raw is None:
        return None
    val = raw.strip().lower()
    if val in _TRUTHY:
        return True
    if val in _FALSY:
        return False
    return None


def is_enabled(flag_key: str) -> bool:
    """Return True only if the flag is explicitly enabled via its environment variable."""
    spec = TELEGRAM_BOT_FLAG if flag_key == "telegram_bot" else FLAG_SPECS.get(flag_key)
    if spec is None:
        raise KeyError(f"Unknown feature flag '{flag_key}'")
    parsed = _parse_bool_env(os.getenv(spec.env_var))
    return spec.default if parsed is None else parsed


def all_flags() -> Dict[str, Dict[str, Any]]:
    """Return every registered flag, its effective state, env var name, and source."""
    out: Dict[str, Dict[str, Any]] = {}
    for key, spec in FLAG_SPECS.items():
        parsed = _parse_bool_env(os.getenv(spec.env_var))
        out[key] = {
            "key": spec.key,
            "enabled": spec.default if parsed is None else parsed,
            "default": spec.default,
            "env_var": spec.env_var,
            "source": "env" if parsed is not None else "default",
            "label": spec.label,
            "description": spec.description,
        }
    return out
