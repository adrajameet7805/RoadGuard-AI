"""
config_api.py — the Settings page's backend.

GET  /api/config  -> current values + the specs (labels, ranges, help text)
PUT  /api/config  -> validate everything, then save (all-or-nothing)

Keys that already lived in the original `app_settings` table (sensitivity,
telegram_enabled) are read/written there so the older Settings endpoint keeps
working; every other key lives in the new `settings` table.
The Telegram token is NEVER returned: only `telegram_bot_token_is_set`.
Omit a key to keep it; send "" to clear it.
"""

from typing import Any, Dict

from fastapi import APIRouter, Body, Depends, HTTPException
from sqlalchemy.orm import Session

from app.db import crud, settings_store
from app.db.database import get_db

router = APIRouter(prefix="/api/config", tags=["config"])

LEGACY_SPECS = {
    "sensitivity": dict(type="float", min=0.2, max=2.0, default=1.0, label="Detection sensitivity",
                        help="Scales every rule threshold. Above 1 triggers more easily "
                             "(more alerts, more false alarms); below 1 is stricter."),
    "telegram_enabled": dict(type="bool", default=False, label="Send Telegram alerts",
                             help="When on, every new incident is sent to Telegram."),
}


def _view(db: Session) -> Dict[str, Any]:
    legacy = crud.get_settings(db)
    values = settings_store.public_view(settings_store.get_all(db))
    values["sensitivity"] = legacy.sensitivity
    values["telegram_enabled"] = bool(legacy.telegram_enabled)
    specs = settings_store.describe() + [{"key": k, **v} for k, v in LEGACY_SPECS.items()]
    return {"values": values, "specs": specs}


@router.get("")
def get_config(db: Session = Depends(get_db)):
    return _view(db)


@router.put("")
def update_config(payload: Dict[str, Any] = Body(...), db: Session = Depends(get_db)):
    errors: Dict[str, str] = {}
    legacy_updates: Dict[str, Any] = {}
    store_updates = {k: v for k, v in payload.items() if k not in LEGACY_SPECS}

    if "sensitivity" in payload:
        v = payload["sensitivity"]
        if isinstance(v, bool) or not isinstance(v, (int, float)) or not 0.2 <= v <= 2.0:
            errors["sensitivity"] = "must be a number between 0.2 and 2.0"
        else:
            legacy_updates["sensitivity"] = float(v)
    if "telegram_enabled" in payload:
        if not isinstance(payload["telegram_enabled"], bool):
            errors["telegram_enabled"] = "must be true or false"
        else:
            legacy_updates["telegram_enabled"] = payload["telegram_enabled"]

    cleaned, store_errors = settings_store.validate_many(store_updates)
    errors.update(store_errors)
    if errors:   # nothing has been written yet: one bad value rejects the whole request
        raise HTTPException(422, detail={"errors": errors})
    if cleaned:
        settings_store.update_many(db, cleaned)
    if legacy_updates:
        crud.update_settings(db, **legacy_updates)
    return _view(db)


@router.put("")
def update_config(payload: Dict[str, Any] = Body(...), db: Session = Depends(get_db)):
    errors: Dict[str, str] = {}
    legacy_updates: Dict[str, Any] = {}
    store_updates = {k: v for k, v in payload.items() if k not in LEGACY_SPECS}

    if "sensitivity" in payload:
        v = payload["sensitivity"]
        if isinstance(v, bool) or not isinstance(v, (int, float)) or not 0.2 <= v <= 2.0:
            errors["sensitivity"] = "must be a number between 0.2 and 2.0"
        else:
            legacy_updates["sensitivity"] = float(v)
    if "telegram_enabled" in payload:
        if not isinstance(payload["telegram_enabled"], bool):
            errors["telegram_enabled"] = "must be true or false"
        else:
            legacy_updates["telegram_enabled"] = payload["telegram_enabled"]

    try:
        if store_updates:
            # validate first (raises before anything is written)
            settings_store.update_many(db, {}) if False else None
            for k, v in store_updates.items():
                if k not in settings_store.SPECS:
                    errors[k] = "is not a known setting"
                else:
                    try:
                        settings_store._coerce(k, settings_store.SPECS[k], v)
                    except ValueError as exc:
                        errors[k] = str(exc)
        if errors:
            raise settings_store.SettingsValidationError(errors)
        if store_updates:
            settings_store.update_many(db, store_updates)
        if legacy_updates:
            crud.update_settings(db, **legacy_updates)
    except settings_store.SettingsValidationError as exc:
        raise HTTPException(422, detail={"errors": exc.errors})
    return _view(db)
