"""
track_store.py — the per-frame box timeline of one analysed video.

While a video is analysed, every analysed frame is appended as ONE JSON line:
    {"t": 12.4, "f": 372, "w": 640, "h": 360, "k": [[id, class, conf|null, x1, y1, x2, y2, flagged], ...]}
The player later asks for a time window ("boxes between 30 s and 60 s") and draws them
over the <video> element, synced to its clock. Why a file and not SQL rows? A 10-minute
video is ~9,000 frames x ~15 boxes: a flat append-only file is simpler, smaller and faster
to write than 135,000 rows, and a window is found by binary search on byte offsets.

`conf` is null for the simulated demo: its "detector" has no model confidence and we
never invent one.
"""

import json
from pathlib import Path
from typing import Any, Dict, List, Optional

from app.config import TRACKS_DIR

MAX_FRAMES_PER_RESPONSE = 3000
_FLUSH_EVERY = 25


def track_path(upload_id: str) -> Path:
    return TRACKS_DIR / f"{upload_id}.jsonl"


def inspect_path(upload_id: str) -> Path:
    return TRACKS_DIR / f"{upload_id}.inspect.jsonl"


class InspectWriter:
    """Append-only diagnostic trace written only when inspect_mode flag is ON."""

    def __init__(self, upload_id: str, directory: Optional[Path] = None):
        self.path = (directory or TRACKS_DIR) / f"{upload_id}.inspect.jsonl"
        self._fh = self.path.open("w", encoding="utf-8")
        self._since_flush = 0

    def write(self, result) -> None:
        if not result.inspection:
            return
        record = {"t": round(result.timestamp, 3), "f": result.frame_index, **result.inspection}
        self._fh.write(json.dumps(record, separators=(",", ":")) + "\n")
        self._since_flush += 1
        if self._since_flush >= _FLUSH_EVERY:
            self._fh.flush()
            self._since_flush = 0

    def close(self) -> None:
        self._fh.close()


class TrackWriter:
    def __init__(self, upload_id: str, directory: Optional[Path] = None):
        self.path = (directory or TRACKS_DIR) / f"{upload_id}.jsonl"
        self._fh = self.path.open("w", encoding="utf-8")       # a retry overwrites the old file
        self._since_flush = 0

    def write(self, result) -> None:
        """result: analyzer.FrameResult of an ANALYSED frame."""
        record = {
            "t": round(result.timestamp, 3), "f": result.frame_index, "w": result.width, "h": result.height,
            "k": [[t.id, t.cls, None if t.confidence is None else round(float(t.confidence), 3),
                   *[round(v, 1) for v in t.box], 1 if t.flagged else 0] for t in result.tracks],
        }
        self._fh.write(json.dumps(record, separators=(",", ":")) + "\n")
        self._since_flush += 1
        if self._since_flush >= _FLUSH_EVERY:        # keep the file readable while the job runs
            self._fh.flush()
            self._since_flush = 0

    def close(self) -> None:
        self._fh.close()


def _parse(line: bytes) -> Optional[Dict[str, Any]]:
    try:
        return json.loads(line)
    except ValueError:
        return None        # a half-written last line while the job is still running


def _seek_to(fh, start: float) -> None:
    """Position `fh` at (or just before) the first line with t >= start, by bisecting byte offsets."""
    fh.seek(0, 2)
    lo, hi = 0, fh.tell()
    while hi - lo > 8192:
        mid = (lo + hi) // 2
        fh.seek(mid)
        fh.readline()                      # discard the partial line we landed in
        rec = _parse(fh.readline())
        if rec is None or rec["t"] >= start:
            hi = mid
        else:
            lo = mid
    fh.seek(lo)


def read_window(path: Path, start: float, end: float, limit: int = MAX_FRAMES_PER_RESPONSE) -> Dict[str, Any]:
    """Frames with start <= t < end. `next_start` is set when `limit` cut the window short."""
    frames: List[dict] = []
    next_start: Optional[float] = None
    if not path.exists():
        return {"frames": frames, "next_start": None}
    with path.open("rb") as fh:
        _seek_to(fh, start)
        for line in fh:
            rec = _parse(line)
            if rec is None or rec["t"] < start:
                continue
            if rec["t"] >= end:
                break
            if len(frames) >= limit:
                next_start = rec["t"]
                break
            frames.append(rec)
    return {"frames": frames, "next_start": next_start}
