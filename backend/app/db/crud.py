"""
crud.py — all direct database access goes through here, so routers stay
thin and the query logic (filters, pagination, aggregation) lives in one
testable place.
"""

from collections import Counter
import datetime as dt
import json
from typing import List, Optional

from sqlalchemy import case, func
from sqlalchemy.orm import Session

from app import flags
from app.db.models import Incident, AppSettings
from app.utils.hotspots import GeoPoint, build_grid_hotspots, compute_hotspots


# ---------------------------------------------------------------------------
# Incidents
# ---------------------------------------------------------------------------

def create_incident(db: Session, **kwargs) -> Incident:
    # list fields are stored as JSON text in SQLite
    for list_field in ("triggered_rules", "track_ids", "class_names", "probable_causes"):
        if list_field in kwargs and kwargs[list_field] is not None and not isinstance(kwargs[list_field], str):
            kwargs[list_field] = json.dumps(kwargs[list_field])

    incident = Incident(**kwargs)
    db.add(incident)
    db.commit()
    db.refresh(incident)
    return incident


def get_incident(db: Session, incident_id: str) -> Optional[Incident]:
    return db.query(Incident).filter(Incident.id == incident_id).first()


def update_incident_clip_path(db: Session, incident_id: str, clip_path: str) -> Optional[Incident]:
    incident = get_incident(db, incident_id)
    if incident:
        incident.clip_path = clip_path
        db.commit()
        db.refresh(incident)
    return incident


def update_incident_status(db: Session, incident_id: str, status: str) -> Optional[Incident]:
    incident = get_incident(db, incident_id)
    if incident:
        incident.status = status
        incident.reviewed_at = dt.datetime.utcnow()
        db.commit()
        db.refresh(incident)
    return incident


# Server-side sorting. Severity is sorted by MEANING (Low < Medium < High), not alphabetically
# (alphabetical would put High before Low before Medium).
SORT_COLUMNS = {
    "created_at": Incident.created_at,
    "confidence": Incident.confidence,
    "status": Incident.status,
    "location": Incident.location_label,
    "severity": case((Incident.severity == "High", 3), (Incident.severity == "Medium", 2), else_=1),
}


def _filtered_incidents_query(
    db: Session,
    severity: Optional[str] = None,
    status: Optional[str] = None,
    date_from: Optional[dt.datetime] = None,
    date_to: Optional[dt.datetime] = None,
    search: Optional[str] = None,
    upload_id: Optional[str] = None,
    camera_id: Optional[str] = None,
    include_sample: bool = True,
    near_miss: str = "exclude",
):
    query = db.query(Incident)
    if near_miss == "exclude":
        query = query.filter(Incident.is_near_miss.is_(False))
    elif near_miss == "only":
        query = query.filter(Incident.is_near_miss.is_(True))
    if not include_sample:
        query = query.filter(Incident.is_sample.is_(False))
    if upload_id:
        query = query.filter(Incident.upload_id == upload_id)
    if camera_id:
        query = query.filter(Incident.camera_id == camera_id)
    if severity:
        query = query.filter(Incident.severity == severity)
    if status:
        query = query.filter(Incident.status == status)
    if date_from:
        query = query.filter(Incident.created_at >= date_from)
    if date_to:
        query = query.filter(Incident.created_at <= date_to)
    if search:
        like = f"%{search}%"
        # Matches the place, the source file, the incident ID, the rule label
        # ("overlap + sudden stop") and the severity word, so the global search box
        # finds an incident however the operator remembers it.
        query = query.filter(
            (Incident.location_label.like(like)) | (Incident.video_source.like(like))
            | (Incident.id.like(like)) | (Incident.short_label.like(like))
            | (Incident.severity.like(like))
        )
    return query


def list_incidents(
    db: Session,
    severity: Optional[str] = None,
    status: Optional[str] = None,
    date_from: Optional[dt.datetime] = None,
    date_to: Optional[dt.datetime] = None,
    search: Optional[str] = None,
    page: int = 1,
    page_size: int = 20,
    upload_id: Optional[str] = None,
    sort_by: str = "created_at",
    sort_dir: str = "desc",
    near_miss: str = "exclude",
):
    query = _filtered_incidents_query(
        db, severity=severity, status=status, date_from=date_from, date_to=date_to,
        search=search, upload_id=upload_id, near_miss=near_miss,
    )

    total = query.count()
    column = SORT_COLUMNS[sort_by]
    primary = column.desc() if sort_dir == "desc" else column.asc()
    items = (
        # created_at then id break ties, so page 2 never repeats or skips a row of page 1
        query.order_by(primary, Incident.created_at.desc(), Incident.id)
        .offset((page - 1) * page_size)
        .limit(page_size)
        .all()
    )
    return items, total


def _build_hotspots(rows, grid_precision: int = 3, top_n: Optional[int] = None) -> List[dict]:
    """Group located incident rows into a coarse lat/lng grid to surface accident-prone zones."""
    points = [GeoPoint(lat=lat, lng=lng, label=label) for lat, lng, label in rows if lat is not None and lng is not None]
    return build_grid_hotspots(points, grid_precision=grid_precision, top_n=top_n)


def list_map_incidents(
    db: Session,
    severity: Optional[str] = None,
    status: Optional[str] = None,
    date_from: Optional[dt.datetime] = None,
    date_to: Optional[dt.datetime] = None,
    location: Optional[str] = None,
    camera_id: Optional[str] = None,
    include_sample: bool = True,
    include_near_misses: bool = False,
    eps_meters: Optional[float] = None,
    min_samples: Optional[int] = None,
    with_meta: bool = False,
):
    from app.db import settings_store  # local import avoids circular dependency

    query = _filtered_incidents_query(
        db, severity=severity, status=status, date_from=date_from, date_to=date_to,
        search=location, camera_id=camera_id, include_sample=include_sample,
        near_miss="include" if include_near_misses else "exclude",
    )
    rows = query.order_by(Incident.created_at.desc(), Incident.id).all()
    located = [i for i in rows if i.location_lat is not None and i.location_lng is not None]
    unlocated = [i for i in rows if i.location_lat is None or i.location_lng is None]
    params = settings_store.dbscan_params(db)
    cluster_info = compute_hotspots(
        [
            GeoPoint(lat=i.location_lat, lng=i.location_lng, label=i.location_label, incident_id=i.id)
            for i in located
        ],
        use_dbscan=flags.is_enabled("dbscan_clustering"),
        eps_meters=float(eps_meters) if eps_meters is not None else params["eps_meters"],
        min_samples=int(min_samples) if min_samples is not None else params["min_samples"],
        min_incidents_fallback=params["min_incidents_fallback"],
    )
    if with_meta:
        return located, unlocated, cluster_info
    return located, unlocated, cluster_info["hotspots"]


def list_incidents_for_export(
    db: Session,
    date_from=None,
    date_to=None,
    *,
    include_sample: bool = True,
    near_miss: str = "exclude",
) -> List[Incident]:
    query = _filtered_incidents_query(
        db,
        date_from=date_from,
        date_to=date_to,
        include_sample=include_sample,
        near_miss=near_miss,
    )
    return query.order_by(Incident.created_at.desc(), Incident.id).all()


# ---------------------------------------------------------------------------
# Analytics
# ---------------------------------------------------------------------------

def _analytics_query(db: Session, include_sample: bool = True):
    # Near-misses are NEVER counted in accident or confirmed totals.
    q = db.query(Incident).filter(Incident.is_near_miss.is_(False))
    if not include_sample:
        q = q.filter(Incident.is_sample.is_(False))
    return q


def count_near_misses(db: Session, include_sample: bool = True) -> int:
    q = db.query(Incident).filter(Incident.is_near_miss.is_(True))
    if not include_sample:
        q = q.filter(Incident.is_sample.is_(False))
    return q.count()


def count_total_incidents(db: Session, include_sample: bool = True) -> int:
    return _analytics_query(db, include_sample).count()


def count_sample_incidents(db: Session) -> int:
    return db.query(Incident).filter(Incident.is_sample.is_(True), Incident.is_near_miss.is_(False)).count()


def count_by_severity(db: Session, include_sample: bool = True) -> dict:
    rows = (
        _analytics_query(db, include_sample)
        .with_entities(Incident.severity, func.count(Incident.id))
        .group_by(Incident.severity)
        .all()
    )
    result = {"Low": 0, "Medium": 0, "High": 0}
    for severity, count in rows:
        result[severity] = count
    return result


def count_by_status(db: Session, include_sample: bool = True) -> dict:
    rows = (
        _analytics_query(db, include_sample)
        .with_entities(Incident.status, func.count(Incident.id))
        .group_by(Incident.status)
        .all()
    )
    result = {"pending_review": 0, "confirmed": 0, "false_alarm": 0, "unverified": 0}
    for status, count in rows:
        result[status] = count
    return result


def average_confidence(db: Session, include_sample: bool = True) -> Optional[float]:
    avg = _analytics_query(db, include_sample).with_entities(func.avg(Incident.confidence)).scalar()
    return round(avg, 1) if avg is not None else None


def average_response_time_seconds(db: Session, include_sample: bool = True) -> Optional[float]:
    """Average time between detection (created_at) and human review (reviewed_at),
    across incidents that have actually been reviewed."""
    rows = (
        _analytics_query(db, include_sample)
        .with_entities(Incident.created_at, Incident.reviewed_at)
        .filter(Incident.reviewed_at.isnot(None))
        .all()
    )
    if not rows:
        return None
    deltas = [(reviewed - created).total_seconds() for created, reviewed in rows]
    return round(sum(deltas) / len(deltas), 1)


def _db_dialect_name(db: Session) -> str:
    """Return lowercase SQLAlchemy dialect name (e.g. 'sqlite', 'postgresql')."""
    try:
        bind = db.get_bind()
        return (bind.dialect.name or "").lower() if bind is not None else ""
    except Exception:  # noqa: BLE001
        return ""


def incidents_per_day(db: Session, days: int = 14, tz_offset_minutes: int = 0, include_sample: bool = True) -> List[dict]:
    offset = dt.timedelta(minutes=tz_offset_minutes)
    today = (dt.datetime.utcnow() + offset).date()
    if _db_dialect_name(db) == "sqlite":
        local = func.datetime(Incident.created_at, f"{tz_offset_minutes:+d} minutes")
        per_day = dict(
            _analytics_query(db, include_sample)
            .with_entities(func.strftime("%Y-%m-%d", local), func.count(Incident.id))
            .group_by(func.strftime("%Y-%m-%d", local))
            .all()
        )
    else:
        # Dialect-safe fallback for PostgreSQL and other non-SQLite databases
        start_local = dt.datetime.combine(today - dt.timedelta(days=days - 1), dt.time.min)
        cutoff_utc = start_local - offset - dt.timedelta(days=1)
        rows = (
            _analytics_query(db, include_sample)
            .with_entities(Incident.created_at)
            .filter(Incident.created_at >= cutoff_utc)
            .all()
        )
        per_day = Counter(
            (ts + offset).date().isoformat()
            for (ts,) in rows
            if ts is not None
        )
    return [
        {
            "date": (today - dt.timedelta(days=i)).isoformat(),
            "count": per_day.get((today - dt.timedelta(days=i)).isoformat(), 0),
        }
        for i in range(days - 1, -1, -1)
    ]


def incidents_by_hour_of_day(db: Session, tz_offset_minutes: int = 0, include_sample: bool = True) -> List[dict]:
    if _db_dialect_name(db) == "sqlite":
        local = func.datetime(Incident.created_at, f"{tz_offset_minutes:+d} minutes")
        per_hour = dict(
            _analytics_query(db, include_sample)
            .with_entities(func.strftime("%H", local), func.count(Incident.id))
            .group_by(func.strftime("%H", local))
            .all()
        )
        return [{"hour": h, "count": per_hour.get(f"{h:02d}", 0)} for h in range(24)]

    offset = dt.timedelta(minutes=tz_offset_minutes)
    rows = _analytics_query(db, include_sample).with_entities(Incident.created_at).all()
    counts = Counter(
        (ts + offset).hour
        for (ts,) in rows
        if ts is not None
    )
    return [{"hour": h, "count": counts.get(h, 0)} for h in range(24)]


def hotspot_clusters(
    db: Session,
    grid_precision: int = 3,
    top_n: int = 10,
    include_sample: bool = True,
    include_near_misses: bool = False,
    eps_meters: Optional[float] = None,
    min_samples: Optional[int] = None,
) -> dict:
    """Compute hotspot clusters (Haversine DBSCAN when flagged, else grid) & separate noise."""
    from app.db import settings_store  # local import avoids circular dependency

    base_q = db.query(Incident) if include_near_misses else _analytics_query(db, include_sample)
    if include_near_misses and not include_sample:
        base_q = base_q.filter(Incident.is_sample.is_(False))
    rows = (
        base_q.with_entities(Incident.location_lat, Incident.location_lng, Incident.location_label, Incident.id)
        .filter(Incident.location_lat.isnot(None), Incident.location_lng.isnot(None))
        .all()
    )
    params = settings_store.dbscan_params(db)
    return compute_hotspots(
        [GeoPoint(lat=lat, lng=lng, label=label, incident_id=inc_id) for lat, lng, label, inc_id in rows],
        use_dbscan=flags.is_enabled("dbscan_clustering"),
        eps_meters=float(eps_meters) if eps_meters is not None else params["eps_meters"],
        min_samples=int(min_samples) if min_samples is not None else params["min_samples"],
        min_incidents_fallback=params["min_incidents_fallback"],
        grid_precision=grid_precision,
        top_n=top_n,
    )


def hotspot_locations(db: Session, grid_precision: int = 3, top_n: int = 10, include_sample: bool = True) -> List[dict]:
    """Group incidents into a coarse lat/lng grid (or DBSCAN when flagged) to find accident-prone zones."""
    return hotspot_clusters(
        db, grid_precision=grid_precision, top_n=top_n, include_sample=include_sample
    )["hotspots"]


def count_unlocated_incidents(
    db: Session, include_sample: bool = True, include_near_misses: bool = False
) -> int:
    q = db.query(Incident) if include_near_misses else _analytics_query(db, include_sample)
    if include_near_misses and not include_sample:
        q = q.filter(Incident.is_sample.is_(False))
    return q.filter((Incident.location_lat.is_(None)) | (Incident.location_lng.is_(None))).count()


def analytics_distributions(db: Session, include_sample: bool = True) -> dict:
    """Return vehicle-class counts and rule-score (confidence) histogram buckets."""
    rows = _analytics_query(db, include_sample).with_entities(Incident.class_names, Incident.confidence).all()

    class_counts: dict = {}
    buckets = [
        {"range": "0-19", "min": 0, "max": 19, "count": 0},
        {"range": "20-39", "min": 20, "max": 39, "count": 0},
        {"range": "40-59", "min": 40, "max": 59, "count": 0},
        {"range": "60-79", "min": 60, "max": 79, "count": 0},
        {"range": "80-100", "min": 80, "max": 100, "count": 0},
    ]

    for raw_classes, conf in rows:
        if raw_classes:
            try:
                decoded = json.loads(raw_classes)
            except (ValueError, TypeError):
                decoded = []
            for cls in {str(c).strip() for c in decoded if str(c).strip()}:
                class_counts[cls] = class_counts.get(cls, 0) + 1

        if conf is not None:
            score = max(0.0, min(100.0, float(conf)))
            idx = 4 if score >= 80 else int(score // 20)
            buckets[idx]["count"] += 1

    vehicle_classes = [
        {"name": name, "count": count}
        for name, count in sorted(class_counts.items(), key=lambda kv: (-kv[1], kv[0]))
    ]
    return {
        "vehicle_classes": vehicle_classes,
        "confidence_buckets": [{"range": b["range"], "count": b["count"]} for b in buckets],
    }


# ---------------------------------------------------------------------------
# Settings (single-row table)
# ---------------------------------------------------------------------------

def get_settings(db: Session) -> AppSettings:
    settings = db.query(AppSettings).filter(AppSettings.id == 1).first()
    if not settings:
        settings = AppSettings(id=1, sensitivity=1.0, telegram_enabled=False, dark_mode_default=True)
        db.add(settings)
        db.commit()
        db.refresh(settings)
    return settings


def update_settings(db: Session, **kwargs) -> AppSettings:
    settings = get_settings(db)
    for key, value in kwargs.items():
        if value is not None and hasattr(settings, key):
            setattr(settings, key, value)
    db.commit()
    db.refresh(settings)
    return settings
