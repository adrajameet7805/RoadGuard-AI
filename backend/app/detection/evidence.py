"""
evidence.py — saves a snapshot and a ~10 second clip for every incident.

Why not reuse clip_buffer.py? It buffers only the frames that were
*analysed* (every 2nd one) but writes them at the video's full FPS, so with
frame-skipping the clip would play at double speed; it can also track just one
incident at a time. This recorder instead:
  - buffers EVERY frame (as small JPEGs, ~6 MB for 5 s) with its timestamp,
  - keeps CLIP_PRE_SECONDS before and CLIP_POST_SECONDS after the alert,
  - derives the clip's FPS from the real timestamps (correct speed always),
  - supports several overlapping incidents,
  - writes clips on a background thread so analysis never stalls,
  - re-encodes to H.264 (free bundled ffmpeg) because browsers cannot play
    OpenCV's default mp4v codec.
"""

import shutil
import subprocess
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from pathlib import Path
from typing import Callable, Optional

import cv2
import numpy as np

from app.config import CLIPS_DIR, SNAPSHOTS_DIR, CLIP_PRE_SECONDS, CLIP_POST_SECONDS

JPEG_QUALITY = 80


@lru_cache(maxsize=1)
def ffmpeg_path() -> Optional[str]:
    """Bundled ffmpeg (imageio-ffmpeg) or one on PATH; None if neither exists."""
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:  # noqa: BLE001
        return shutil.which("ffmpeg")


def transcode_h264(src: Path, dst: Path) -> bool:
    exe = ffmpeg_path()
    if not exe:
        return False
    try:
        result = subprocess.run(
            [exe, "-y", "-loglevel", "error", "-i", str(src),
             "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2",
             "-c:v", "libx264", "-preset", "veryfast", "-crf", "26",
             "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(dst)],
            capture_output=True, timeout=120,
        )
        return result.returncode == 0 and dst.exists() and dst.stat().st_size > 0
    except Exception:  # noqa: BLE001
        return False


class EvidenceRecorder:
    def __init__(
        self,
        snapshots_dir: Path = SNAPSHOTS_DIR,
        clips_dir: Path = CLIPS_DIR,
        pre_seconds: float = CLIP_PRE_SECONDS,
        post_seconds: float = CLIP_POST_SECONDS,
    ):
        self.snapshots_dir, self.clips_dir = Path(snapshots_dir), Path(clips_dir)
        self.pre_seconds, self.post_seconds = pre_seconds, post_seconds
        self._pre: deque = deque()          # (timestamp, jpeg bytes), newest last
        self._pending: list = []            # incidents still collecting post-roll frames
        self._pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="clip-writer")
        self._futures: list = []

    # ---- called for EVERY frame, before any frame skipping ----------------
    def push(self, frame_bgr: np.ndarray, timestamp: float) -> None:
        ok, buf = cv2.imencode(".jpg", frame_bgr, [int(cv2.IMWRITE_JPEG_QUALITY), JPEG_QUALITY])
        if not ok:
            return
        item = (timestamp, buf.tobytes())
        self._pre.append(item)
        while self._pre and timestamp - self._pre[0][0] > self.pre_seconds:
            self._pre.popleft()
        for pending in list(self._pending):
            pending["frames"].append(item)
            if timestamp >= pending["end_ts"]:
                self._finalize(pending)

    def save_snapshot(self, incident_id: str, annotated_frame: np.ndarray) -> str:
        path = self.snapshots_dir / f"{incident_id}.jpg"
        cv2.imwrite(str(path), annotated_frame, [int(cv2.IMWRITE_JPEG_QUALITY), 90])
        return str(path)

    def trigger(self, incident_id: str, timestamp: float,
                on_clip_ready: Optional[Callable[[str, Optional[str]], None]] = None) -> None:
        """Start the clip: keep the pre-roll we already have, collect the post-roll."""
        self._pending.append({
            "id": incident_id,
            "frames": list(self._pre),              # bytes are immutable -> cheap copy
            "end_ts": timestamp + self.post_seconds,
            "callback": on_clip_ready,
        })

    def flush(self) -> None:
        """End of stream: write clips that have a partial post-roll, wait for all writers."""
        for pending in list(self._pending):
            self._finalize(pending)
        for fut in self._futures:
            fut.result()
        self._futures.clear()
        self._pool.shutdown(wait=True)

    # ------------------------------------------------------------------
    def _finalize(self, pending: dict) -> None:
        self._pending.remove(pending)
        self._futures.append(self._pool.submit(self._write_and_notify, pending))

    def _write_and_notify(self, pending: dict) -> None:
        path = None
        try:
            path = self._write_clip(pending["id"], pending["frames"])
        except Exception:  # noqa: BLE001 — a failed clip must never crash analysis
            path = None
        if pending["callback"]:
            pending["callback"](pending["id"], path)

    def _write_clip(self, incident_id: str, frames: list) -> Optional[str]:
        if not frames:
            return None
        t0, t1 = frames[0][0], frames[-1][0]
        # FPS from real timestamps, so the clip plays at true speed.
        fps = (len(frames) - 1) / (t1 - t0) if len(frames) > 1 and t1 > t0 else 10.0
        fps = max(1.0, min(60.0, fps))
        first = cv2.imdecode(np.frombuffer(frames[0][1], np.uint8), cv2.IMREAD_COLOR)
        h, w = first.shape[:2]
        tmp = self.clips_dir / f"{incident_id}.tmp.mp4"
        final = self.clips_dir / f"{incident_id}.mp4"
        writer = cv2.VideoWriter(str(tmp), cv2.VideoWriter_fourcc(*"mp4v"), fps, (w, h))
        if not writer.isOpened():
            return None
        for _ts, jpg in frames:
            img = cv2.imdecode(np.frombuffer(jpg, np.uint8), cv2.IMREAD_COLOR)
            if img is not None:
                writer.write(img if img.shape[:2] == (h, w) else cv2.resize(img, (w, h)))
        writer.release()
        if transcode_h264(tmp, final):
            tmp.unlink(missing_ok=True)
        else:
            tmp.replace(final)   # no ffmpeg: keep the OpenCV file (may not play in some browsers)
        return str(final)
