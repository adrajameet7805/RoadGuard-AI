"""
uploads.py — safe handling of uploaded videos.

Three independent checks, each with a clear message for the user:
  1. extension must be in the allowed list (Settings),
  2. size must not exceed the limit (Settings) — enforced WHILE streaming to
     disk, so a lying Content-Length cannot bypass it,
  3. the first bytes must look like a real video container (a renamed .exe
     or .txt is rejected), and later OpenCV must actually decode a frame
     (see probe_video) — a truncated/corrupt file fails there with its own message.
"""

import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import List, Optional

import cv2
from fastapi import UploadFile

CHUNK = 1024 * 1024


class UploadError(Exception):
    """An error whose message is safe and useful to show to the end user."""

    def __init__(self, status_code: int, message: str):
        super().__init__(message)
        self.status_code = status_code
        self.message = message


def sniff_container(head: bytes) -> Optional[str]:
    """Identify the container from magic bytes (not from the filename)."""
    if len(head) >= 12 and head[4:8] == b"ftyp":
        return "mp4/mov"
    if head[:4] == b"RIFF" and head[8:12] == b"AVI ":
        return "avi"
    if head[:4] == b"\x1a\x45\xdf\xa3":
        return "mkv/webm"
    return None


async def save_upload_safely(
    file: UploadFile, dest_dir: Path, max_mb: int, allowed_extensions: List[str]
):
    """Stream the upload to disk with size + type checks. Returns (path, size_bytes)."""
    name = file.filename or ""
    ext = Path(name).suffix.lower()
    if ext not in allowed_extensions:
        raise UploadError(
            400,
            f"Unsupported file type '{ext or 'none'}'. Allowed formats: "
            f"{', '.join(allowed_extensions)}.",
        )

    max_bytes = max_mb * 1024 * 1024
    dest = dest_dir / f"{uuid.uuid4().hex[:10]}{ext}"
    size = 0
    first = True
    try:
        with dest.open("wb") as out:
            while True:
                chunk = await file.read(CHUNK)
                if not chunk:
                    break
                if first:
                    first = False
                    if sniff_container(chunk[:16]) is None:
                        raise UploadError(
                            400,
                            "This file does not look like a video (its contents do not match "
                            "MP4, MOV, AVI, MKV or WebM). Please choose a real video file.",
                        )
                size += len(chunk)
                if size > max_bytes:
                    raise UploadError(
                        413,
                        f"This file is too large. The maximum allowed size is {max_mb} MB "
                        f"(change it in Settings).",
                    )
                out.write(chunk)
        if size == 0:
            raise UploadError(400, "The uploaded file is empty.")
    except Exception:
        dest.unlink(missing_ok=True)   # never leave a rejected file behind
        raise
    return dest, size


@dataclass
class VideoInfo:
    fps: float
    fps_assumed: bool
    frame_count: int      # 0 if the container does not report it
    width: int
    height: int
    duration_s: Optional[float]


def probe_video(path: str) -> VideoInfo:
    """Open the file with OpenCV and prove at least one frame decodes."""
    cap = cv2.VideoCapture(str(path))
    try:
        if not cap.isOpened():
            raise UploadError(
                422, "The video could not be opened. It may be corrupted, incomplete or use "
                     "an unsupported codec. Try re-exporting it as H.264 MP4.")
        ok, frame = cap.read()
        if not ok or frame is None:
            raise UploadError(
                422, "The video opened but contains no readable frames. The file may be "
                     "truncated or corrupted.")
        fps = cap.get(cv2.CAP_PROP_FPS) or 0.0
        assumed = not (1.0 <= fps <= 240.0)
        fps = 25.0 if assumed else fps
        frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        frames = frames if frames > 0 else 0
        h, w = frame.shape[:2]
        return VideoInfo(fps, assumed, frames, w, h, (frames / fps) if frames else None)
    finally:
        cap.release()
