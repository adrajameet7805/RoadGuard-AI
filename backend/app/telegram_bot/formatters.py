"""HTML message formatters for RoadGuard AI Telegram bot responses."""

from __future__ import annotations

import datetime as dt
from typing import Any, Optional

from app import flags
from app.db.models import Incident
from app.telegram_bot.repository import decode_json_list
from app.telegram_bot.security import escape_html
from app.utils.telegram import maps_link


def format_status(
    *,
    last_analysis: Optional[dt.datetime],
    telegram_configured: bool,
    discord_configured: bool,
) -> str:
    last_str = last_analysis.strftime("%Y-%m-%d %H:%M:%S UTC") if last_analysis else "Not available"
    all_f = flags.all_flags()
    lines = [
        "<b>RoadGuard AI System Status</b>",
        "Backend: <b>Online</b>",
        f"Last analysis: <code>{escape_html(last_str)}</code>",
        f"Two-way bot flag: <b>{'ON' if flags.is_enabled('telegram_bot') else 'OFF'}</b>",
        f"Primary Telegram alert channel: <b>{'CONFIGURED' if telegram_configured else 'EMPTY'}</b>",
        f"Discord alert channel: <b>{'CONFIGURED' if discord_configured else 'EMPTY'}</b>",
        "",
        "<b>Feature Flags:</b>",
    ]
    for k, info in all_f.items():
        state = "ON" if info.get("enabled") else "OFF"
        lines.append(f"- <code>{escape_html(k)}</code>: {state}")
    return "\n".join(lines)


def format_incident_detail(
    inc: Incident,
    *,
    include_plate: bool = False,
    heading: str = "Incident Details",
) -> str:
    rules = ", ".join(decode_json_list(inc.triggered_rules)) or "Not available"
    when = inc.created_at.strftime("%Y-%m-%d %H:%M:%S UTC") if inc.created_at else "Not available"
    lines = [f"<b>{escape_html(heading)}</b>"]
    if inc.is_sample:
        lines.append("<i>SAMPLE DATA (simulated, not a real event)</i>")
    if inc.is_near_miss:
        lines.append("<i>Near-miss event (separate from confirmed accidents)</i>")
    lines.extend([
        f"ID: <code>{escape_html(inc.id)}</code>",
        f"Status: <b>{escape_html(inc.status)}</b>",
        f"Severity: <b>{escape_html(inc.severity)}</b> ({inc.confidence:.0f}% rule score)",
        f"Time: <code>{escape_html(when)}</code>",
        f"Rules fired: {escape_html(rules)}",
    ])

    if flags.is_enabled("probable_cause") and inc.probable_causes:
        causes = decode_json_list(inc.probable_causes)
        if causes:
            lines.append(
                f"Probable cause: {escape_html(', '.join(causes))} "
                "<i>(auto-generated, not an investigation finding)</i>"
            )

    if inc.location_lat is not None and inc.location_lng is not None:
        loc_lbl = inc.location_label or f"{inc.location_lat:.5f}, {inc.location_lng:.5f}"
        link = maps_link(inc.location_lat, inc.location_lng)
        lines.append(f"Location: {escape_html(loc_lbl)}")
        lines.append(f"Map: {escape_html(link)}")
    else:
        lines.append("Location: Not on the map")

    lines.append(f"Snapshot: {'Available' if inc.snapshot_path else 'Not available'}")

    if include_plate and flags.is_enabled("anpr_privacy") and inc.status == "confirmed" and inc.plate_number:
        lines.append(f"Plate (admin-enabled): <code>{escape_html(inc.plate_number)}</code>")

    if inc.plain_explanation or inc.explanation:
        lines.append(f"Summary: {escape_html((inc.plain_explanation or inc.explanation)[:350])}")

    return "\n".join(lines)


def format_map_reply(inc: Incident) -> str:
    if inc.location_lat is None or inc.location_lng is None:
        return f"Incident <code>{escape_html(inc.id)}</code>: Not on the map."
    lbl = inc.location_label or f"{inc.location_lat:.5f}, {inc.location_lng:.5f}"
    link = maps_link(inc.location_lat, inc.location_lng)
    return (
        f"<b>Incident Map</b> (<code>{escape_html(inc.id)}</code>)\n"
        f"Location: {escape_html(lbl)}\n"
        f"Coordinates: <code>{inc.location_lat:.6f}, {inc.location_lng:.6f}</code>\n"
        f"Link: {escape_html(link)}"
    )


def format_stats(stats: dict[str, int], *, title: str) -> str:
    return "\n".join([
        f"<b>{escape_html(title)}</b>",
        f"Confirmed accidents: <b>{stats.get('confirmed', 0)}</b>",
        f"Pending review: <b>{stats.get('pending_review', 0)}</b>",
        f"Unverified (expired): <b>{stats.get('unverified', 0)}</b>",
        f"False alarms: <b>{stats.get('false_alarm', 0)}</b>",
        "",
        f"Near-misses (separate from confirmed totals): <b>{stats.get('near_misses', 0)}</b>",
        f"User reports (Unverified, user-submitted): <b>{stats.get('user_reports_unverified', 0)}</b>",
    ])


def format_pending_list(items: list[Incident]) -> str:
    lines = ["<b>Pending Review Incidents</b>"]
    for inc in items:
        when = inc.created_at.strftime("%m-%d %H:%M UTC") if inc.created_at else "N/A"
        sample_tag = " [SAMPLE]" if inc.is_sample else ""
        lines.append(
            f"- <code>{escape_html(inc.id)}</code> | {escape_html(inc.severity)} "
            f"({inc.confidence:.0f}%) | {escape_html(inc.status)} | {escape_html(when)}{sample_tag}"
        )
    return "\n".join(lines)
