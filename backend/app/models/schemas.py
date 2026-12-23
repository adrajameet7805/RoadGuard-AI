"""
schemas.py — Pydantic models for request validation and response shaping.
Kept separate from the SQLAlchemy ORM models (db/models.py) on purpose:
the API's public shape and the DB's storage shape are allowed to diverge
(e.g. JSON-text columns become real lists here).
"""

import datetime as dt
import json
from pathlib import Path
from typing import List, Optional

from pydantic import BaseModel, Field, ConfigDict, field_serializer


def utc_iso(value: Optional[dt.datetime]) -> Optional[str]:
    """The database stores naive UTC. Without a zone suffix a browser reads the string
    as LOCAL time (5.5 h off in India), so we always send an explicit "Z"."""
    if value is None:
        return None
    if value.tzinfo is None:
        return value.isoformat() + "Z"
    return value.astimezone(dt.timezone.utc).isoformat().replace("+00:00", "Z")


class IncidentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    @field_serializer("created_at", "reviewed_at", check_fields=False)
    def _utc(self, value):
        return utc_iso(value)

    id: str
    created_at: dt.datetime
    confidence: float
    severity: str
    triggered_rules: List[str]
    explanation: Optional[str] = None
    track_ids: List[int]
    class_names: Optional[List[str]] = None
    video_source: Optional[str] = None
    frame_index: Optional[int] = None
    video_timestamp_seconds: Optional[float] = None
    location_lat: Optional[float] = None
    location_lng: Optional[float] = None
    location_label: Optional[str] = None
    snapshot_path: Optional[str] = None
    clip_path: Optional[str] = None
    status: str
    reviewed_at: Optional[dt.datetime] = None
    # --- added in Phase 1/2 (None for incidents created before the upgrade) ---
    plain_explanation: Optional[str] = None
    short_label: Optional[str] = None
    signals: Optional[dict] = None            # per-rule technical numbers
    persistence_frames: Optional[int] = None
    onset_frame: Optional[int] = None
    onset_timestamp_seconds: Optional[float] = None
    camera_id: Optional[str] = None
    upload_id: Optional[str] = None
    source_type: Optional[str] = None
    is_sample: bool = False                   # True => the UI must show "Sample data"
    probable_causes: Optional[List[str]] = None
    is_near_miss: bool = False
    rule_confidence: Optional[float] = None
    model_confidence: Optional[float] = None
    detector_mode: Optional[str] = None
    # --- Phase 13 ---
    estimated_speed_kmh: Optional[float] = None
    speed_error_kmh: Optional[float] = None
    speed_note: Optional[str] = None
    # --- Phase 16 (ANPR & privacy) ---
    plate_number: Optional[str] = None
    plate_masked: Optional[str] = None
    plate_confidence: Optional[float] = None
    plate_status: Optional[str] = None
    plate_note: Optional[str] = None
    plate_detected_at: Optional[dt.datetime] = None
    plate_detector_used: Optional[str] = None
    snapshot_url: Optional[str] = None        # safe URL, instead of a server file path
    clip_url: Optional[str] = None

    @classmethod
    def from_orm_decoded(cls, incident):
        """Build from an ORM row, decoding the JSON-text list columns."""
        data = {
            c.name: getattr(incident, c.name)
            for c in incident.__table__.columns
        }
        for list_field in ("triggered_rules", "track_ids", "class_names"):
            raw = data.get(list_field)
            data[list_field] = json.loads(raw) if raw else []
        raw_causes = data.get("probable_causes")
        data["probable_causes"] = json.loads(raw_causes) if raw_causes else None
        raw_signals = data.pop("signals_json", None)
        data["signals"] = json.loads(raw_signals) if raw_signals else None
        data["is_sample"] = bool(data.get("is_sample"))
        data["is_near_miss"] = bool(data.get("is_near_miss"))
        if data.get("plate_number"):
            s = str(data["plate_number"]).strip()
            data["plate_masked"] = (f"{s[:4]}****{s[-2:]}" if len(s) >= 6 else "****")
            from app import flags

            if flags.is_enabled("auth"):
                data["plate_number"] = None
        if data.get("snapshot_path"):
            data["snapshot_url"] = f"/media/snapshots/{Path(data['snapshot_path']).name}"
        if data.get("clip_path"):
            data["clip_url"] = f"/media/clips/{Path(data['clip_path']).name}"
        return cls(**data)


class IncidentListOut(BaseModel):
    items: List[IncidentOut]
    total: int
    page: int
    page_size: int


class IncidentStatusUpdate(BaseModel):
    status: str = Field(pattern="^(pending_review|confirmed|false_alarm|unverified)$")
    note: Optional[str] = Field(default=None, max_length=500)   # optional reason, saved in the history


class UploadJobOut(BaseModel):
    job_id: str
    status: str
    message: str = ""


class JobStatusOut(BaseModel):
    job_id: str
    status: str
    progress: float
    current_frame: int
    total_frames: int
    incidents_found: int
    error: Optional[str] = None


class HotspotOut(BaseModel):
    lat: float
    lng: float
    label: Optional[str] = None
    count: int
    cluster_id: Optional[int] = None


class NoisePointOut(BaseModel):
    lat: float
    lng: float
    label: Optional[str] = None
    count: int = 1
    incident_id: Optional[str] = None


class IncidentMapOut(BaseModel):
    located: List[IncidentOut]
    unlocated: List[IncidentOut]
    total_count: int
    located_count: int
    unlocated_count: int
    hotspots: List[HotspotOut]
    noise: List[NoisePointOut] = Field(default_factory=list)
    noise_count: int = 0
    clustering_method: str = "grid"
    fallback_reason: Optional[str] = None
    eps_meters: Optional[float] = None
    min_samples: Optional[int] = None


class AnalyticsSummaryOut(BaseModel):
    total_incidents: int
    by_severity: dict
    by_status: dict
    average_confidence: Optional[float]
    confidence_note: str = "Rule score from the multi-signal engine (0-100). It is not a probability."
    average_response_time_seconds: Optional[float]
    active_sources: int
    sample_incidents: int = 0
    include_sample: bool = True


class SettingsOut(BaseModel):
    sensitivity: float
    telegram_enabled: bool
    dark_mode_default: bool
    telegram_configured: bool  # true if server has a bot token set in env


class SettingsUpdate(BaseModel):
    sensitivity: Optional[float] = Field(default=None, ge=0.2, le=2.0)
    telegram_enabled: Optional[bool] = None
    dark_mode_default: Optional[bool] = None
