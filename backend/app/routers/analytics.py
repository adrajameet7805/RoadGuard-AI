"""
analytics.py — aggregated numbers for the Analytics page.

Accuracy / precision / recall / F1 / confusion matrix are NOT computed
live from production traffic (we have no ground-truth labels for random
uploaded videos). Instead they are read ONLY from data/evaluation/latest.json
written by backend/evaluate.py against a labelled dataset; otherwise the
API returns available=False with a plain reason.
"""

from typing import Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.db.database import get_db
from app.db import crud
from app.db.models import Incident
from app.models.schemas import AnalyticsSummaryOut
from app.services.evaluation_store import read_latest_evaluation

router = APIRouter(prefix="/api/analytics", tags=["analytics"])


@router.get("/summary", response_model=AnalyticsSummaryOut)
def summary(include_sample: bool = True, db: Session = Depends(get_db)):
    total = crud.count_total_incidents(db, include_sample=include_sample)
    by_severity = crud.count_by_severity(db, include_sample=include_sample)
    by_status = crud.count_by_status(db, include_sample=include_sample)
    avg_conf = crud.average_confidence(db, include_sample=include_sample)
    avg_response = crud.average_response_time_seconds(db, include_sample=include_sample)
    sample_incidents = crud.count_sample_incidents(db)

    src_q = db.query(Incident.video_source).filter(Incident.is_near_miss.is_(False))
    if not include_sample:
        src_q = src_q.filter(Incident.is_sample.is_(False))
    active_sources = src_q.filter(Incident.video_source.isnot(None)).distinct().count()

    return AnalyticsSummaryOut(
        total_incidents=total,
        by_severity=by_severity,
        by_status=by_status,
        average_confidence=avg_conf,
        average_response_time_seconds=avg_response,
        active_sources=active_sources,
        sample_incidents=sample_incidents,
        include_sample=include_sample,
    )


@router.get("/timeseries")
def timeseries(
    days: int = Query(14, ge=1, le=90),
    tz_offset_minutes: int = Query(0, ge=-840, le=840),
    include_sample: bool = True,
    db: Session = Depends(get_db),
):
    return {
        "days": crud.incidents_per_day(
            db, days=days, tz_offset_minutes=tz_offset_minutes, include_sample=include_sample
        ),
        "basis": "Local calendar day when each incident was DETECTED, not when the footage was recorded.",
    }


@router.get("/peak-hours")
def peak_hours(
    tz_offset_minutes: int = Query(0, ge=-840, le=840),
    include_sample: bool = True,
    db: Session = Depends(get_db),
):
    return {
        "hours": crud.incidents_by_hour_of_day(
            db, tz_offset_minutes=tz_offset_minutes, include_sample=include_sample
        ),
        "basis": "Hour of day (your local time) when each incident was DETECTED, not when the footage was recorded.",
    }


@router.get("/hotspots")
def hotspots(
    top_n: int = Query(10, ge=1, le=50),
    include_sample: bool = True,
    include_near_misses: bool = False,
    eps_meters: Optional[float] = Query(None, ge=10, le=10000),
    min_samples: Optional[int] = Query(None, ge=2, le=100),
    db: Session = Depends(get_db),
):
    info = crud.hotspot_clusters(
        db,
        top_n=top_n,
        include_sample=include_sample,
        include_near_misses=include_near_misses,
        eps_meters=eps_meters,
        min_samples=min_samples,
    )
    return {
        "locations": info["hotspots"],
        "unlocated_count": crud.count_unlocated_incidents(
            db, include_sample=include_sample, include_near_misses=include_near_misses
        ),
        "noise": info["noise"],
        "noise_count": info["noise_count"],
        "clustering_method": info["method"],
        "fallback_reason": info["fallback_reason"],
        "eps_meters": info["eps_meters"],
        "min_samples": info["min_samples"],
    }


@router.get("/distributions")
def distributions(include_sample: bool = True, db: Session = Depends(get_db)):
    data = crud.analytics_distributions(db, include_sample=include_sample)
    return {
        **data,
        "vehicle_classes_basis": "Number of incidents in which each detected vehicle or road-user class appeared.",
        "confidence_note": "Rule score (0-100) from the multi-signal detector, not a probability.",
    }


@router.get("/evaluation")
def evaluation():
    """Return precision/recall/F1/confusion-matrix ONLY from data/evaluation/latest.json
    written by evaluate.py. Never serves synthetic placeholder numbers."""
    return read_latest_evaluation()
