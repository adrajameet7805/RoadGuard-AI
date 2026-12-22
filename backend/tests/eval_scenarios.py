"""
eval_scenarios.py — a small, hand-labeled set of synthetic track scenarios
used to evaluate the accident rule engine's precision/recall without
needing real video files, ground-truth labeling, or ultralytics/torch
installed.

IMPORTANT — what this evaluation is and isn't:
This is a controlled, synthetic sanity check (and a regression test for
rule tuning), NOT a substitute for evaluating against real, labeled video
footage. Synthetic scenarios are built to be clean examples of each
situation, so this evaluation will almost always score higher than running
against messy real-world footage with occlusion, camera shake, and
ambiguous motion. The real methodology — evaluating against a labeled
sample of actual video clips — is implemented separately in
backend/scripts/evaluate_on_labeled_videos.py. Both numbers belong in the
project report (see docs/results-template.md); report them honestly as
what they each are.
"""

from app.detection.tracker import Track, TrackPoint


def _track(track_id: int, class_name: str, xy_points: list, box_wh=(20, 20)) -> Track:
    """xy_points: list of (x, y) centroids, one per frame, 0.05s apart."""
    track = Track(track_id=track_id, class_name=class_name)
    w, h = box_wh
    for i, (x, y) in enumerate(xy_points):
        bbox = (x - w / 2, y - h / 2, x + w / 2, y + h / 2)
        speed, heading = 0.0, 0.0
        if track.history:
            prev = track.history[-1]
            dx, dy = x - prev.centroid[0], y - prev.centroid[1]
            speed = (dx**2 + dy**2) ** 0.5
            if dx or dy:
                import math
                heading = math.degrees(math.atan2(dy, dx))
        track.history.append(TrackPoint(i, i * 0.05, (x, y), bbox, speed, heading))
    return track


def true_positive_collision():
    """Two cars closing in and colliding — boxes suddenly overlap heavily."""
    a = _track(1, "car", [(0, 50), (30, 50), (60, 50), (90, 50)])
    b = _track(2, "car", [(220, 50), (160, 50), (100, 50), (92, 50)])
    return {1: a, 2: b}


def true_positive_sudden_stop():
    """A motorcycle at steady speed suddenly stops dead (rear-ended)."""
    xs = [0, 12, 24, 36, 48, 60, 61]
    t = _track(1, "motorcycle", [(x, 80) for x in xs])
    return {1: t}


def true_positive_abrupt_swerve():
    """A car moving right, then sharply reverses direction (spin-out)."""
    pts = [(0, 50), (15, 50), (30, 50), (45, 50), (35, 65)]  # sharp reversal + vertical jump
    t = _track(1, "car", pts)
    return {1: t}


def true_negative_steady_cruise():
    """A car moving in a straight line at constant speed — must NOT trigger."""
    xs = [0, 11, 22, 33, 44, 55, 66, 77]
    t = _track(1, "car", [(x, 50) for x in xs])
    return {1: t}


def true_negative_gradual_braking():
    """Approaching a red light: speed decreases gradually over many frames,
    never a sudden single-frame drop — must NOT trigger."""
    xs = [0, 14, 26, 36, 44, 50, 54, 57, 59, 60]
    t = _track(1, "car", [(x, 50) for x in xs])
    return {1: t}


def true_negative_gentle_lane_change():
    """A small, gradual heading change (normal lane change) — must NOT trigger."""
    pts = [(0, 50), (12, 49), (24, 47), (36, 44), (48, 40), (60, 37)]
    t = _track(1, "car", pts)
    return {1: t}


def true_negative_queued_traffic():
    """Two cars in adjacent lanes with boxes lightly, consistently touching
    (not a new overlap spike) — must NOT trigger collision_overlap."""
    a = _track(1, "car", [(50, 50)] * 5, box_wh=(22, 20))
    b = _track(2, "car", [(68, 50)] * 5, box_wh=(22, 20))  # small constant overlap, never spikes
    return {1: a, 2: b}


# (scenario_fn, expected_label) — expected_label True = "is an accident"
SCENARIOS = [
    (true_positive_collision, True, "Head-on collision: two tracks' boxes suddenly overlap"),
    (true_positive_sudden_stop, True, "Sudden stop after sustained speed (rear-end style)"),
    (true_positive_abrupt_swerve, True, "Abrupt direction reversal (spin-out)"),
    (true_negative_steady_cruise, False, "Steady straight-line cruising"),
    (true_negative_gradual_braking, False, "Gradual braking approaching a red light"),
    (true_negative_gentle_lane_change, False, "Gentle, gradual lane change"),
    (true_negative_queued_traffic, False, "Queued adjacent-lane traffic, sustained light overlap"),
]
