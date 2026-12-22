"""settings.py — read/update the single-row app settings used by the Settings page."""

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.db.database import get_db
from app.db import crud
from app.models.schemas import SettingsOut, SettingsUpdate
from app.utils.telegram import is_configured as telegram_configured

router = APIRouter(prefix="/api/settings", tags=["settings"])


@router.get("", response_model=SettingsOut)
def get_settings(db: Session = Depends(get_db)):
    s = crud.get_settings(db)
    return SettingsOut(
        sensitivity=s.sensitivity,
        telegram_enabled=s.telegram_enabled,
        dark_mode_default=s.dark_mode_default,
        telegram_configured=telegram_configured(),
    )


@router.put("", response_model=SettingsOut)
def update_settings(payload: SettingsUpdate, db: Session = Depends(get_db)):
    s = crud.update_settings(db, **payload.model_dump(exclude_unset=True))
    return SettingsOut(
        sensitivity=s.sensitivity,
        telegram_enabled=s.telegram_enabled,
        dark_mode_default=s.dark_mode_default,
        telegram_configured=telegram_configured(),
    )
