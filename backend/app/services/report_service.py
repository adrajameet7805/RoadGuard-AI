"""report_service.py — build real-DB report previews and generate PDF/CSV files."""

import csv
import datetime as dt
import io
import json
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import HTTPException
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
from sqlalchemy.orm import Session

from app.config import REPORTS_DIR
from app.db import crud, history
from app.db.models import Incident, Report
from app.models.schemas import IncidentOut, utc_iso
from app.services.evaluation_store import read_latest_evaluation
from app.utils.export import csv_safe_cell


def _naive_utc(value: Optional[dt.datetime]) -> Optional[dt.datetime]:
    if value is None or value.tzinfo is None:
        return value
    return value.astimezone(dt.timezone.utc).replace(tzinfo=None)


def _data_source_label(total: int, sample_count: int, include_sample: bool) -> str:
    if total == 0:
        return (
            "RoadGuard AI SQLite database (0 matching records; sample rows excluded)"
            if not include_sample
            else "RoadGuard AI SQLite database (0 matching records)"
        )
    if sample_count > 0:
        return (
            f"RoadGuard AI SQLite database (includes {sample_count} Sample data row(s) "
            f"from simulated demos out of {total} total)"
        )
    return f"RoadGuard AI SQLite database (real detections only; {total} row(s), 0 Sample data)"


def _summarize_rows(rows: List[Incident]) -> Dict[str, Any]:
    by_sev = {"Low": 0, "Medium": 0, "High": 0}
    by_status = {"pending_review": 0, "confirmed": 0, "false_alarm": 0, "unverified": 0}
    conf_sum = 0.0
    deltas: List[float] = []
    sources = set()

    for r in rows:
        by_sev[r.severity] = by_sev.get(r.severity, 0) + 1
        by_status[r.status] = by_status.get(r.status, 0) + 1
        conf_sum += float(r.confidence)
        if r.reviewed_at is not None and r.created_at is not None:
            deltas.append((r.reviewed_at - r.created_at).total_seconds())
        if r.video_source:
            sources.add(r.video_source)

    total = len(rows)
    return {
        "total_incidents": total,
        "by_severity": by_sev,
        "by_status": by_status,
        "average_confidence": round(conf_sum / total, 1) if total else None,
        "confidence_note": "Rule score from the multi-signal engine (0-100). It is not a probability.",
        "average_response_time_seconds": round(sum(deltas) / len(deltas), 1) if deltas else None,
        "active_sources": len(sources),
    }


def _distributions_for_rows(rows: List[Incident]) -> Dict[str, Any]:
    class_counts: Dict[str, int] = {}
    buckets = [
        {"range": "0-19", "count": 0},
        {"range": "20-39", "count": 0},
        {"range": "40-59", "count": 0},
        {"range": "60-79", "count": 0},
        {"range": "80-100", "count": 0},
    ]
    located_rows = []
    unlocated_count = 0

    for r in rows:
        if r.class_names:
            try:
                decoded = json.loads(r.class_names)
            except (ValueError, TypeError):
                decoded = []
            for cls in {str(c).strip() for c in decoded if str(c).strip()}:
                class_counts[cls] = class_counts.get(cls, 0) + 1
        if r.confidence is not None:
            score = max(0.0, min(100.0, float(r.confidence)))
            idx = 4 if score >= 80 else int(score // 20)
            buckets[idx]["count"] += 1
        if r.location_lat is not None and r.location_lng is not None:
            located_rows.append((r.location_lat, r.location_lng, r.location_label))
        else:
            unlocated_count += 1

    vehicle_classes = [
        {"name": name, "count": count}
        for name, count in sorted(class_counts.items(), key=lambda kv: (-kv[1], kv[0]))
    ]
    hotspots = crud._build_hotspots(located_rows, top_n=10)
    return {
        "vehicle_classes": vehicle_classes,
        "confidence_buckets": buckets,
        "hotspots": hotspots,
        "unlocated_count": unlocated_count,
    }


def _clean_filters(raw: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "date_from": raw.get("date_from"),
        "date_to": raw.get("date_to"),
        "severity": raw.get("severity") or None,
        "status": raw.get("status") or None,
        "location": (raw.get("location") or "").strip() or None,
        "include_sample": bool(raw.get("include_sample", True)),
        "incident_id": (raw.get("incident_id") or "").strip() or None,
    }


def build_report_preview(
    db: Session,
    report_type: str,
    raw_filters: Dict[str, Any],
) -> Dict[str, Any]:
    if report_type not in ("incident_summary", "single_incident", "analytics_summary"):
        raise HTTPException(422, f"Unsupported report_type '{report_type}'")

    filters = _clean_filters(raw_filters)
    generated_at = utc_iso(dt.datetime.utcnow())

    if report_type == "single_incident":
        inc_id = filters["incident_id"]
        if not inc_id:
            raise HTTPException(422, "Select an incident before previewing a single-incident report.")
        row = crud.get_incident(db, inc_id)
        if not row:
            raise HTTPException(404, f"Incident '{inc_id}' was not found.")
        inc_out = IncidentOut.from_orm_decoded(row).model_dump(mode="json")
        # Privacy: reports never expose unmasked license plates.
        if inc_out.get("plate_number"):
            inc_out["plate_number"] = inc_out.get("plate_masked") or "****"
        actions = [
            {
                "id": a.id,
                "action": a.action,
                "from_status": a.from_status,
                "to_status": a.to_status,
                "actor": a.actor,
                "note": a.note,
                "created_at": utc_iso(a.created_at),
            }
            for a in history.list_actions(db, inc_id)
        ]
        sample_count = 1 if row.is_sample else 0
        return {
            "report_type": report_type,
            "filters": {"incident_id": inc_id},
            "row_count": 1,
            "sample_count": sample_count,
            "includes_sample": bool(row.is_sample),
            "data_source": _data_source_label(1, sample_count, True),
            "generated_at": generated_at,
            "incident": inc_out,
            "history": actions,
        }

    df = raw_filters.get("date_from_dt")
    dt_to = raw_filters.get("date_to_dt")
    rows = (
        crud._filtered_incidents_query(
            db,
            severity=filters["severity"],
            status=filters["status"],
            date_from=_naive_utc(df),
            date_to=_naive_utc(dt_to),
            search=filters["location"],
            include_sample=filters["include_sample"],
        )
        .order_by(Incident.created_at.desc(), Incident.id)
        .all()
    )

    sample_count = sum(1 for r in rows if r.is_sample)
    includes_sample = sample_count > 0
    data_source = _data_source_label(len(rows), sample_count, filters["include_sample"])
    summary = _summarize_rows(rows)

    stored_filters = {k: v for k, v in filters.items() if k != "incident_id"}

    if report_type == "incident_summary":
        return {
            "report_type": report_type,
            "filters": stored_filters,
            "row_count": len(rows),
            "sample_count": sample_count,
            "includes_sample": includes_sample,
            "data_source": data_source,
            "generated_at": generated_at,
            "summary": summary,
            "items": [
                {
                    **IncidentOut.from_orm_decoded(r).model_dump(mode="json"),
                    "plate_number": IncidentOut.from_orm_decoded(r).plate_masked,
                }
                for r in rows
            ],
        }

    # analytics_summary
    dist = _distributions_for_rows(rows)
    return {
        "report_type": report_type,
        "filters": stored_filters,
        "row_count": len(rows),
        "sample_count": sample_count,
        "includes_sample": includes_sample,
        "data_source": data_source,
        "generated_at": generated_at,
        "summary": summary,
        "distributions": dist,
        "evaluation": read_latest_evaluation(),
    }


def _filters_summary_text(filters: Dict[str, Any]) -> str:
    parts = []
    for k, v in filters.items():
        if v is None or v == "":
            continue
        if k == "include_sample":
            parts.append(f"include_sample={'yes' if v else 'no'}")
        else:
            parts.append(f"{k}={v}")
    return ", ".join(parts) if parts else "none"


def render_csv_bytes(preview: Dict[str, Any]) -> bytes:
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["# RoadGuard AI Report", preview["report_type"]])
    w.writerow(["# Generated (UTC)", preview["generated_at"]])
    w.writerow(["# Data Source", preview["data_source"]])
    w.writerow(["# Sample Data Included", f"{'Yes' if preview['includes_sample'] else 'No'} ({preview['sample_count']} sample row(s))"])
    w.writerow(["# Filters", _filters_summary_text(preview["filters"])])
    w.writerow([])

    rt = preview["report_type"]
    if rt == "incident_summary":
        w.writerow([
            "id", "created_at_utc", "severity", "rule_score", "status", "is_sample",
            "short_label", "triggered_rules", "class_names",
            "location_label", "location_lat", "location_lng", "video_source", "plate_masked",
        ])
        for item in preview["items"]:
            w.writerow([
                csv_safe_cell(item["id"]),
                item["created_at"],
                csv_safe_cell(item["severity"]),
                f"{item['confidence']:.1f}",
                csv_safe_cell(item["status"]),
                "Sample data" if item["is_sample"] else "Real",
                csv_safe_cell(item.get("short_label") or ""),
                csv_safe_cell(", ".join(item.get("triggered_rules") or [])),
                csv_safe_cell(", ".join(item.get("class_names") or [])),
                csv_safe_cell(item.get("location_label") or ""),
                item["location_lat"] if item.get("location_lat") is not None else "",
                item["location_lng"] if item.get("location_lng") is not None else "",
                csv_safe_cell(item.get("video_source") or ""),
                csv_safe_cell(item.get("plate_masked") or "Not available"),
            ])
    elif rt == "single_incident":
        inc = preview["incident"]
        w.writerow(["field", "value"])
        w.writerow(["id", inc["id"]])
        w.writerow(["created_at_utc", inc["created_at"]])
        w.writerow(["severity", inc["severity"]])
        w.writerow(["rule_score (not a probability)", f"{inc['confidence']:.1f}"])
        w.writerow(["status", inc["status"]])
        w.writerow(["is_sample", "Sample data" if inc["is_sample"] else "Real"])
        w.writerow(["short_label", csv_safe_cell(inc.get("short_label") or "")])
        w.writerow(["plain_explanation", csv_safe_cell(inc.get("plain_explanation") or inc.get("explanation") or "")])
        w.writerow(["triggered_rules", csv_safe_cell(", ".join(inc.get("triggered_rules") or []))])
        w.writerow(["class_names", csv_safe_cell(", ".join(inc.get("class_names") or []))])
        w.writerow(["location_label", csv_safe_cell(inc.get("location_label") or "Not recorded")])
        w.writerow(["coordinates", csv_safe_cell(f"{inc['location_lat']}, {inc['location_lng']}" if inc.get("location_lat") is not None else "Not recorded")])
        w.writerow(["video_source", csv_safe_cell(inc.get("video_source") or "")])
        w.writerow(["plate_masked", csv_safe_cell(inc.get("plate_masked") or "Not available")])
        w.writerow([])
        w.writerow(["action_id", "created_at_utc", "action", "from_status", "to_status", "actor", "note"])
        for a in preview["history"]:
            w.writerow([a["id"], a["created_at"], csv_safe_cell(a["action"]), csv_safe_cell(a.get("from_status") or ""), csv_safe_cell(a.get("to_status") or ""), csv_safe_cell(a["actor"]), csv_safe_cell(a.get("note") or "")])
    else:
        s = preview["summary"]
        d = preview["distributions"]
        ev = preview["evaluation"]
        w.writerow(["section", "metric", "value"])
        w.writerow(["summary", "total_incidents", s["total_incidents"]])
        w.writerow(["summary", "average_rule_score", s["average_confidence"] if s["average_confidence"] is not None else "Not available"])
        w.writerow(["summary", "average_review_time_seconds", s["average_response_time_seconds"] if s["average_response_time_seconds"] is not None else "Not available"])
        w.writerow(["summary", "active_sources", s["active_sources"]])
        for k, v in s["by_severity"].items():
            w.writerow(["severity", k, v])
        for k, v in s["by_status"].items():
            w.writerow(["status", k, v])
        for b in d["confidence_buckets"]:
            w.writerow(["confidence_bucket", b["range"], b["count"]])
        for vc in d["vehicle_classes"]:
            w.writerow(["vehicle_class", vc["name"], vc["count"]])
        for hs in d["hotspots"]:
            w.writerow(["hotspot", hs.get("label") or f"{hs['lat']},{hs['lng']}", hs["count"]])
        w.writerow(["evaluation", "available", ev["available"]])
        if ev["available"]:
            w.writerow(["evaluation", "dataset_name", ev.get("dataset_name") or ""])
            w.writerow(["evaluation", "accuracy", ev.get("accuracy")])
            w.writerow(["evaluation", "precision", ev.get("precision")])
            w.writerow(["evaluation", "recall", ev.get("recall")])
            w.writerow(["evaluation", "f1_score", ev.get("f1_score")])
        else:
            w.writerow(["evaluation", "reason", ev.get("reason") or "Not available"])

    return buf.getvalue().encode("utf-8")


def _styled_table(data: List[List[Any]]) -> Table:
    table = Table(data, repeatRows=1)
    table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#0B2447")),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("FONTSIZE", (0, 0), (-1, -1), 8),
        ("GRID", (0, 0), (-1, -1), 0.4, colors.grey),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.whitesmoke, colors.white]),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
    ]))
    return table


def render_pdf_bytes(preview: Dict[str, Any]) -> bytes:
    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, topMargin=18 * mm, bottomMargin=18 * mm)
    styles = getSampleStyleSheet()
    el: List[Any] = []

    titles = {
        "incident_summary": "RoadGuard AI — Incident Summary Report",
        "single_incident": "RoadGuard AI — Single Incident Report",
        "analytics_summary": "RoadGuard AI — Analytics Summary Report",
    }
    el.append(Paragraph(titles[preview["report_type"]], styles["Title"]))
    el.append(Spacer(1, 4))
    el.append(Paragraph(f"<b>Generated (UTC):</b> {preview['generated_at']}", styles["Normal"]))
    el.append(Paragraph(f"<b>Data source:</b> {preview['data_source']}", styles["Normal"]))
    sample_line = (
        f"YES — includes {preview['sample_count']} Sample data row(s) from simulated demos."
        if preview["includes_sample"]
        else "No — real detections only (0 Sample data rows)."
    )
    el.append(Paragraph(f"<b>Sample data included:</b> {sample_line}", styles["Normal"]))
    el.append(Paragraph(f"<b>Filters:</b> {_filters_summary_text(preview['filters'])}", styles["Normal"]))
    el.append(Spacer(1, 10))

    rt = preview["report_type"]
    if rt == "incident_summary":
        s = preview["summary"]
        avg_txt = f"{s['average_confidence']}%" if s["average_confidence"] is not None else "Not available"
        el.append(Paragraph(
            f"Total: {s['total_incidents']} | High: {s['by_severity']['High']} | "
            f"Medium: {s['by_severity']['Medium']} | Low: {s['by_severity']['Low']} | "
            f"Avg rule score: {avg_txt} (not a probability)",
            styles["Normal"],
        ))
        el.append(Spacer(1, 8))
        rows = [["ID", "Time (UTC)", "Severity", "Score", "Status", "Source", "Location"]]
        for item in preview["items"]:
            rows.append([
                item["id"],
                item["created_at"][:19].replace("T", " "),
                item["severity"],
                f"{item['confidence']:.0f}%",
                item["status"],
                "Sample data" if item["is_sample"] else "Real",
                (item.get("location_label") or "Not recorded")[:24],
            ])
        if len(rows) == 1:
            el.append(Paragraph("No incidents matched the selected filters.", styles["Normal"]))
        else:
            el.append(_styled_table(rows))

    elif rt == "single_incident":
        inc = preview["incident"]
        coords = (
            f"{inc['location_lat']:.5f}, {inc['location_lng']:.5f}"
            if inc.get("location_lat") is not None and inc.get("location_lng") is not None
            else "Not recorded"
        )
        details = [
            ["Field", "Value"],
            ["Incident ID", inc["id"]],
            ["Detected (UTC)", inc["created_at"]],
            ["Severity", inc["severity"]],
            ["Rule score", f"{inc['confidence']:.1f}% (rule score, not a probability)"],
            ["Status", inc["status"]],
            ["Data origin", "Sample data (simulated demo)" if inc["is_sample"] else "Real detection"],
            ["Location", inc.get("location_label") or "Not recorded"],
            ["Coordinates", coords],
            ["Video source", inc.get("video_source") or "Not available"],
            ["Triggered rules", ", ".join(inc.get("triggered_rules") or []) or "None"],
            ["Vehicle classes", ", ".join(inc.get("class_names") or []) or "Not recorded"],
            ["Vehicle plate (masked)", inc.get("plate_masked") or "Not available"],
        ]
        el.append(_styled_table(details))
        el.append(Spacer(1, 8))
        el.append(Paragraph(
            f"<b>Explanation:</b> {inc.get('plain_explanation') or inc.get('explanation') or 'Not available'}",
            styles["Normal"],
        ))
        el.append(Spacer(1, 10))
        el.append(Paragraph("Action history", styles["Heading3"]))
        h_rows = [["Time (UTC)", "Action", "From", "To", "Actor", "Note"]]
        for a in preview["history"]:
            h_rows.append([
                (a["created_at"] or "")[:19].replace("T", " "),
                a["action"],
                a.get("from_status") or "-",
                a.get("to_status") or "-",
                a["actor"],
                (a.get("note") or "")[:30],
            ])
        if len(h_rows) == 1:
            el.append(Paragraph("No action history recorded.", styles["Normal"]))
        else:
            el.append(_styled_table(h_rows))

    else:
        s = preview["summary"]
        d = preview["distributions"]
        ev = preview["evaluation"]
        avg_txt = f"{s['average_confidence']}%" if s["average_confidence"] is not None else "Not available"
        resp_txt = f"{s['average_response_time_seconds']}s" if s["average_response_time_seconds"] is not None else "Not available"
        el.append(Paragraph(
            f"Total incidents: {s['total_incidents']} | Avg rule score: {avg_txt} | "
            f"Avg review time: {resp_txt} | Active sources: {s['active_sources']}",
            styles["Normal"],
        ))
        el.append(Spacer(1, 8))
        el.append(_styled_table([
            ["Status", "Count"],
            ["Pending review", s["by_status"]["pending_review"]],
            ["Confirmed", s["by_status"]["confirmed"]],
            ["False alarm", s["by_status"]["false_alarm"]],
            ["Unverified", s["by_status"]["unverified"]],
        ]))
        el.append(Spacer(1, 8))
        if d["hotspots"]:
            hs_rows = [["Hotspot", "Coordinates", "Count"]]
            for hs in d["hotspots"]:
                hs_rows.append([hs.get("label") or "Recorded coordinates", f"{hs['lat']}, {hs['lng']}", hs["count"]])
            el.append(_styled_table(hs_rows))
            el.append(Spacer(1, 8))
        if ev["available"]:
            el.append(Paragraph(
                f"Offline evaluation ({ev.get('dataset_name', 'labelled set')}): "
                f"Accuracy {ev.get('accuracy')}%, Precision {ev.get('precision')}%, "
                f"Recall {ev.get('recall')}%, F1 {ev.get('f1_score')}%.",
                styles["Normal"],
            ))
        else:
            el.append(Paragraph(
                f"<b>Offline evaluation accuracy:</b> Not available — {ev.get('reason', '')}",
                styles["Normal"],
            ))

    doc.build(el)
    return buf.getvalue()


def generate_and_save_report(
    db: Session,
    report_type: str,
    fmt: str,
    raw_filters: Dict[str, Any],
) -> Report:
    if fmt not in ("pdf", "csv"):
        raise HTTPException(422, f"Unsupported format '{fmt}'. Choose 'pdf' or 'csv'.")

    preview = build_report_preview(db, report_type, raw_filters)
    report_id = uuid.uuid4().hex[:12]
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)
    file_path = REPORTS_DIR / f"report_{report_id}.{fmt}"
    content = render_pdf_bytes(preview) if fmt == "pdf" else render_csv_bytes(preview)
    file_path.write_bytes(content)

    row = Report(
        id=report_id,
        report_type=report_type,
        format=fmt,
        filters_json=json.dumps(preview["filters"]),
        file_path=str(file_path),
        row_count=preview["row_count"],
        data_source=preview["data_source"],
        includes_sample=bool(preview["includes_sample"]),
        created_at=dt.datetime.utcnow(),
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def report_to_dict(row: Report) -> Dict[str, Any]:
    try:
        filters = json.loads(row.filters_json) if row.filters_json else {}
    except (ValueError, TypeError):
        filters = {}
    exists = bool(row.file_path and Path(row.file_path).exists())
    return {
        "id": row.id,
        "report_type": row.report_type,
        "format": row.format,
        "filters": filters,
        "row_count": row.row_count,
        "data_source": row.data_source,
        "includes_sample": bool(row.includes_sample),
        "created_at": utc_iso(row.created_at),
        "file_exists": exists,
        "download_url": f"/api/reports/{row.id}/download",
    }
