"""schemas_v2.py — request/response models for the Phase 2 endpoints."""

import datetime as dt
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, ConfigDict, Field, field_serializer

from app.models.schemas import utc_iso


class UploadOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    original_filename: str
    size_bytes: Optional[int] = None
    status: str                       # queued / processing / completed / failed / cancelled
    stage: Optional[str] = None       # queued / validation / analysing / reporting / completed
    camera_id: Optional[str] = None
    source_type: Optional[str] = None  # uploaded_video / simulated_demo
    location_lat: Optional[float] = None
    location_lng: Optional[float] = None
    location_label: Optional[str] = None
    frames_total: Optional[int] = None
    frames_processed: Optional[int] = None
    detections_count: Optional[int] = None
    incidents_found: Optional[int] = None
    avg_fps: Optional[float] = None
    error_message: Optional[str] = None
    is_sample: bool = False
    created_at: Optional[dt.datetime] = None
    completed_at: Optional[dt.datetime] = None
    # --- computed by the router ---
    stages: List[Dict[str, Any]] = []
    live: Optional[Dict[str, Any]] = None       # newest live progress message, if running
    queue_position: Optional[int] = None
    retryable: bool = False

    @field_serializer("created_at", "completed_at")
    def _utc(self, value):
        return utc_iso(value)


class UploadListOut(BaseModel):
    items: List[UploadOut]
    total: int
    page: int
    page_size: int


class CameraIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    source_type: str = Field(pattern="^(webcam|uploaded_video|simulated_demo)$")
    notes: Optional[str] = Field(default=None, max_length=500)


class CameraOut(CameraIn):
    model_config = ConfigDict(from_attributes=True)
    id: str
    is_sample: bool = False
    created_at: Optional[dt.datetime] = None
    calibrated: bool = False
    calibration: Optional[Dict[str, Any]] = None

    @field_serializer("created_at")
    def _utc(self, value):
        return utc_iso(value)

    @classmethod
    def from_orm_decoded(cls, cam) -> "CameraOut":
        from app.detection.calibration import decode_calibration

        cal = decode_calibration(getattr(cam, "calibration_json", None))
        return cls(
            id=cam.id,
            name=cam.name,
            latitude=cam.latitude,
            longitude=cam.longitude,
            source_type=cam.source_type,
            notes=cam.notes,
            is_sample=bool(cam.is_sample),
            created_at=cam.created_at,
            calibrated=cal is not None,
            calibration=cal,
        )


class TelegramTestIn(BaseModel):
    """Optional overrides so the user can test BEFORE saving."""
    bot_token: Optional[str] = Field(default=None, max_length=200)
    chat_id: Optional[str] = Field(default=None, max_length=64)
