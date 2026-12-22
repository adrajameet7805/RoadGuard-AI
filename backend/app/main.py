"""
main.py — FastAPI application entrypoint.

Run with:  uvicorn app.main:app --reload --port 8000
Auto docs at:  http://localhost:8000/docs
"""

import asyncio
import os
from typing import List

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from app.config import SNAPSHOTS_DIR, CLIPS_DIR
from app.db.database import SessionLocal, init_db
from app.detection import anpr
from app.jobs import job_manager
from app.middleware import UploadSizeLimitMiddleware
from app.routers import upload, incidents, analytics, settings, ws
from app.routers import uploads, cameras, config_api, telegram_api, discord_api, anpr_api, system, ws_jobs, demo, overview, reports, flags_api
from app.services import analysis_service


def parse_cors_origins(raw: str | None = None) -> List[str]:
    """Parse comma-separated CORS_ORIGINS / ALLOWED_ORIGINS env vars safely."""
    val = (
        (os.getenv("CORS_ORIGINS") or os.getenv("ALLOWED_ORIGINS") or "")
        if raw is None
        else raw
    ).strip()
    if not val:
        return ["*"]
    origins = [item.strip().rstrip("/") for item in val.split(",") if item.strip()]
    return origins or ["*"]


app = FastAPI(
    title="RoadGuard AI",
    description="Explainable real-time road accident detection and traffic-intelligence API.",
    version="1.0.0",
)

# Reject oversized uploads from the Content-Length header, before the body is received.
app.add_middleware(UploadSizeLimitMiddleware)

# Configurable via CORS_ORIGINS (comma-separated) for Vercel / HF Spaces / tunnels;
# defaults to "*" for local Vite dev.
app.add_middleware(
    CORSMiddleware,
    allow_origins=parse_cors_origins(),
    allow_credentials=True,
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
app.include_router(system.router)
app.include_router(ws_jobs.router)
# --- Phase 4 ---
app.include_router(demo.router)
app.include_router(overview.router)
# --- Phase 7 ---
app.include_router(reports.router)
# --- Phase 10+ ---
app.include_router(flags_api.router)
app.include_router(discord_api.router)
app.include_router(anpr_api.router)


@app.on_event("startup")
def on_startup():
    init_db()
    with SessionLocal() as db:
        anpr.purge_expired_plates(db)
    job_manager.bind_event_loop(asyncio.get_event_loop())
    analysis_service.mark_interrupted_uploads()   # jobs cut off by a restart are marked failed
    analysis_service.warm_up()                    # load YOLO in the background


@app.get("/api/health")
def health_check():
    return {"status": "ok", "service": "RoadGuard AI backend"}
