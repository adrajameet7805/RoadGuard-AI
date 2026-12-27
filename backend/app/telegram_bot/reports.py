"""User-submitted accident reports (`telegram_reports`) + DBSCAN danger-zone lookup."""

from __future__ import annotations

import datetime as dt
import hashlib
import os
import tempfile
import uuid
from pathlib import Path
from typing import Any, Optional, Tuple

import cv2
import numpy as np
from sqlalchemy import text
from sqlalchemy.orm import Session

from app import flags
from app.db import crud
from app.telegram_bot import repository
from app.telegram_bot.client import TelegramBotClient
from app.telegram_bot.security import MAX_TELEGRAM_FILE_BYTES, escape_html, hash_chat_id
from app.utils.geo import haversine_m
from app.utils.telegram import maps_link
from app.utils.uploads import UploadError, probe_video, sniff_container

MAX_REPORT_VIDEO_SECONDS = 120.0
REPORTS_PER_HOUR_LIMIT = 3


def _utcnow() -> dt.datetime:
    return dt.datetime.utcnow().replace(microsecond=0)


def check_report_rate_limit(db: Session, chat_id: str | int) -> Tuple[bool, int]:
    """Allow up to REPORTS_PER_HOUR_LIMIT submissions per hour per hashed chat ID."""
    c_hash = hash_chat_id(chat_id)
    cutoff = _utcnow() - dt.timedelta(hours=1)
    cnt = db.execute(
        text(
            "SELECT COUNT(*) FROM telegram_reports WHERE chat_id_hash = :h AND created_at >= :cutoff"
        ),
        {"h": c_hash, "cutoff": cutoff},
    ).scalar()
    used = int(cnt or 0)
    return used < REPORTS_PER_HOUR_LIMIT, used


def _validate_image_file(path: Path) -> Tuple[bool, Optional[str]]:
    head = path.read_bytes()[:16]
    is_jpeg = head.startswith(b"\xff\xd8\xff")
    is_png = head.startswith(b"\x89PNG\r\n\x1a\n")
    is_webp = len(head) >= 12 and head[:4] == b"RIFF" and head[8:12] == b"WEBP"
    if not (is_jpeg or is_png or is_webp):
        return False, "Unsupported image format. Send a valid JPEG, PNG, or WebP photo."
    arr = np.frombuffer(path.read_bytes(), dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None or img.size == 0:
        return False, "Image appears corrupt or unreadable."
    return True, None


def _validate_video_file(path: Path) -> Tuple[bool, Optional[str]]:
    head = path.read_bytes()[:16]
    if sniff_container(head) is None:
        return False, "Unsupported video format. Send MP4, MOV, AVI, MKV, or WebM."
    try:
        info = probe_video(str(path))
    except UploadError as exc:
        return False, exc.message
    if info.duration_s is not None and info.duration_s > MAX_REPORT_VIDEO_SECONDS:
        return False, f"Video exceeds maximum {int(MAX_REPORT_VIDEO_SECONDS)}s duration for reports."
    return True, None


def download_and_validate_report_media(
    db: Session,
    *,
    client: TelegramBotClient,
    token: str,
    chat_id: str | int,
    msg: dict[str, Any],
) -> Tuple[bool, dict[str, Any]]:
    """Download photo/video from Telegram, enforce size/type/duration/duplicate limits."""
    photos = msg.get("photo")
    video = msg.get("video")
    document = msg.get("document")

    media_type: Optional[str] = None
    file_id: Optional[str] = None
    file_size: Optional[int] = None
    ext = ".bin"

    if isinstance(photos, list) and photos:
        best = photos[-1]
        media_type = "photo"
        file_id = best.get("file_id")
        file_size = best.get("file_size")
        ext = ".jpg"
    elif isinstance(video, dict) and video.get("file_id"):
        media_type = "video"
        file_id = video.get("file_id")
        file_size = video.get("file_size")
        dur = video.get("duration")
        if isinstance(dur, (int, float)) and dur > MAX_REPORT_VIDEO_SECONDS:
            return False, {"error": f"Video exceeds {int(MAX_REPORT_VIDEO_SECONDS)}s duration limit."}
        ext = ".mp4"
    elif isinstance(document, dict) and document.get("file_id"):
        mime = str(document.get("mime_type") or "").lower()
        fname = str(document.get("file_name") or "")
        file_size = document.get("file_size")
        file_id = document.get("file_id")
        if mime.startswith("image/"):
            media_type = "photo"
            ext = Path(fname).suffix.lower() or ".jpg"
        elif mime.startswith("video/"):
            media_type = "video"
            ext = Path(fname).suffix.lower() or ".mp4"
        else:
            return False, {"error": "Unsupported file type. Please send a photo or a short video clip."}
    else:
        return False, {"error": "Please send a photo or video of the incident, or /cancel to stop."}

    if isinstance(file_size, int) and file_size > MAX_TELEGRAM_FILE_BYTES:
        return False, {"error": f"File exceeds {MAX_TELEGRAM_FILE_BYTES // (1024 * 1024)} MB Telegram bot limit."}

    if not file_id:
        return False, {"error": "Missing Telegram file_id."}

    repository.BOT_MEDIA_DIR.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix="tg_rep_", suffix=ext, dir=str(repository.BOT_MEDIA_DIR))
    os.close(fd)
    tmp_path = Path(tmp_name)

    try:
        ok, err, size_bytes = client.download_file(token, file_id, tmp_path, max_bytes=MAX_TELEGRAM_FILE_BYTES)
        if not ok or size_bytes <= 0:
            tmp_path.unlink(missing_ok=True)
            return False, {"error": err or "Could not download media."}

        valid, verr = _validate_image_file(tmp_path) if media_type == "photo" else _validate_video_file(tmp_path)
        if not valid:
            tmp_path.unlink(missing_ok=True)
            return False, {"error": verr or "Invalid media file."}

        sha = hashlib.sha256(tmp_path.read_bytes()).hexdigest()
        dup = db.execute(
            text("SELECT id FROM telegram_reports WHERE file_sha256 = :sha LIMIT 1"),
            {"sha": sha},
        ).first()
        if dup is not None:
            tmp_path.unlink(missing_ok=True)
            return False, {"error": "Duplicate media detected: this photo/video was already submitted."}

        return True, {
            "media_type": media_type,
            "media_path": str(tmp_path),
            "file_sha256": sha,
            "size_bytes": size_bytes,
        }
    except Exception:  # noqa: BLE001
        tmp_path.unlink(missing_ok=True)
        return False, {"error": "Media validation failed unexpectedly."}


def save_user_report(
    db: Session,
    *,
    chat_id: str | int,
    media_type: str,
    media_path: str,
    file_sha256: str,
    lat: Optional[float],
    lng: Optional[float],
    summary: str,
) -> str:
    """Persist unverified user report strictly in `telegram_reports`, never `incidents`."""
    rep_id = f"rep-{uuid.uuid4().hex[:10]}"
    now = _utcnow()
    db.execute(
        text(
            "INSERT INTO telegram_reports "
            "(id, chat_id, chat_id_hash, media_type, media_path, file_sha256, location_lat, location_lng, summary, status, created_at) "
            "VALUES (:id, :cid, :chash, :mtype, :mpath, :sha, :lat, :lng, :summary, 'Unverified, user-submitted', :now)"
        ),
        {
            "id": rep_id,
            "cid": str(chat_id),
            "chash": hash_chat_id(chat_id),
            "mtype": media_type,
            "mpath": media_path,
            "sha": file_sha256,
            "lat": lat,
            "lng": lng,
            "summary": summary[:500],
            "now": now,
        },
    )
    db.commit()
    return rep_id


def check_danger_zone(db: Session, lat: float, lng: float) -> str:
    """Read-only lookup of nearest DBSCAN cluster via crud.hotspot_clusters."""
    if not flags.is_enabled("dbscan_clustering"):
        return "<b>Danger Zone Check</b>\nNot available (DBSCAN clustering is currently disabled)."

    res = crud.hotspot_clusters(db, include_near_misses=False)
    method = res.get("method")
    clusters = res.get("hotspots") or []
    if method != "dbscan" or not clusters:
        reason = res.get("fallback_reason") or "no dense DBSCAN clusters recorded yet"
        return f"<b>Danger Zone Check</b>\nNot available ({escape_html(reason)})."

    nearest = None
    best_dist = float("inf")
    for cl in clusters:
        d = haversine_m(lat, lng, float(cl["lat"]), float(cl["lng"]))
        if d < best_dist:
            best_dist = d
            nearest = cl

    if nearest is None:
        return "<b>Danger Zone Check</b>\nNot available (no cluster coordinates available)."

    dist_str = f"{best_dist:.0f} m" if best_dist < 1000.0 else f"{best_dist / 1000.0:.2f} km"
    lbl = nearest.get("label") or f"{nearest['lat']:.5f}, {nearest['lng']:.5f}"
    link = maps_link(float(nearest["lat"]), float(nearest["lng"]))
    return "\n".join([
        "<b>Danger Zone Check</b>",
        f"Nearest cluster: {escape_html(lbl)} ({int(nearest.get('count', 0))} recorded incidents)",
        f"Distance: <b>{escape_html(dist_str)}</b>",
        f"Cluster map: {escape_html(link)}",
        "<i>Note: statistical grouping of recorded incidents, not a confirmed dangerous location.</i>",
    ])
