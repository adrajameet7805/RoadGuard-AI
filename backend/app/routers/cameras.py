"""cameras.py — named camera/source records with real location and optional speed calibration."""

import json
import uuid
from typing import Any, Dict

from fastapi import APIRouter, Body, Depends, HTTPException
from sqlalchemy.orm import Session

from app.db.database import get_db
from app.db.models import Camera, Incident, Upload
from app.detection.calibration import CalibrationValidationError, validate_calibration
from app.models.schemas_v2 import CameraIn, CameraOut

router = APIRouter(prefix="/api/cameras", tags=["cameras"])


@router.get("", response_model=list[CameraOut])
def list_cameras(db: Session = Depends(get_db)):
    rows = db.query(Camera).order_by(Camera.name).all()
    return [CameraOut.from_orm_decoded(c) for c in rows]


@router.post("", response_model=CameraOut, status_code=201)
def create_camera(payload: CameraIn, db: Session = Depends(get_db)):
    cam = Camera(id=uuid.uuid4().hex[:10], **payload.model_dump())
    db.add(cam)
    db.commit()
    db.refresh(cam)
    return CameraOut.from_orm_decoded(cam)


@router.put("/{camera_id}", response_model=CameraOut)
def update_camera(camera_id: str, payload: CameraIn, db: Session = Depends(get_db)):
    cam = db.get(Camera, camera_id)
    if not cam:
        raise HTTPException(404, "Camera not found")
    for key, value in payload.model_dump().items():
        setattr(cam, key, value)
    db.commit()
    db.refresh(cam)
    return CameraOut.from_orm_decoded(cam)


@router.put("/{camera_id}/calibration", response_model=CameraOut)
def set_calibration(
    camera_id: str,
    payload: Dict[str, Any] = Body(...),
    db: Session = Depends(get_db),
):
    cam = db.get(Camera, camera_id)
    if not cam:
        raise HTTPException(404, "Camera not found")
    try:
        cleaned = validate_calibration(payload)
    except CalibrationValidationError as exc:
        raise HTTPException(422, str(exc)) from exc
    cam.calibration_json = json.dumps(cleaned)
    db.commit()
    db.refresh(cam)
    return CameraOut.from_orm_decoded(cam)


@router.delete("/{camera_id}/calibration", response_model=CameraOut)
def clear_calibration(camera_id: str, db: Session = Depends(get_db)):
    cam = db.get(Camera, camera_id)
    if not cam:
        raise HTTPException(404, "Camera not found")
    cam.calibration_json = None
    db.commit()
    db.refresh(cam)
    return CameraOut.from_orm_decoded(cam)


@router.delete("/{camera_id}", status_code=204)
def delete_camera(camera_id: str, db: Session = Depends(get_db)):
    cam = db.get(Camera, camera_id)
    if not cam:
        raise HTTPException(404, "Camera not found")
    used = (db.query(Incident).filter(Incident.camera_id == camera_id).count()
            + db.query(Upload).filter(Upload.camera_id == camera_id).count())
    if used:
        # Incidents keep pointing at the camera, so deleting it would orphan evidence.
        raise HTTPException(409, f"This camera is referenced by {used} incident(s)/upload(s) "
                                 "and cannot be deleted.")
    db.delete(cam)
    db.commit()
