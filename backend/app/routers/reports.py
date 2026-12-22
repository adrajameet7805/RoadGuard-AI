"""reports.py — preview, generate (PDF/CSV), list history, and re-download reports."""

import datetime as dt
from pathlib import Path
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import FileResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.db.database import get_db
from app.db.models import Report
from app.services.report_service import build_report_preview, generate_and_save_report, report_to_dict

router = APIRouter(prefix="/api/reports", tags=["reports"])


class ReportRequestIn(BaseModel):
    report_type: Literal["incident_summary", "single_incident", "analytics_summary"] = "incident_summary"
    format: Literal["pdf", "csv"] = "pdf"
    date_from: Optional[dt.datetime] = None
    date_to: Optional[dt.datetime] = None
    severity: Optional[Literal["Low", "Medium", "High"]] = None
    status: Optional[Literal["pending_review", "confirmed", "false_alarm", "unverified"]] = None
    location: Optional[str] = None
    include_sample: bool = True
    incident_id: Optional[str] = None

    def to_raw_filters(self) -> dict:
        return {
            "date_from": self.date_from.isoformat() if self.date_from else None,
            "date_to": self.date_to.isoformat() if self.date_to else None,
            "date_from_dt": self.date_from,
            "date_to_dt": self.date_to,
            "severity": self.severity,
            "status": self.status,
            "location": self.location,
            "include_sample": self.include_sample,
            "incident_id": self.incident_id,
        }


@router.post("/preview")
def preview_report(payload: ReportRequestIn, db: Session = Depends(get_db)):
    return build_report_preview(db, payload.report_type, payload.to_raw_filters())


@router.post("/generate", status_code=201)
def generate_report(payload: ReportRequestIn, db: Session = Depends(get_db)):
    row = generate_and_save_report(db, payload.report_type, payload.format, payload.to_raw_filters())
    return report_to_dict(row)


@router.get("")
def list_reports(limit: int = Query(50, ge=1, le=200), db: Session = Depends(get_db)):
    rows = db.query(Report).order_by(Report.created_at.desc(), Report.id).limit(limit).all()
    return {"items": [report_to_dict(r) for r in rows]}


@router.get("/{report_id}/download")
def download_report(report_id: str, db: Session = Depends(get_db)):
    row = db.get(Report, report_id)
    if not row or not row.file_path:
        raise HTTPException(404, "Report not found")
    path = Path(row.file_path)
    if not path.exists():
        raise HTTPException(404, "Report file is no longer on the server")
    media_type = "application/pdf" if row.format == "pdf" else "text/csv"
    filename = f"roadguard_{row.report_type}_{row.id}.{row.format}"
    return FileResponse(path, media_type=media_type, filename=filename)
