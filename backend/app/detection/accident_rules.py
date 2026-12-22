"""
accident_rules.py — explainable, rule-based accident inference.

Deliberately NOT a trained classifier: every trigger can be named, every
threshold can be pointed to in config.py, and every decision can be
explained frame-by-frame in a viva. This is the honest trade-off for a
no-labelled-accident-data, no-GPU, final-year project: we trade some
accuracy for 100% explainability and 0 training cost.

Four independent signals, each contributing points to a 0-100 confidence
score if triggered:

1. collision_overlap        — two DIFFERENT tracks' boxes suddenly overlap
                               a lot, having not overlapped (or overlapped
                               far less) recently. A rough proxy for impact.
2. sudden_speed_drop         — a single track's speed crashes well below its
                               own recent average, while it had real speed
                               to begin with (not just noise at a standstill).
3. abrupt_direction_change   — a single track's heading changes sharply in
                               one step — consistent with a spin/swerve.
4. stopped_after_high_speed  — a track was moving fast and is now
                               essentially stationary.

The engine is intentionally per-pair / per-track and frame-local: it has no
memory of "this is already a known accident" — that de-duplication and the
human-in-the-loop confirm/cancel step live one layer up, in video_processor.py
and the API, which is exactly where a false positive should be caught.
"""

from dataclasses import dataclass, field
from itertools import combinations
from typing import Dict, List, Optional

from app.config import (
    IOU_COLLISION_THRESHOLD,
    SPEED_DROP_RATIO,
    MIN_SPEED_FOR_DROP_PX,
    DIRECTION_CHANGE_DEGREES,
    STOP_AFTER_HIGH_SPEED_PX,
    HIGH_SPEED_PX,
    RULE_WEIGHTS,
    SEVERITY_THRESHOLDS,
    DEFAULT_SENSITIVITY,
)
from app.detection.tracker import Track, iou


@dataclass
class AccidentEvent:
    frame_index: int
    timestamp: float
    track_ids: List[int]              # 1 track for single-vehicle events, 2 for collisions
    triggered_rules: List[str]
    confidence: float                 # 0-100
    severity: str                     # "Low" / "Medium" / "High"
    bboxes: List[tuple] = field(default_factory=list)
    explanation: str = ""


def _severity_for_score(score: float) -> str:
    severity = "Low"
    for level, cutoff in sorted(SEVERITY_THRESHOLDS.items(), key=lambda kv: kv[1]):
        if score >= cutoff:
            severity = level
    return severity


def _recent_average_speed(track: Track, lookback: int = 6) -> float:
    pts = list(track.history)[-(lookback + 1):-1]  # exclude the very latest point
    if not pts:
        return 0.0
    return sum(p.speed_px_per_frame for p in pts) / len(pts)


class AccidentRuleEngine:
    def __init__(self, sensitivity: float = DEFAULT_SENSITIVITY):
        # sensitivity scales down the thresholds that gate a trigger — a
        # LOWER threshold means rules fire MORE easily, i.e. higher sensitivity.
        self.sensitivity = sensitivity
        # remembers the last-seen IoU between every pair of track IDs, so we
        # can tell a NEW overlap (likely impact) from two cars that have been
        # legitimately touching bounding boxes for 50 frames (e.g. queued traffic).
        self._last_pair_iou: Dict[frozenset, float] = {}

    def _threshold(self, base: float, higher_is_stricter: bool = True) -> float:
        """Scale a threshold by sensitivity. Sensitivity > 1 => easier to trigger."""
        if higher_is_stricter:
            return base / self.sensitivity
        return base * self.sensitivity

    def evaluate_frame(
        self,
        tracks: Dict[int, Track],
        frame_index: int,
        timestamp: float,
    ) -> List[AccidentEvent]:
        """Run all four rules over the current set of tracks for this frame."""
        events: List[AccidentEvent] = []
        active_tracks = {tid: t for tid, t in tracks.items() if t.is_active and t.history}

        events.extend(self._check_collisions(active_tracks, frame_index, timestamp))

        for tid, track in active_tracks.items():
            events.extend(self._check_single_track_rules(tid, track, frame_index, timestamp))

        return events

    # -- Rule 1: collision overlap between two different tracks -----------
    def _check_collisions(self, tracks: Dict[int, Track], frame_index, timestamp) -> List[AccidentEvent]:
        events = []
        iou_threshold = self._threshold(IOU_COLLISION_THRESHOLD)

        for (tid_a, track_a), (tid_b, track_b) in combinations(tracks.items(), 2):
            pair_key = frozenset((tid_a, tid_b))
            box_a = track_a.last_point.bbox
            box_b = track_b.last_point.bbox
            current_iou = iou(box_a, box_b)
            previous_iou = self._last_pair_iou.get(pair_key, 0.0)
            self._last_pair_iou[pair_key] = current_iou

            # Trigger only on a NEW spike, not sustained overlap (e.g. queued cars)
            is_new_spike = current_iou >= iou_threshold and previous_iou < iou_threshold * 0.6
            if is_new_spike:
                score = min(100.0, RULE_WEIGHTS["collision_overlap"] * (current_iou / iou_threshold))
                events.append(
                    AccidentEvent(
                        frame_index=frame_index,
                        timestamp=timestamp,
                        track_ids=[tid_a, tid_b],
                        triggered_rules=["collision_overlap"],
                        confidence=score,
                        severity=_severity_for_score(score),
                        bboxes=[box_a, box_b],
                        explanation=(
                            f"Bounding boxes of track {tid_a} ({track_a.class_name}) and "
                            f"track {tid_b} ({track_b.class_name}) overlap with IoU={current_iou:.2f}, "
                            f"up from {previous_iou:.2f} last frame."
                        ),
                    )
                )

        return events

    # -- Rules 2-4: single-track motion anomalies ---------------------------
    def _check_single_track_rules(self, tid: int, track: Track, frame_index, timestamp) -> List[AccidentEvent]:
        events = []
        current = track.last_point
        avg_speed = _recent_average_speed(track)

        triggered = []
        score = 0.0
        explanations = []

        # Rule 2: sudden speed drop
        speed_drop_ratio = self._threshold(SPEED_DROP_RATIO, higher_is_stricter=False)
        if (
            avg_speed >= MIN_SPEED_FOR_DROP_PX
            and current.speed_px_per_frame <= avg_speed * speed_drop_ratio
        ):
            triggered.append("sudden_speed_drop")
            score += RULE_WEIGHTS["sudden_speed_drop"]
            explanations.append(
                f"speed dropped from avg {avg_speed:.1f}px/frame to {current.speed_px_per_frame:.1f}px/frame"
            )

        # Rule 3: abrupt direction change
        if len(track.history) >= 2:
            prev = list(track.history)[-2]
            heading_delta = abs(current.heading_degrees - prev.heading_degrees)
            heading_delta = min(heading_delta, 360 - heading_delta)  # wrap-around
            direction_threshold = self._threshold(DIRECTION_CHANGE_DEGREES)
            if current.speed_px_per_frame >= MIN_SPEED_FOR_DROP_PX and heading_delta >= direction_threshold:
                triggered.append("abrupt_direction_change")
                score += RULE_WEIGHTS["abrupt_direction_change"]
                explanations.append(f"heading changed by {heading_delta:.0f} degrees in one frame")

        # Rule 4: stopped after high speed
        stop_threshold = self._threshold(STOP_AFTER_HIGH_SPEED_PX, higher_is_stricter=False)
        if avg_speed >= HIGH_SPEED_PX and current.speed_px_per_frame <= stop_threshold:
            triggered.append("stopped_after_high_speed")
            score += RULE_WEIGHTS["stopped_after_high_speed"]
            explanations.append(
                f"was moving at avg {avg_speed:.1f}px/frame, now at {current.speed_px_per_frame:.1f}px/frame"
            )

        if triggered:
            score = min(100.0, score)
            events.append(
                AccidentEvent(
                    frame_index=frame_index,
                    timestamp=timestamp,
                    track_ids=[tid],
                    triggered_rules=triggered,
                    confidence=score,
                    severity=_severity_for_score(score),
                    bboxes=[current.bbox],
                    explanation=f"Track {tid} ({track.class_name}): " + "; ".join(explanations),
                )
            )

        return events
