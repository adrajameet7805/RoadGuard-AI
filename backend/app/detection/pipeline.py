"""
pipeline.py — runs a video FILE through a StreamAnalyzer and reports REAL
progress (frames read / analysed, detections, FPS, percent).

Nothing here is simulated: every number sent to the UI is a counter that was
incremented by actual work, or a rate measured from the clock.
"""

import time
from collections import deque
from dataclasses import dataclass, field
from typing import Callable, List, Optional

import cv2

from app.detection.analyzer import FrameResult, StreamAnalyzer
from app.utils.uploads import VideoInfo

PROGRESS_INTERVAL = 0.25    # seconds between progress messages
PREVIEW_INTERVAL = 0.15     # seconds between live preview frames
FPS_WINDOW = 2.0            # seconds used for the "current FPS" reading


class VideoError(Exception):
    """The video cannot be processed; the message is shown to the user."""


class JobCancelled(Exception):
    pass


class RateMeter:
    """Frames per second over the last FPS_WINDOW seconds (wall clock)."""

    def __init__(self):
        self._ticks = deque()

    def tick(self) -> None:
        now = time.monotonic()
        self._ticks.append(now)
        while self._ticks and now - self._ticks[0] > FPS_WINDOW:
            self._ticks.popleft()

    @property
    def fps(self) -> Optional[float]:
        if len(self._ticks) < 2 or self._ticks[-1] == self._ticks[0]:
            return None
        return (len(self._ticks) - 1) / (self._ticks[-1] - self._ticks[0])


@dataclass
class Counters:
    frames_total: int = 0           # 0 = the container does not say
    frames_read: int = 0
    frames_analysed: int = 0
    detections: int = 0
    incidents: int = 0
    fps_now: Optional[float] = None
    fps_avg: Optional[float] = None
    elapsed: float = 0.0
    warnings: List[str] = field(default_factory=list)

    @property
    def percent(self) -> Optional[float]:
        if not self.frames_total:
            return None                         # unknown -> UI shows "Not available"
        return round(min(99.9, 100.0 * self.frames_read / self.frames_total), 1)


@dataclass
class Hooks:
    on_progress: Callable[[Counters], None]
    on_result: Callable[[FrameResult], None]    # every analysed frame (detections + preview)
    should_cancel: Callable[[], bool] = lambda: False


def run_video(path: str, analyzer: StreamAnalyzer, info: VideoInfo, hooks: Hooks) -> Counters:
    cap = cv2.VideoCapture(str(path))
    if not cap.isOpened():
        raise VideoError("The video could not be opened.")
    c = Counters(frames_total=info.frame_count)
    meter = RateMeter()
    start = last_progress = last_preview = time.monotonic()
    index = 0
    try:
        while True:
            if hooks.should_cancel():
                raise JobCancelled()
            ok, frame = cap.read()
            if not ok:
                break
            c.frames_read += 1
            now = time.monotonic()
            want_preview = now - last_preview >= PREVIEW_INTERVAL
            result = analyzer.feed(frame, index, index / info.fps, preview=want_preview)
            if result.analysed:
                c.frames_analysed += 1
                c.detections += result.detections
                meter.tick()
                if want_preview:
                    last_preview = now
                hooks.on_result(result)
            index += 1

            now = time.monotonic()
            if now - last_progress >= PROGRESS_INTERVAL:
                last_progress = now
                c.incidents, c.fps_now, c.elapsed = analyzer.alert_count, meter.fps, now - start
                c.fps_avg = c.frames_analysed / c.elapsed if c.elapsed > 0 else None
                hooks.on_progress(c)
    finally:
        cap.release()

    c.incidents, c.fps_now, c.elapsed = analyzer.alert_count, meter.fps, time.monotonic() - start
    c.fps_avg = c.frames_analysed / c.elapsed if c.elapsed > 0 else None
    if c.frames_read == 0:
        raise VideoError("The video contains no readable frames.")
    if c.frames_total and c.frames_read < 0.9 * c.frames_total:
        c.warnings.append(
            f"The video ended early: {c.frames_read} of {c.frames_total} frames could be read. "
            "The file may be truncated or partly corrupted; results cover only the readable part.")
    return c
