"""
export.py — CSV and PDF generation for the "export report" features on the
Incidents table and Analytics page. Uses only the csv stdlib module and the
free, open-source `reportlab` package — no paid reporting service.
"""

import csv
import io
import json

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.platypus import SimpleDocTemplate, Table, TableStyle, Paragraph, Spacer
from reportlab.lib.styles import getSampleStyleSheet

from app.detection.anpr import mask_plate


_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


def csv_safe_cell(value):
    """Neutralize CSV/spreadsheet formula injection on string values."""
    if value is None or isinstance(value, (int, float)):
        return value
    text = str(value)
    if text and text[0] in _FORMULA_PREFIXES:
        return f"'{text}"
    return text


def incidents_to_csv(incidents) -> bytes:
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow([
        "id", "created_at", "severity", "confidence", "status",
        "triggered_rules", "location_label", "location_lat", "location_lng",
        "video_source", "plate_masked",
    ])
    for inc in incidents:
        writer.writerow([
            csv_safe_cell(inc.id),
            inc.created_at,
            csv_safe_cell(inc.severity),
            f"{inc.confidence:.1f}",
            csv_safe_cell(inc.status),
            csv_safe_cell(", ".join(json.loads(inc.triggered_rules)) if inc.triggered_rules else ""),
            csv_safe_cell(inc.location_label or ""),
            inc.location_lat if inc.location_lat is not None else "",
            inc.location_lng if inc.location_lng is not None else "",
            csv_safe_cell(inc.video_source or ""),
            csv_safe_cell(mask_plate(getattr(inc, "plate_number", None)) or "Not available"),
        ])
    return buffer.getvalue().encode("utf-8")


def incidents_to_pdf(incidents, summary: dict = None) -> bytes:
    buffer = io.BytesIO()
    doc = SimpleDocTemplate(buffer, pagesize=A4, topMargin=20 * mm, bottomMargin=20 * mm)
    styles = getSampleStyleSheet()
    elements = []

    elements.append(Paragraph("RoadGuard AI — Incident Report", styles["Title"]))
    elements.append(Spacer(1, 6))

    if summary:
        avg_conf = summary.get("average_confidence")
        avg_text = f"{avg_conf}%" if avg_conf is not None else "Not available"
        elements.append(Paragraph(
            f"Total incidents: {summary.get('total_incidents', 0)} | "
            f"Average confidence: {avg_text}",
            styles["Normal"],
        ))
        elements.append(Spacer(1, 12))

    table_data = [["ID", "Date", "Severity", "Confidence", "Status", "Location", "Plate (masked)"]]
    for inc in incidents:
        table_data.append([
            inc.id,
            inc.created_at.strftime("%Y-%m-%d %H:%M"),
            inc.severity,
            f"{inc.confidence:.0f}%",
            inc.status,
            (inc.location_label or "—")[:24],
            mask_plate(getattr(inc, "plate_number", None)) or "Not available",
        ])

    table = Table(table_data, repeatRows=1)
    table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#0B2447")),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("FONTSIZE", (0, 0), (-1, -1), 8),
        ("GRID", (0, 0), (-1, -1), 0.4, colors.grey),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.whitesmoke, colors.white]),
    ]))
    elements.append(table)

    doc.build(elements)
    return buffer.getvalue()
