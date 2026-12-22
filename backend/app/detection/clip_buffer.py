"""
clip_buffer.py — keeps a rolling window of recent frames so that, when an
accident is detected, we can save a clip that includes footage from
*before* the trigger moment, not just after it (you can't rewind a live
feed, so you have to always be buffering).

Flow:
  - Every processed frame is pushed into a fixed-length deque (pre-buffer).
  - When the rule engine fires, we snapshot the current frame as a JPEG and
    start "post recording" for CLIP_POST_SECONDS more frames.
  - Once post-recording is complete, we write pre-buffer + post-buffer
    frames to a single .mp4 file: a clip spanning roughly
    CLIP_PRE_SECONDS + CLIP_POST_SECONDS (~10s total, as required).
"""

import time
from collections import deque
from pathlib import Path
from typing import Optional

import cv2
import numpy as np

from app.config import (
    CLIPS_DIR,
    SNAPSHOTS_DIR,
    CLIP_PRE_SECONDS,
    CLIP_POST_SECONDS,
    CLIP_FPS_FALLBACK,
)


class RollingClipBuffer:
    def __init__(self, fps: Optional[float] = None):
        self.fps = fps if fps and fps > 0 else CLIP_FPS_FALLBACK
        pre_len = max(1, int(self.fps * CLIP_PRE_SECONDS))
        self.pre_buffer = deque(maxlen=pre_len)
        self.post_frames_needed = max(1, int(self.fps * CLIP_POST_SECONDS))

        self._recording_post = False
        self._post_buffer = []
        self._pending_incident_id: Optional[str] = None
        self._on_clip_ready = None  # callback(incident_id, clip_path)

    def push_frame(self, frame: np.ndarray):
        """Call this once per processed frame, always — whether or not an
        accident is currently being recorded."""
        self.pre_buffer.append(frame.copy())

        if self._recording_post:
            self._post_buffer.append(frame.copy())
            if len(self._post_buffer) >= self.post_frames_needed:
                self._finalize_clip()

    def trigger(self, incident_id: str, current_frame: np.ndarray, on_clip_ready=None) -> str:
        """
        Called when the rule engine confirms an accident. Saves an immediate
        JPEG snapshot and starts collecting post-trigger frames for the clip.
        Returns the snapshot path right away (clip finishes a few seconds later).
        """
        snapshot_path = SNAPSHOTS_DIR / f"{incident_id}.jpg"
        cv2.imwrite(str(snapshot_path), current_frame)

        if not self._recording_post:
            self._recording_post = True
            self._post_buffer = []
            self._pending_incident_id = incident_id
            self._on_clip_ready = on_clip_ready

        return str(snapshot_path)

    def _finalize_clip(self):
        incident_id = self._pending_incident_id
        frames = list(self.pre_buffer) + self._post_buffer
        clip_path = CLIPS_DIR / f"{incident_id}.mp4"

        if frames:
            h, w = frames[0].shape[:2]
            fourcc = cv2.VideoWriter_fourcc(*"mp4v")
            writer = cv2.VideoWriter(str(clip_path), fourcc, self.fps, (w, h))
            for f in frames:
                writer.write(f)
            writer.release()

        if self._on_clip_ready:
            self._on_clip_ready(incident_id, str(clip_path))

        self._recording_post = False
        self._post_buffer = []
        self._pending_incident_id = None
        self._on_clip_ready = None

    def flush_if_pending(self):
        """Call at end-of-video so an incident near the last frame still gets
        a clip, even if we never collected a full post-buffer."""
        if self._recording_post and self._post_buffer:
            self._finalize_clip()
