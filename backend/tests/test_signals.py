"""
Scenario tests for the multi-signal detector (signals.py).

No video, no YOLO, no GPU: a tiny simulator builds Track objects frame by
frame, exactly like the real tracker would, and feeds them to the detector.
Each test is a story you can tell in a viva.

Run:  cd backend && pytest tests/test_signals.py -v
"""
import math

import pytest

from app.detection.explain import plain_explanation, short_label
from app.detection.signals import DetectorConfig, MultiSignalDetector
from app.detection.tracker import Track, TrackPoint

W, H = 60, 30   # every simulated vehicle is a 60x30 box


class Sim:
    """Feeds hand-written positions to the detector the way the tracker would."""

    def __init__(self, cfg=None, step=1, fps=30.0):
        self.det = MultiSignalDetector(cfg or DetectorConfig())
        self.tracks = {}
        self.frame = 0
        self.step = step          # 2 = "process every 2nd frame"
        self.fps = fps
        self.alerts = []

    def tick(self, positions, classes=None):
        """positions: {track_id: (cx, cy)}; ids missing from it are dropped."""
        classes = classes or {}
        self.tracks = {t: tr for t, tr in self.tracks.items() if t in positions}
        for tid, (cx, cy) in positions.items():
            tr = self.tracks.setdefault(tid, Track(track_id=tid, class_name=classes.get(tid, "car")))
            speed = heading = 0.0
            if tr.history:
                prev = tr.history[-1]
                dx, dy = cx - prev.centroid[0], cy - prev.centroid[1]
                speed = math.hypot(dx, dy)
                if dx or dy:
                    heading = math.degrees(math.atan2(dy, dx))
            box = (cx - W / 2, cy - H / 2, cx + W / 2, cy + H / 2)
            tr.history.append(TrackPoint(self.frame, self.frame / self.fps, (cx, cy), box, speed, heading))
        found = self.det.update(self.tracks, self.frame, self.frame / self.fps)
        self.alerts += found
        self.frame += self.step
        return found

    def crash(self, a, b, x_meet=300.0, y=100.0, speed=12.0, approach=22, after=30):
        """Two cars drive toward each other at `speed` px/original-frame, collide and stop dead."""
        d = speed * self.step
        # final centre distance = 20 px -> the 60 px wide boxes overlap by 40 px (IoU 0.5)
        xa, xb = x_meet - approach * d - 10, x_meet + approach * d + 10
        for _ in range(approach):
            xa, xb = xa + d, xb - d
            self.tick({a: (xa, y), b: (xb, y)})
        for _ in range(after):
            self.tick({a: (xa, y), b: (xb, y)})   # both stationary, boxes overlapping

    def idle(self, frames):
        for _ in range(frames):
            self.tick({})


def steady_traffic(sim, frames=60):
    for i in range(frames):
        sim.tick({1: (50 + 12 * sim.step * i, 100), 2: (50 + 12 * sim.step * i, 220)})


# ---------------------------------------------------------------- detection
def test_real_collision_raises_exactly_one_high_alert():
    sim = Sim()
    sim.crash(1, 2)
    assert len(sim.alerts) == 1
    a = sim.alerts[0]
    assert a.track_ids == [1, 2]
    assert set(a.rules) == {"collision_overlap", "sudden_speed_drop", "stopped_after_high_speed"}
    assert a.confidence == 95 and a.severity == "High"
    assert a.onset_frame < a.frame_index          # onset is earlier than the alert


def test_steady_traffic_never_alerts():
    sim = Sim()
    steady_traffic(sim, 120)
    assert sim.alerts == []


def test_same_result_when_every_2nd_frame_is_processed():
    """Speed normalisation: skipping frames must not change the verdict."""
    sim = Sim(step=2)
    sim.crash(1, 2)
    assert len(sim.alerts) == 1 and sim.alerts[0].severity == "High"


def test_gradual_stop_at_a_red_light_does_not_alert():
    """Only ONE signal (stopped after speed) fires -> below min_signals=2."""
    sim = Sim()
    x = 50
    for i in range(14):
        x += 12; sim.tick({1: (x, 100)})
    for s in range(12, -1, -1):                 # decelerate 12 -> 0 at 1 px/frame^2
        x += s; sim.tick({1: (x, 100)})
    for _ in range(30):
        sim.tick({1: (x, 100)})
    assert sim.alerts == []


def test_single_signal_alerts_only_if_user_lowers_min_signals():
    sim = Sim(DetectorConfig(min_signals=1))
    x = 50
    for i in range(14):
        x += 12; sim.tick({1: (x, 100)})
    for s in range(12, -1, -1):
        x += s; sim.tick({1: (x, 100)})
    for _ in range(30):
        sim.tick({1: (x, 100)})
    assert len(sim.alerts) == 1 and sim.alerts[0].rules == ["stopped_after_high_speed"]


def test_queued_traffic_that_always_overlapped_is_not_a_collision():
    sim = Sim(DetectorConfig(min_signals=1))   # even the most trigger-happy setting
    for i in range(60):
        sim.tick({1: (100 + 2 * i, 100), 2: (140 + 2 * i, 100)})   # boxes overlap from frame 0
    assert sim.alerts == []


# ---------------------------------------------------------------- persistence
def test_one_frame_glitch_is_filtered_out():
    """Detector flicker: one frame where the car 'stops', then it carries on."""
    sim = Sim(DetectorConfig(min_signals=1))
    x = 50
    for i in range(20):
        x += 12; sim.tick({1: (x, 100)})
    sim.tick({1: (x, 100)})                      # 1-frame blip: zero movement
    for i in range(30):
        x += 12; sim.tick({1: (x, 100)})
    assert sim.alerts == []


def test_persistence_threshold_is_configurable():
    """With N=15 the same crash alerts LATER than with N=3."""
    early, late = Sim(DetectorConfig(persistence_frames=3)), Sim(DetectorConfig(persistence_frames=15))
    early.crash(1, 2); late.crash(1, 2)
    assert early.alerts and late.alerts
    assert early.alerts[0].frame_index < late.alerts[0].frame_index
    assert late.alerts[0].frame_index - late.alerts[0].onset_frame >= 14


# ---------------------------------------------------------------- cooldown
def test_one_accident_gives_one_alert_even_when_it_lasts_long():
    sim = Sim()
    sim.crash(1, 2, after=200)                   # wreck stays there ~7 seconds
    assert len(sim.alerts) == 1


def test_cooldown_blocks_same_place_then_allows_after_expiry():
    sim = Sim(DetectorConfig(cooldown_seconds=15))
    sim.crash(1, 2)                               # alert #1
    sim.idle(30)                                  # ~1 s later, new tracks, SAME place
    sim.crash(3, 4)
    assert len(sim.alerts) == 1                   # suppressed by cooldown
    sim.idle(30 * 20)                             # 20 s of nothing
    sim.crash(5, 6)
    assert len(sim.alerts) == 2                   # cooldown over -> allowed


def test_cooldown_does_not_block_a_different_location():
    sim = Sim()
    sim.crash(1, 2, x_meet=150)
    sim.idle(30)
    sim.crash(3, 4, x_meet=1500)                  # far away, within the cooldown window
    assert len(sim.alerts) == 2


def test_pileup_is_one_incident_not_two():
    """A-B and B-C overlap -> one group of three tracks, one alert."""
    sim = Sim()
    d, y = 12.0, 100.0
    xa, xb, xc = 100.0, 520.0, 520.0 + 80
    for _ in range(22):
        xa += d; xb -= d; xc -= d
        sim.tick({1: (xa, y), 2: (xb, y), 3: (xc, y)})
    for _ in range(30):
        sim.tick({1: (xa, y), 2: (xb, y), 3: (xc, y)})
    assert len(sim.alerts) == 1


# ---------------------------------------------------------------- explainability
def test_alert_carries_label_details_and_plain_language():
    sim = Sim(); sim.crash(1, 2)
    a = sim.alerts[0]
    assert a.short_label == "overlap + speed drop + sudden stop"
    assert "iou" in a.rule_details["collision_overlap"]            # technical numbers kept
    text = a.plain_explanation
    assert "2 cars" in text and "touched" in text and "not the probability" in text
    assert "px" not in text and "IoU" not in text                  # no jargon in the plain text


def test_explainer_handles_mixed_classes_and_unknown_rules():
    assert short_label(["stopped_after_high_speed", "collision_overlap"]) == "overlap + sudden stop"
    t = plain_explanation(["collision_overlap"], ["person", "car", "car"], "Low", 45, 8)
    assert "2 cars and 1 person" in t or "1 person and 2 cars" in t


def test_score_bands_reach_low_medium_and_high():
    from app.detection.signals import score_for_rules, severity_for_score
    assert severity_for_score(score_for_rules(["sudden_speed_drop", "abrupt_direction_change"])) == "Low"
    assert severity_for_score(score_for_rules(["collision_overlap", "abrupt_direction_change"])) == "Medium"
    assert severity_for_score(score_for_rules(["collision_overlap", "sudden_speed_drop", "stopped_after_high_speed"])) == "High"


def test_reset_clears_state_between_videos():
    sim = Sim(); sim.crash(1, 2)
    sim.det.reset()
    assert not sim.det._episodes and not sim.det._recent_alerts
