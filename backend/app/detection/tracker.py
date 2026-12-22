"""
tracker.py — a small, fully explainable multi-object tracker.

Why a custom tracker instead of a black-box library: the accident rule
engine needs per-object trajectory history (speed, direction, overlap with
other objects over time). Writing our own centroid+IoU tracker means every
line is something you can draw on a whiteboard in your viva. It is also
one less heavy dependency (no extra C-extension tracker library needed).

Algorithm (greedy nearest-neighbour association, a simplified SORT):
1. For each new detection, compute distance to every existing track's last
   known centroid, and IoU with its last known bbox.
2. Greedily match the closest pairs first, as long as distance is below
   MAX_TRACK_DISTANCE_PX (an object can't teleport across the frame).
3. Unmatched existing tracks are marked "missing" for this frame; after
   MAX_FRAMES_MISSING consecutive misses, the track is deleted.
4. Unmatched detections become brand-new tracks with a fresh ID.
"""

from collections import deque
from dataclasses import dataclass, field
from typing import Dict, List, Tuple

from app.config import (
    MAX_TRACK_DISTANCE_PX,
    MAX_FRAMES_MISSING,
    TRACK_HISTORY_LENGTH,
)
from app.detection.types import Detection


def iou(box_a: tuple, box_b: tuple) -> float:
    """Standard intersection-over-union between two (x1,y1,x2,y2) boxes."""
    ax1, ay1, ax2, ay2 = box_a
    bx1, by1, bx2, by2 = box_b

    inter_x1 = max(ax1, bx1)
    inter_y1 = max(ay1, by1)
    inter_x2 = min(ax2, bx2)
    inter_y2 = min(ay2, by2)

    inter_w = max(0.0, inter_x2 - inter_x1)
    inter_h = max(0.0, inter_y2 - inter_y1)
    inter_area = inter_w * inter_h

    area_a = max(0.0, ax2 - ax1) * max(0.0, ay2 - ay1)
    area_b = max(0.0, bx2 - bx1) * max(0.0, by2 - by1)
    union = area_a + area_b - inter_area

    return inter_area / union if union > 0 else 0.0


def euclidean(p1: tuple, p2: tuple) -> float:
    return ((p1[0] - p2[0]) ** 2 + (p1[1] - p2[1]) ** 2) ** 0.5


@dataclass
class TrackPoint:
    frame_index: int
    timestamp: float       # seconds into the video
    centroid: tuple
    bbox: tuple
    speed_px_per_frame: float = 0.0   # distance moved since previous point
    heading_degrees: float = 0.0      # direction of movement since previous point


@dataclass
class Track:
    track_id: int
    class_name: str
    history: deque = field(default_factory=lambda: deque(maxlen=TRACK_HISTORY_LENGTH))
    frames_missing: int = 0

    @property
    def last_point(self) -> TrackPoint:
        return self.history[-1]

    @property
    def is_active(self) -> bool:
        return self.frames_missing == 0


class CentroidIoUTracker:
    def __init__(self):
        self._next_id = 1
        self.tracks: Dict[int, Track] = {}

    def _new_track_id(self) -> int:
        tid = self._next_id
        self._next_id += 1
        return tid

    def update(
        self,
        detections: List[Detection],
        frame_index: int,
        timestamp: float,
    ) -> Dict[int, Track]:
        """
        Associate this frame's detections with existing tracks (or create
        new ones), update each track's motion history, and return the
        full set of currently-known tracks (including briefly-missing ones).
        """
        unmatched_detections = list(range(len(detections)))
        matched_track_ids = set()

        # Build list of (track_id, last_centroid, last_bbox) for active-ish tracks
        candidates = [
            (tid, t.last_point.centroid, t.last_point.bbox, t.class_name)
            for tid, t in self.tracks.items()
            if t.frames_missing <= MAX_FRAMES_MISSING
        ]

        # Greedy matching: build all (distance, track_id, det_idx) pairs,
        # sort by distance ascending, assign closest first.
        pairs: List[Tuple[float, int, int]] = []
        for tid, last_centroid, last_bbox, track_class in candidates:
            for det_idx in unmatched_detections:
                det = detections[det_idx]
                if det.class_name != track_class:
                    continue  # don't let a "car" track hop onto a "person" detection
                dist = euclidean(last_centroid, det.centroid)
                if dist <= MAX_TRACK_DISTANCE_PX:
                    pairs.append((dist, tid, det_idx))

        pairs.sort(key=lambda p: p[0])

        used_dets = set()
        for dist, tid, det_idx in pairs:
            if tid in matched_track_ids or det_idx in used_dets:
                continue
            self._apply_detection_to_track(tid, detections[det_idx], frame_index, timestamp)
            matched_track_ids.add(tid)
            used_dets.add(det_idx)

        # Any detection not matched becomes a new track
        for det_idx in unmatched_detections:
            if det_idx in used_dets:
                continue
            det = detections[det_idx]
            new_id = self._new_track_id()
            self.tracks[new_id] = Track(track_id=new_id, class_name=det.class_name)
            self._apply_detection_to_track(new_id, det, frame_index, timestamp)
            matched_track_ids.add(new_id)

        # Any existing track not matched this frame: increment its missing counter
        for tid, track in self.tracks.items():
            if tid not in matched_track_ids:
                track.frames_missing += 1

        # Drop tracks that have been missing too long
        self.tracks = {
            tid: t for tid, t in self.tracks.items()
            if t.frames_missing <= MAX_FRAMES_MISSING
        }

        return self.tracks

    def _apply_detection_to_track(self, tid, det: Detection, frame_index: int, timestamp: float):
        track = self.tracks[tid]
        track.frames_missing = 0

        speed = 0.0
        heading = 0.0
        if track.history:
            prev = track.last_point
            speed = euclidean(prev.centroid, det.centroid)
            dx = det.centroid[0] - prev.centroid[0]
            dy = det.centroid[1] - prev.centroid[1]
            if dx != 0 or dy != 0:
                import math
                heading = math.degrees(math.atan2(dy, dx))

        track.history.append(
            TrackPoint(
                frame_index=frame_index,
                timestamp=timestamp,
                centroid=det.centroid,
                bbox=det.bbox,
                speed_px_per_frame=speed,
                heading_degrees=heading,
            )
        )
