"""
video_processor.py — ties detector + tracker + rule engine + clip buffer
together into one frame-by-frame pipeline.

This module is deliberately DB-agnostic and transport-agnostic: it takes
two callbacks (on_incident, on_frame) so that:
  - the FastAPI upload endpoint can run it synchronously for a whole file
    and persist incidents to SQLite, and
  - the WebSocket router can run it and push every annotated frame + event
    to connected clients live,
without this file needing to import FastAPI, SQLAlchemy, or websockets at all.
"""

import time
import uuid
from dataclasses import dataclass
from typing import Callable, Optional

import cv2
import numpy as np

from app.config import FRAME_SKIP, CLIP_FPS_FALLBACK
from app.detection.detector import VehicleDetector
from app.detection.tracker import CentroidIoUTracker
from app.detection.accident_rules import AccidentRuleEngine, AccidentEvent
from app.detection.clip_buffer import RollingClipBuffer

# Colors are BGR (OpenCV convention)
BOX_COLOR_NORMAL = (80, 200, 120)     # calm green
BOX_COLOR_ALERT = (40, 40, 230)       # red
TEXT_COLOR = (255, 255, 255)

# How long (seconds) a given track / track-pair must stay quiet before the
# SAME kind of accident can fire again for it. Prevents one real crash from
# spamming 50 "incidents" across 50 consecutive frames.
INCIDENT_COOLDOWN_SECONDS = 8.0


@dataclass
class ProcessedIncident:
    incident_id: str
    event: AccidentEvent
    snapshot_path: str
    clip_path: Optional[str] = None  # filled in asynchronously by the clip buffer callback


def draw_annotations(frame: np.ndarray, tracks, flagged_track_ids: set) -> np.ndarray:
    """Draw bounding boxes + track IDs; flagged tracks are highlighted red."""
    annotated = frame.copy()
    for tid, track in tracks.items():
        if not track.history:
            continue
        x1, y1, x2, y2 = [int(v) for v in track.last_point.bbox]
        color = BOX_COLOR_ALERT if tid in flagged_track_ids else BOX_COLOR_NORMAL
        cv2.rectangle(annotated, (x1, y1), (x2, y2), color, 2)
        label = f"#{tid} {track.class_name}"
        cv2.putText(annotated, label, (x1, max(0, y1 - 8)),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.5, color, 2)
    return annotated


class VideoProcessor:
    def __init__(self, sensitivity: float = 1.0):
        self.detector = VehicleDetector()
        self.tracker = CentroidIoUTracker()
        self.rule_engine = AccidentRuleEngine(sensitivity=sensitivity)
        self._last_fired: dict = {}  # key (frozenset of track ids) -> last fire timestamp

    def _cooldown_ok(self, event: AccidentEvent) -> bool:
        key = frozenset(event.track_ids)
        last_time = self._last_fired.get(key)
        if last_time is not None and (event.timestamp - last_time) < INCIDENT_COOLDOWN_SECONDS:
            return False
        self._last_fired[key] = event.timestamp
        return True

    def process_video(
        self,
        video_path: str,
        location: Optional[dict] = None,
        on_incident: Optional[Callable[[ProcessedIncident], None]] = None,
        on_frame: Optional[Callable[[np.ndarray, int, int], None]] = None,
    ):
        """
        Run the full pipeline over a video file.

        on_incident(ProcessedIncident) — called once per confirmed accident
            (after cooldown de-dup), with snapshot already saved.
        on_frame(annotated_frame, frame_index, total_frames) — called once
            per processed frame, e.g. to stream it over a WebSocket.
        """
        cap = cv2.VideoCapture(video_path)
        if not cap.isOpened():
            raise RuntimeError(f"Could not open video: {video_path}")

        fps = cap.get(cv2.CAP_PROP_FPS) or CLIP_FPS_FALLBACK
        total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        clip_buffer = RollingClipBuffer(fps=fps)

        frame_index = 0
        start_time = time.time()

        def _clip_ready(incident_id, clip_path):
            # This fires a few seconds "later" (in buffer-frame terms), once
            # enough post-trigger frames are collected. The caller's
            # on_incident already ran with clip_path=None; the DB layer in
            # routers/upload.py or ws.py should update the row with this path.
            pass  # handled by returning a closure per-incident below, if needed

        while True:
            ret, frame = cap.read()
            if not ret:
                break

            if frame_index % FRAME_SKIP == 0:
                timestamp = frame_index / fps
                detections = self.detector.detect(frame)
                tracks = self.tracker.update(detections, frame_index, timestamp)
                events = self.rule_engine.evaluate_frame(tracks, frame_index, timestamp)

                flagged_ids = set()
                for event in events:
                    flagged_ids.update(event.track_ids)
                    if not self._cooldown_ok(event):
                        continue

                    incident_id = str(uuid.uuid4())[:12]

                    def make_callback(iid):
                        def _cb(_iid, clip_path):
                            if on_incident:
                                on_incident(ProcessedIncident(
                                    incident_id=iid,
                                    event=event,
                                    snapshot_path=str(clip_path).replace(".mp4", ".jpg"),
                                    clip_path=clip_path,
                                ))
                        return _cb

                    snapshot_path = clip_buffer.trigger(
                        incident_id, frame, on_clip_ready=make_callback(incident_id)
                    )

                    # Fire an immediate callback too (snapshot is ready now;
                    # clip_path will be None until the clip-ready callback above runs).
                    if on_incident:
                        on_incident(ProcessedIncident(
                            incident_id=incident_id,
                            event=event,
                            snapshot_path=snapshot_path,
                            clip_path=None,
                        ))

                annotated = draw_annotations(frame, tracks, flagged_ids)
                clip_buffer.push_frame(frame)

                if on_frame:
                    on_frame(annotated, frame_index, total_frames)

            frame_index += 1

        clip_buffer.flush_if_pending()
        cap.release()
