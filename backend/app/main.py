"""
main.py — FastAPI application entrypoint.

Run with:  uvicorn app.main:app --reload --port 8000
Auto docs at:  http://localhost:8000/docs
"""

import asyncio
from contextlib import asynccontextmanager
import os
from typing import List

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from app import flags
from app.auth import service as auth_service
from app.auth.middleware import AuthEnforcementMiddleware
from app.auth.security import validate_auth_startup_config
from app.config import SNAPSHOTS_DIR, CLIPS_DIR
from app.db.database import SessionLocal, init_db
from app.detection import anpr
from app.jobs import job_manager
from app.middleware import UploadSizeLimitMiddleware
from app.routers import upload, incidents, analytics, settings, ws
from app.routers import uploads, cameras, config_api, telegram_api, telegram_bot_router, discord_api, anpr_api, auth, system, ws_jobs, demo, overview, reports, flags_api, ops_api
from app.services import analysis_service
from app.telegram_bot import manager as telegram_bot_manager


def parse_cors_origins(raw: str | None = None, *, auth_enabled: bool | None = None) -> List[str]:
    """Parse comma-separated CORS_ORIGINS / ALLOWED_ORIGINS env vars safely."""
    auth_on = flags.is_enabled("auth") if auth_enabled is None else auth_enabled
    val = (
        (os.getenv("CORS_ORIGINS") or os.getenv("ALLOWED_ORIGINS") or "")
        if raw is None
        else raw
    ).strip()
    if not val:
        return ["http://localhost:5173", "http://127.0.0.1:5173"] if auth_on else ["*"]
    origins = [item.strip().rstrip("/") for item in val.split(",") if item.strip()]
    if auth_on:
        origins = [o for o in origins if o != "*"]
        return origins or ["http://localhost:5173", "http://127.0.0.1:5173"]
    return origins or ["*"]


def on_startup(loop=None):
    validate_auth_startup_config()
    init_db()
    with SessionLocal() as db:
        auth_service.bootstrap_admin_from_env(db)
        anpr.purge_expired_plates(db)
    if loop is None:
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            loop = asyncio.new_event_loop()
    job_manager.bind_event_loop(loop)
    analysis_service.mark_interrupted_uploads()   # jobs cut off by a restart are marked failed
    analysis_service.warm_up()                    # load YOLO in the background
    telegram_bot_manager.start()                  # no-op unless ROADGUARD_FLAG_TELEGRAM_BOT is ON


@asynccontextmanager
async def lifespan(_app: FastAPI):
    on_startup(asyncio.get_running_loop())
    try:
        yield
    finally:
        telegram_bot_manager.stop()


app = FastAPI(
    title="RoadGuard AI",
    description="Explainable real-time road accident detection and traffic-intelligence API.",
    version="1.0.0",
    lifespan=lifespan,
)

# Reject oversized uploads from the Content-Length header, before the body is received.
app.add_middleware(UploadSizeLimitMiddleware)
# Role-based auth enforcement (transparent pass-through when ROADGUARD_FLAG_AUTH=false).
app.add_middleware(AuthEnforcementMiddleware)

# Configurable via CORS_ORIGINS (comma-separated) for Vercel / HF Spaces / tunnels;
# defaults to "*" for local dev when auth is OFF, or explicit local origins when auth is ON.
# Never pair wildcard "*" with allow_credentials=True.
_cors_origins = parse_cors_origins()
app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_credentials=_cors_origins != ["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# Serve saved snapshots/clips directly so the frontend can <img>/<video> them.
app.mount("/media/snapshots", StaticFiles(directory=str(SNAPSHOTS_DIR)), name="snapshots")
app.mount("/media/clips", StaticFiles(directory=str(CLIPS_DIR)), name="clips")

app.include_router(upload.router)
app.include_router(incidents.router)
app.include_router(analytics.router)
app.include_router(settings.router)
app.include_router(ws.router)
# --- Phase 2 ---
app.include_router(uploads.router)
app.include_router(cameras.router)
app.include_router(config_api.router)
app.include_router(telegram_api.router)
app.include_router(telegram_bot_router.router)
app.include_router(system.router)
app.include_router(ws_jobs.router)
# --- Phase 4 ---
app.include_router(demo.router)
app.include_router(overview.router)
# --- Phase 7 ---
app.include_router(reports.router)
# --- Phase 10+ ---
app.include_router(flags_api.router)
app.include_router(ops_api.router)
app.include_router(discord_api.router)
app.include_router(anpr_api.router)
app.include_router(auth.router)


@app.get("/api/health")
def health_check():
    return {"status": "ok", "service": "RoadGuard AI backend"}
