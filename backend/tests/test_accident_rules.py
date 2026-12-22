"""
test_accident_rules.py — unit tests for the rule engine in isolation.

These tests build synthetic Track objects directly (no video file, no YOLO
model, no GPU) by hand-writing TrackPoint histories that represent a known
scenario (e.g. "car moving steadily, then stops dead"). This is exactly
why the rule-based design was chosen over a trained classifier for this
project: the logic is unit-testable with plain data, which a black-box
model's weights are not.

Run with:  cd backend && pytest tests/ -v
"""

import sys
from pathlib import Path

# Allow running `pytest` from the backend/ directory without a package install.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.detection.tracker import Track, TrackPoint, iou
from app.detection.accident_rules import AccidentRuleEngine


def make_track(track_id: int, class_name: str, points: list) -> Track:
    """points: list of (frame_index, timestamp, centroid, bbox)."""
    track = Track(track_id=track_id, class_name=class_name)
    for frame_index, timestamp, centroid, bbox in points:
        speed = 0.0
        heading = 0.0
        if track.history:
            prev = track.history[-1]
            dx = centroid[0] - prev.centroid[0]
            dy = centroid[1] - prev.centroid[1]
            speed = (dx**2 + dy**2) ** 0.5
            if dx or dy:
                import math
                heading = math.degrees(math.atan2(dy, dx))
        track.history.append(TrackPoint(frame_index, timestamp, centroid, bbox, speed, heading))
    return track


def test_iou_of_identical_boxes_is_one():
    box = (0, 0, 10, 10)
    assert iou(box, box) == 1.0


def test_iou_of_non_overlapping_boxes_is_zero():
    assert iou((0, 0, 10, 10), (100, 100, 110, 110)) == 0.0


def test_sudden_speed_drop_triggers():
    # A car moving steadily at ~10px/frame for 6 frames (reaching x=50),
    # then suddenly barely moving (x=51) on the 7th — classic "hit
    # something and stopped" signature.
    xs = [0, 10, 20, 30, 40, 50, 51]
    points = [(i, i / 20.0, (x, 50), (x, 40, x + 20, 60)) for i, x in enumerate(xs)]

    track = make_track(1, "car", points)
    engine = AccidentRuleEngine(sensitivity=1.0)
    tracks = {1: track}

    events = engine.evaluate_frame(tracks, frame_index=6, timestamp=6 / 20.0)

    assert len(events) >= 1
    rule_names = set()
    for e in events:
        rule_names.update(e.triggered_rules)
    assert "sudden_speed_drop" in rule_names or "stopped_after_high_speed" in rule_names


def test_steady_motion_does_not_trigger_false_positive():
    # A car moving at a constant, moderate speed should NOT trigger any
    # rule — this is the key false-positive-avoidance test.
    points = []
    x = 0
    for i in range(8):
        points.append((i, i / 20.0, (x, 50), (x, 40, x + 20, 60)))
        x += 8  # constant speed, no stop, no direction change

    track = make_track(1, "car", points)
    engine = AccidentRuleEngine(sensitivity=1.0)
    tracks = {1: track}

    events = engine.evaluate_frame(tracks, frame_index=7, timestamp=7 / 20.0)
    assert events == []


def test_collision_overlap_between_two_tracks_triggers():
    # Two cars approaching each other, far apart at first, then their
    # boxes suddenly overlap heavily on the final frame — a collision proxy.
    track_a = make_track(1, "car", [
        (0, 0.0, (0, 50), (0, 40, 20, 60)),
        (1, 0.05, (30, 50), (30, 40, 50, 60)),
        (2, 0.10, (60, 50), (60, 40, 80, 60)),
    ])
    track_b = make_track(2, "car", [
        (0, 0.0, (200, 50), (200, 40, 220, 60)),
        (1, 0.05, (120, 50), (120, 40, 140, 60)),
        (2, 0.10, (65, 50), (65, 40, 85, 60)),  # now overlaps heavily with track_a
    ])

    engine = AccidentRuleEngine(sensitivity=1.0)
    tracks = {1: track_a, 2: track_b}

    # First "warm up" the engine with the earlier non-overlapping frames so
    # it has a baseline IoU of ~0 to compare the spike against (this mirrors
    # how evaluate_frame is actually called once per frame in video_processor.py).
    for i in range(2):
        partial = {
            1: Track(track_id=1, class_name="car", history=list(track_a.history)[: i + 1]),
            2: Track(track_id=2, class_name="car", history=list(track_b.history)[: i + 1]),
        }
        engine.evaluate_frame(partial, frame_index=i, timestamp=i * 0.05)

    events = engine.evaluate_frame(tracks, frame_index=2, timestamp=0.10)
    rule_names = {rule for e in events for rule in e.triggered_rules}
    assert "collision_overlap" in rule_names


def test_sensitivity_scaling_is_monotonic():
    # Higher sensitivity should never make a scenario LESS likely to
    # trigger than a lower sensitivity does, for the speed-drop rule.
    points = []
    x = 0
    for i in range(6):
        points.append((i, i / 20.0, (x, 50), (x, 40, x + 20, 60)))
        x += 7
    points.append((6, 6 / 20.0, (x + 2, 50), (x + 2, 40, x + 22, 60)))  # mild slowdown

    track = make_track(1, "car", points)

    strict_engine = AccidentRuleEngine(sensitivity=0.3)
    sensitive_engine = AccidentRuleEngine(sensitivity=2.0)

    strict_events = strict_engine.evaluate_frame({1: track}, 6, 6 / 20.0)
    sensitive_events = sensitive_engine.evaluate_frame({1: track}, 6, 6 / 20.0)

    # The sensitive engine must trigger at least as readily as the strict one.
    assert len(sensitive_events) >= len(strict_events)
