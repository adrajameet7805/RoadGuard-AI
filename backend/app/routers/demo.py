"""demo.py — "Run simulated demo": a clearly labelled synthetic scenario through the real pipeline."""

import uuid
from typing import Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.config import UPLOADS_DIR
from app.db.database import get_db
from app.db.models import Upload
from app.routers.uploads import _resolve_location, _to_out
from app.services.analysis_service import service
from app.services.demo import write_demo_video

router = APIRouter(prefix="/api/demo", tags=["demo"])


class DemoRunIn(BaseModel):
    camera_id: Optional[str] = None
    location_lat: Optional[float] = None
    location_lng: Optional[float] = None
    location_label: Optional[str] = Field(default=None, max_length=120)


@router.post("/run", status_code=202)
def run_demo(payload: DemoRunIn, db: Session = Depends(get_db)):
    # A location is still required: the demo's incidents appear on the map, and coordinates are never guessed.
    cam_id, lat, lng, label = _resolve_location(
        db, payload.camera_id, payload.location_lat, payload.location_lng, payload.location_label)
    upload_id = uuid.uuid4().hex[:10]
    path = write_demo_video(UPLOADS_DIR / f"demo-{upload_id}.mp4")
    row = Upload(
        id=upload_id, original_filename="Simulated demo scenario", stored_path=str(path),
        size_bytes=path.stat().st_size, status="queued", stage="queued", camera_id=cam_id,
        source_type="simulated_demo", location_lat=lat, location_lng=lng, location_label=label,
        is_sample=True)                       # everything it produces is "Sample data"
    db.add(row)
    db.commit()
    position = service.submit(upload_id)
    db.refresh(row)
    out = _to_out(db, row)
    out.queue_position = position
    return {"upload": out, "job_id": upload_id, "ws_url": f"/ws/jobs/{upload_id}"}
