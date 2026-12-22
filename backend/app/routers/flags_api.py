"""flags_api.py — read-only inspection of runtime feature flags (all OFF by default)."""

from fastapi import APIRouter

from app.flags import all_flags

router = APIRouter(prefix="/api/flags", tags=["flags"])


@router.get("")
def get_flags():
    return {"flags": all_flags()}
