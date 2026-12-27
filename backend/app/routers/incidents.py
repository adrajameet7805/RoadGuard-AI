"""
incidents.py — list/filter/paginate incidents, fetch one, update its
status (the confirm / false-alarm action from the dashboard), serve the
saved snapshot/clip files, and export CSV/PDF reports.
"""

import datetime as dt
from pathlib import Path
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.db.database import get_db
from app.db import crud, history
from app.detection import anpr
from app.models.schemas import utc_iso, IncidentOut, IncidentListOut, IncidentMapOut, IncidentStatusUpdate
from app.utils.export import incidents_to_csv, incidents_to_pdf

router = APIRouter(prefix="/api/incidents", tags=["incidents"])


def _naive_utc(value: Optional[dt.datetime]) -> Optional[dt.datetime]:
    """The database stores naive UTC. A client may send "...Z" or "+05:30"; convert instead of comparing
    an aware datetime with naive text (which silently matches the wrong rows)."""
    if value is None or value.tzinfo is None:
        return value
    return value.astimezone(dt.timezone.utc).replace(tzinfo=None)


@router.get("", response_model=IncidentListOut)
def list_incidents(
    severity: Optional[str] = None,
    status: Optional[str] = None,
    date_from: Optional[dt.datetime] = None,
    date_to: Optional[dt.datetime] = None,
    search: Optional[str] = None,
    upload_id: Optional[str] = None,        # only the incidents found in one analysed video
    sort_by: Literal["created_at", "severity", "confidence", "status", "location"] = "created_at",
    sort_dir: Literal["asc", "desc"] = "desc",
    near_miss: Literal["exclude", "include", "only"] = "exclude",
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    db: Session = Depends(get_db),
):
    items, total = crud.list_incidents(
        db, severity=severity, status=status, date_from=_naive_utc(date_from),
        date_to=_naive_utc(date_to), search=search, page=page, page_size=page_size, upload_id=upload_id,
        sort_by=sort_by, sort_dir=sort_dir, near_miss=near_miss,
    )
    return IncidentListOut(
        items=[IncidentOut.from_orm_decoded(i) for i in items],
        total=total, page=page, page_size=page_size,
    )


@router.get("/map", response_model=IncidentMapOut)
def map_incidents(
    severity: Optional[str] = None,
    status: Optional[str] = None,
    date_from: Optional[dt.datetime] = None,
    date_to: Optional[dt.datetime] = None,
    location: Optional[str] = None,
    camera_id: Optional[str] = None,
    include_sample: bool = True,
    include_near_misses: bool = False,
    eps_meters: Optional[float] = Query(None, ge=10, le=10000),
    min_samples: Optional[int] = Query(None, ge=2, le=100),
    db: Session = Depends(get_db),
):
    """Return located incidents + server-computed hotspots AND unlocated incidents separately.
    Coordinates are never guessed; unlocated incidents are returned so the UI can list them."""
    located, unlocated, cluster_info = crud.list_map_incidents(
        db,
        severity=severity,
        status=status,
        date_from=_naive_utc(date_from),
        date_to=_naive_utc(date_to),
        location=location,
        camera_id=camera_id,
        include_sample=include_sample,
        include_near_misses=include_near_misses,
        eps_meters=eps_meters,
        min_samples=min_samples,
        with_meta=True,
    )
    return IncidentMapOut(
        located=[IncidentOut.from_orm_decoded(i) for i in located],
        unlocated=[IncidentOut.from_orm_decoded(i) for i in unlocated],
        total_count=len(located) + len(unlocated),
        located_count=len(located),
        unlocated_count=len(unlocated),
        hotspots=cluster_info["hotspots"],
        noise=cluster_info["noise"],
        noise_count=cluster_info["noise_count"],
        clustering_method=cluster_info["method"],
        fallback_reason=cluster_info["fallback_reason"],
        eps_meters=cluster_info["eps_meters"],
        min_samples=cluster_info["min_samples"],
    )


@router.get("/export/csv")
def export_csv(
    date_from: Optional[dt.datetime] = None,
    date_to: Optional[dt.datetime] = None,
    include_sample: bool = True,
    near_miss: Literal["exclude", "include", "only"] = "exclude",
    db: Session = Depends(get_db),
):
    incidents = crud.list_incidents_for_export(
        db,
        _naive_utc(date_from),
        _naive_utc(date_to),
        include_sample=include_sample,
        near_miss=near_miss,
    )
    csv_bytes = incidents_to_csv(incidents)
    return Response(
        content=csv_bytes,
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=roadguard_incidents.csv"},
    )


@router.get("/export/pdf")
def export_pdf(
    date_from: Optional[dt.datetime] = None,
    date_to: Optional[dt.datetime] = None,
    include_sample: bool = True,
    near_miss: Literal["exclude", "include", "only"] = "exclude",
    db: Session = Depends(get_db),
):
    incidents = crud.list_incidents_for_export(
        db,
        _naive_utc(date_from),
        _naive_utc(date_to),
        include_sample=include_sample,
        near_miss=near_miss,
    )
    confs = [float(i.confidence) for i in incidents if i.confidence is not None]
    summary = {
        "total_incidents": len(incidents),
        "average_confidence": round(sum(confs) / len(confs), 1) if confs else None,
    }
    pdf_bytes = incidents_to_pdf(incidents, summary)
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": "attachment; filename=roadguard_report.pdf"},
    )


# NOTE: the two routes above must be declared BEFORE "/{incident_id}" or
# FastAPI will try to match "export" as an incident_id path parameter.

@router.get("/{incident_id}", response_model=IncidentOut)
def get_incident(incident_id: str, db: Session = Depends(get_db)):
    incident = crud.get_incident(db, incident_id)
    if not incident:
        raise HTTPException(404, "Incident not found")
    return IncidentOut.from_orm_decoded(incident)


def _actor_name(request: Request, fallback: str = "operator") -> str:
    user = getattr(request.state, "user", None)
    return user.username if user else fallback


@router.patch("/{incident_id}/status", response_model=IncidentOut)
def update_status(
    incident_id: str,
    payload: IncidentStatusUpdate,
    request: Request,
    db: Session = Depends(get_db),
):
    existing = crud.get_incident(db, incident_id)
    if not existing:
        raise HTTPException(404, "Incident not found")
    if existing.is_near_miss and payload.status == "confirmed":
        raise HTTPException(409, "Near-miss events cannot be marked as confirmed accidents.")
    actor = _actor_name(request)
    # change_status also writes the audit trail (action_history)
    incident = history.change_status(db, incident_id, payload.status, actor=actor, note=payload.note)
    if payload.status == "confirmed" and not existing.is_near_miss:
        anpr.process_confirmed_incident(db, incident_id)
        db.refresh(incident)
    return IncidentOut.from_orm_decoded(incident)


@router.delete("/{incident_id}/plate", response_model=IncidentOut)
def purge_incident_plate_endpoint(incident_id: str, request: Request, db: Session = Depends(get_db)):
    updated = anpr.purge_incident_plate(db, incident_id, actor=_actor_name(request))
    if not updated:
        raise HTTPException(404, "Incident not found")
    return IncidentOut.from_orm_decoded(updated)


@router.post("/{incident_id}/expire", response_model=IncidentOut)
def expire_review(incident_id: str, db: Session = Depends(get_db)):
    """The false-alarm countdown ran out. Pending -> 'unverified'. NEVER auto-confirms."""
    incident = crud.get_incident(db, incident_id)
    if not incident:
        raise HTTPException(404, "Incident not found")
    if incident.status != "pending_review":
        # A human already decided (or it expired already): leave it alone.
        raise HTTPException(409, f"Incident is already '{incident.status}'; nothing to expire.")
    incident = history.change_status(db, incident_id, "unverified", actor="system",
                                     note="Review countdown expired without a decision.")
    return IncidentOut.from_orm_decoded(incident)


@router.get("/{incident_id}/history")
def incident_history(incident_id: str, db: Session = Depends(get_db)):
    if not crud.get_incident(db, incident_id):
        raise HTTPException(404, "Incident not found")
    return [
        {"id": a.id, "action": a.action, "from_status": a.from_status, "to_status": a.to_status,
         "actor": a.actor, "note": a.note, "created_at": utc_iso(a.created_at)}
        for a in history.list_actions(db, incident_id)
    ]


@router.get("/{incident_id}/snapshot")
def get_snapshot(incident_id: str, db: Session = Depends(get_db)):
    incident = crud.get_incident(db, incident_id)
    if not incident or not incident.snapshot_path:
        raise HTTPException(404, "Snapshot not found")
    path = Path(incident.snapshot_path)
    if not path.is_file():
        raise HTTPException(404, "Snapshot file is no longer on the server")
    return FileResponse(path, media_type="image/jpeg")


@router.get("/{incident_id}/clip")
def get_clip(incident_id: str, db: Session = Depends(get_db)):
    incident = crud.get_incident(db, incident_id)
    if not incident or not incident.clip_path:
        raise HTTPException(404, "Clip not found or not yet ready")
    path = Path(incident.clip_path)
    if not path.is_file():
        raise HTTPException(404, "Clip file is no longer on the server")
    return FileResponse(path, media_type="video/mp4")
