"""
overview.py — everything the Overview page shows, in ONE request.

Honesty rules (they are tested):
  * a metric with no data is null, never 0 ("Not available" in the UI),
  * sample data (the simulated demo) can be excluded, and its size is always reported,
  * times are grouped in the BROWSER's timezone (tz_offset_minutes), not UTC,
  * "detection performance" means processing speed/volume. Accuracy (precision, recall,
    F1) exists only when evaluate.py has been run on a labelled test set, and says so otherwise.
"""

import datetime as dt
from typing import Any, Dict, List

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.db.database import get_db
from app.db.models import Incident, Upload
from app.models.schemas import IncidentOut
from app.routers.uploads import _to_out
from app.services.evaluation_store import read_latest_evaluation

router = APIRouter(prefix="/api/overview", tags=["overview"])


@router.get("")
def overview(
    include_sample: bool = True,
    tz_offset_minutes: int = Query(0, ge=-840, le=840),     # browser's UTC offset, e.g. 330 for India
    days: int = Query(14, ge=1, le=90),
    db: Session = Depends(get_db),
):
    inc = db.query(Incident).filter(Incident.is_near_miss.is_(False))
    upl = db.query(Upload)
    if not include_sample:
        inc = inc.filter(Incident.is_sample.is_(False))
        upl = upl.filter(Upload.is_sample.is_(False))

    total = inc.count()
    avg_conf = inc.with_entities(func.avg(Incident.confidence)).scalar() if total else None
    by_sev = {"Low": 0, "Medium": 0, "High": 0}
    for sev, n in inc.with_entities(Incident.severity, func.count()).group_by(Incident.severity):
        by_sev[sev] = n
    by_status = {"pending_review": 0, "confirmed": 0, "false_alarm": 0, "unverified": 0}
    for st, n in inc.with_entities(Incident.status, func.count()).group_by(Incident.status):
        by_status[st] = n

    # Local time = stored UTC shifted by the browser's offset, then grouped.
    local = func.datetime(Incident.created_at, f"{tz_offset_minutes:+d} minutes")
    per_day = dict(inc.with_entities(func.strftime("%Y-%m-%d", local), func.count()).group_by(func.strftime("%Y-%m-%d", local)))
    per_hour = dict(inc.with_entities(func.strftime("%H", local), func.count()).group_by(func.strftime("%H", local)))
    today = (dt.datetime.utcnow() + dt.timedelta(minutes=tz_offset_minutes)).date()
    trend = [{"date": (today - dt.timedelta(days=i)).isoformat(),
              "count": per_day.get((today - dt.timedelta(days=i)).isoformat(), 0)} for i in range(days - 1, -1, -1)]
    hourly = [{"hour": h, "count": per_hour.get(f"{h:02d}", 0)} for h in range(24)]

    recent = [IncidentOut.from_orm_decoded(i) for i in inc.order_by(Incident.created_at.desc()).limit(5)]

    done = upl.filter(Upload.status == "completed")
    videos = done.count()
    fps_values = [f for (f,) in done.with_entities(Upload.avg_fps).filter(Upload.avg_fps.isnot(None))]
    frames = done.with_entities(func.coalesce(func.sum(Upload.frames_processed), 0)).scalar()
    detections = done.with_entities(func.coalesce(func.sum(Upload.detections_count), 0)).scalar()
    found = done.with_entities(func.coalesce(func.sum(Upload.incidents_found), 0)).scalar()

    latest = upl.order_by(Upload.created_at.desc()).first()
    return {
        "include_sample": include_sample,
        "kpis": {
            "total_incidents": total,
            "high_severity": by_sev["High"],
            "videos_processed": videos,
            "avg_confidence": round(avg_conf, 1) if avg_conf is not None else None,
            "avg_confidence_note": ("Rule score from the multi-signal engine (0-100). It is not a probability."),
        },
        "severity": by_sev,
        "status": by_status,
        "trend": trend,
        "hourly": hourly,
        "hourly_basis": "Hour of day (your local time) when the incident was DETECTED, not when the footage was recorded.",
        "recent": recent,
        "performance": {
            "videos_analysed": videos,
            "frames_analysed": int(frames),
            "detections": int(detections),
            "avg_fps": round(sum(fps_values) / len(fps_values), 1) if fps_values else None,
            "avg_fps_note": None if fps_values else "Not available: no video has been analysed yet.",
            "incidents_per_video": round(found / videos, 2) if videos else None,
            "accuracy": read_latest_evaluation(),
        },
        "sample": {
            "incidents": db.query(Incident).filter(Incident.is_sample.is_(True), Incident.is_near_miss.is_(False)).count(),
            "uploads": db.query(Upload).filter(Upload.is_sample.is_(True)).count(),
        },
        "latest_upload": _to_out(db, latest).model_dump(mode="json") if latest else None,
    }
