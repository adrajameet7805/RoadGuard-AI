"""anpr_api.py — privacy purge and audited admin unmask endpoints for ANPR plate records."""

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session

from app import flags
from app.auth import service as auth_service
from app.auth.policy import client_ip_from_request
from app.db import history
from app.db.database import get_db
from app.db.models import Incident
from app.detection import anpr

router = APIRouter(prefix="/api/anpr", tags=["anpr"])


def _actor_name(request: Request, fallback: str = "operator") -> str:
    user = getattr(request.state, "user", None)
    return user.username if user else fallback


@router.post("/purge")
def purge_all(request: Request, db: Session = Depends(get_db)):
    if not flags.is_enabled("anpr_privacy"):
        raise HTTPException(400, "ANPR feature flag is OFF (ROADGUARD_FLAG_ANPR_PRIVACY).")
    actor = _actor_name(request)
    purged = anpr.purge_all_plates(db, actor=actor)
    return {"ok": True, "purged_count": purged}


@router.post("/purge-expired")
def purge_expired(db: Session = Depends(get_db)):
    purged = anpr.purge_expired_plates(db)
    return {"ok": True, "purged_count": purged}


@router.get("/{incident_id}/unmask")
def unmask_plate(incident_id: str, request: Request, db: Session = Depends(get_db)):
    if not flags.is_enabled("anpr_privacy"):
        raise HTTPException(400, "ANPR feature flag is OFF (ROADGUARD_FLAG_ANPR_PRIVACY).")
    inc = db.get(Incident, incident_id)
    if inc is None:
        raise HTTPException(404, "Incident not found")
    actor = _actor_name(request, fallback="admin")
    history.record_action(
        db,
        incident_id,
        "anpr_unmasked",
        actor=actor,
        note="License plate unmasked by administrator.",
    )
    if flags.is_enabled("auth"):
        auth_service.record_audit(
            db,
            "anpr_unmasked",
            actor_username=actor,
            ip_address=client_ip_from_request(request),
            detail=f"incident_id={incident_id}",
        )
    return {
        "incident_id": inc.id,
        "plate_number": inc.plate_number,
        "plate_status": inc.plate_status,
        "plate_confidence": inc.plate_confidence,
    }
