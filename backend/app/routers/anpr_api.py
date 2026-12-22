"""anpr_api.py — privacy purge endpoints for ANPR plate records."""

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app import flags
from app.db.database import get_db
from app.detection import anpr

router = APIRouter(prefix="/api/anpr", tags=["anpr"])


@router.post("/purge")
def purge_all(db: Session = Depends(get_db)):
    if not flags.is_enabled("anpr_privacy"):
        raise HTTPException(400, "ANPR feature flag is OFF (ROADGUARD_FLAG_ANPR_PRIVACY).")
    purged = anpr.purge_all_plates(db, actor="operator")
    return {"ok": True, "purged_count": purged}


@router.post("/purge-expired")
def purge_expired(db: Session = Depends(get_db)):
    purged = anpr.purge_expired_plates(db)
    return {"ok": True, "purged_count": purged}
