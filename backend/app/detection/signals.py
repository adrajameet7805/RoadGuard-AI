"""
signals.py — multi-signal accident detector with persistence and cooldown.

WHY THIS FILE EXISTS (and why accident_rules.py is still kept)
---------------------------------------------------------------
accident_rules.py fires an *edge* event on a single frame ("the overlap
just spiked"). A one-frame event can never "last N consecutive frames", and
the four rules fire on different frames, so they cannot be combined into one
score. This module adds the missing layer on top of the same tracker and the
same thresholds from config.py:

  1. STATE-BASED SIGNALS  — each rule is evaluated as "is this signal
     currently active for this track / pair?", so it can persist.
  2. COMBINATION          — tracks linked by an active overlap form ONE group
     (a pile-up is one incident). A group's rules are unioned and weighted
     into a single 0-100 score -> Low / Medium / High.
  3. PERSISTENCE FILTER   — a group must have >= min_signals agreeing rules
     for N consecutive analysed frames before it may alert.
  4. COOLDOWN             — after an alert, alerts at the same place (or for
     the same tracks) are ignored for X seconds of VIDEO time, and each
     episode alerts at most once.

The four signals (weights come from config.RULE_WEIGHTS):
  collision_overlap         two boxes newly overlap (IoU >= threshold) having
                            been apart recently -> not queued traffic.
  sudden_speed_drop         speed fell below ~35% of its recent average within
                            a few frames and has not recovered.
  stopped_after_high_speed  now almost stationary after recently moving fast.
  abrupt_direction_change   heading jumped >= ~55 degrees between two steps.

Speeds are normalised to "pixels per ORIGINAL frame at a 640 px wide image",
so thresholds mean the same thing whether frames were skipped or resized.

Honest limitation: these are heuristics. Hard emergency braking, a car
reversing, or overlapping boxes from a bad camera angle can look like a
crash. That is why >= 2 agreeing signals are required by default.
"""

import math
from collections import deque
from dataclasses import dataclass, field
from typing import Dict, FrozenSet, List, Optional, Tuple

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
from app.detection.causes import classify_causes
from app.detection.explain import plain_explanation, short_label, ordered_rules
from app.detection.tracker import Track, iou

REFERENCE_WIDTH = 640.0   # thresholds in config.py are expressed for this width
BASELINE_POINTS = 6       # how many previous speeds form the "recent average"
RECOVERY_RATIO = 0.5      # a speed drop only counts while speed is still < 50% of baseline
ONSET_RATIO = 0.6         # "newly overlapping" = earlier IoU was below 60% of the threshold


@dataclass
class DetectorConfig:
    persistence_frames: int = 8        # N consecutive analysed frames (Settings page)
    cooldown_seconds: float = 15.0     # Settings page
    min_signals: int = 2               # distinct rules that must agree
    sensitivity: float = DEFAULT_SENSITIVITY
    frame_width: int = 640             # width of frames handed to update()
    cooldown_radius_px: float = 120.0  # "same location" radius, at 640 px width
    overlap_onset_lookback: int = 15   # how long an overlap onset stays "recent" (points)
    motion_lookback: int = 20          # how far back drop/stop memory reaches (points)
    direction_latch: int = 3           # a sharp turn stays active this many points
    inspect: bool = False              # Ph10: capture per-frame diagnostic trace when flag ON
    probable_cause: bool = False       # Ph12a: classify probable causes via lookup table
    near_miss: bool = False            # Ph12b: log sub-accident close calls (no alerts)
    near_miss_min_score: float = 15.0
    near_miss_max_score: float = 44.0
    near_miss_persistence_frames: int = 4
    dual_detector: bool = False        # Ph11: blend optional fine-tuned accident model
    dual_detector_weight: float = 0.4
    speed_calibration: bool = False    # Ph13: compute km/h using per-camera calibration


@dataclass
class AccidentAlert:
    """One alert = one accident (or near-miss when is_near_miss=True)."""
    frame_index: int                   # frame at which persistence was satisfied
    timestamp: float                   # seconds into the video at that frame
    onset_frame: int                   # first frame of the suspicious episode
    onset_timestamp: float
    track_ids: List[int]
    class_names: List[str]
    rules: List[str]                   # every rule seen during the episode
    rule_details: Dict[str, dict]      # technical numbers per rule (stored as JSON)
    confidence: float                  # 0-100 rule score (NOT a probability)
    severity: str                      # Low / Medium / High
    short_label: str                   # "overlap + sudden stop"
    plain_explanation: str
    persistence_frames: int
    bboxes: List[tuple] = field(default_factory=list)
    centroid: Tuple[float, float] = (0.0, 0.0)
    probable_causes: Optional[List[str]] = None
    is_near_miss: bool = False
    rule_confidence: Optional[float] = None
    model_confidence: Optional[float] = None
    detector_mode: Optional[str] = None
    estimated_speed_kmh: Optional[float] = None
    speed_error_kmh: Optional[float] = None
    speed_note: Optional[str] = None


@dataclass
class _Episode:
    count: int
    onset_frame: int
    onset_ts: float
    alerted: bool = False
    seen: Dict[str, dict] = field(default_factory=dict)  # rule -> latest details


def severity_for_score(score: float) -> str:
    severity = "Low"
    for level, cutoff in sorted(SEVERITY_THRESHOLDS.items(), key=lambda kv: kv[1]):
        if score >= cutoff:
            severity = level
    return severity


def score_for_rules(rules) -> float:
    """Weighted sum of the distinct rules that fired, capped at 100."""
    return float(min(100, sum(RULE_WEIGHTS[r] for r in set(rules))))


class MultiSignalDetector:
    def __init__(self, config: Optional[DetectorConfig] = None):
        self.cfg = config or DetectorConfig()
        self._pair_iou: Dict[FrozenSet[int], deque] = {}
        self._episodes: Dict[FrozenSet[int], _Episode] = {}
        self._recent_alerts: List[Tuple[float, float, float, FrozenSet[int]]] = []
        self._near_miss_episodes: Dict[FrozenSet[int], _Episode] = {}
        self._near_miss_recent: List[Tuple[float, float, float, FrozenSet[int]]] = []
        self.last_inspection: Optional[dict] = None

    def reset(self) -> None:
        """Call between videos so state never leaks from one to the next."""
        self._pair_iou.clear()
        self._episodes.clear()
        self._recent_alerts.clear()
        self._near_miss_episodes.clear()
        self._near_miss_recent.clear()
        self.last_inspection = None

    # ------------------------------------------------------------------
    def _thr(self, base: float, easier_when_higher: bool) -> float:
        """Same sensitivity semantics as accident_rules.py: >1 = easier to trigger."""
        s = max(0.1, self.cfg.sensitivity)
        return base * s if easier_when_higher else base / s

    def _speeds(self, track: Track) -> List[float]:
        """Per-step speed normalised to px per original frame at 640 px width."""
        pts = list(track.history)
        scale = self.cfg.frame_width / REFERENCE_WIDTH
        out = []
        for prev, cur in zip(pts[:-1], pts[1:]):
            gap = max(1, cur.frame_index - prev.frame_index)  # frames skipped between samples
            out.append(cur.speed_px_per_frame / gap / scale)
        return out

    # ---- signals that belong to ONE track ----------------------------
    def _motion_signals(self, track: Track) -> Dict[str, dict]:
        cfg = self.cfg
        pts = list(track.history)
        if len(pts) < BASELINE_POINTS + 2:
            return {}
        speeds = self._speeds(track)
        m = len(speeds)
        cur = speeds[-1]
        found: Dict[str, dict] = {}

        # sudden_speed_drop: look back for an abrupt fall that has not recovered
        ratio = min(0.9, self._thr(SPEED_DROP_RATIO, True))
        lowest_i = max(BASELINE_POINTS, m - cfg.motion_lookback)
        for i in range(m - 1, lowest_i - 1, -1):
            baseline = sum(speeds[i - BASELINE_POINTS:i]) / BASELINE_POINTS
            if (
                baseline >= MIN_SPEED_FOR_DROP_PX
                and speeds[i] <= baseline * ratio
                and cur <= baseline * RECOVERY_RATIO
            ):
                found["sudden_speed_drop"] = {
                    "baseline_speed": round(baseline, 1), "speed_after": round(speeds[i], 1)}
                break

        # stopped_after_high_speed: almost still now, fast recently (3-step average
        # so one noisy detection cannot fake "fast")
        stop_thr = self._thr(STOP_AFTER_HIGH_SPEED_PX, True)
        smooth = [sum(speeds[j - 2:j + 1]) / 3 for j in range(2, m)]
        peak = max(smooth[-cfg.motion_lookback:]) if smooth else 0.0
        if cur <= stop_thr and peak >= HIGH_SPEED_PX:
            found["stopped_after_high_speed"] = {
                "peak_speed": round(peak, 1), "speed_now": round(cur, 1)}

        # abrupt_direction_change: a big heading jump between two consecutive moving steps
        dir_thr = self._thr(DIRECTION_CHANGE_DEGREES, False)
        for j in range(m - 1, max(1, m - cfg.direction_latch) - 1, -1):
            if speeds[j - 1] >= MIN_SPEED_FOR_DROP_PX and speeds[j] >= MIN_SPEED_FOR_DROP_PX:
                delta = abs(pts[j + 1].heading_degrees - pts[j].heading_degrees)
                delta = min(delta, 360 - delta)
                if delta >= dir_thr:
                    found["abrupt_direction_change"] = {"heading_change_deg": round(delta)}
                    break
        return found

    # ---- signals that belong to a PAIR of tracks ----------------------
    def _active_overlaps(self, tracks: Dict[int, Track]) -> Dict[FrozenSet[int], dict]:
        thr = self._thr(IOU_COLLISION_THRESHOLD, False)
        active: Dict[FrozenSet[int], dict] = {}
        alive_pairs = set()
        ids = sorted(tracks)
        for i, a in enumerate(ids):
            for b in ids[i + 1:]:
                key = frozenset((a, b))
                alive_pairs.add(key)
                cur_iou = iou(tracks[a].last_point.bbox, tracks[b].last_point.bbox)
                hist = self._pair_iou.setdefault(key, deque(maxlen=self.cfg.overlap_onset_lookback))
                hist.append(cur_iou)
                # NEW overlap only: it must have been clearly apart within the lookback.
                if cur_iou >= thr and len(hist) >= 2 and min(hist) < thr * ONSET_RATIO:
                    active[key] = {"iou": round(cur_iou, 2), "earlier_min_iou": round(min(hist), 2)}
        for stale in set(self._pair_iou) - alive_pairs:
            del self._pair_iou[stale]
        return active

    # ---- grouping -----------------------------------------------------
    @staticmethod
    def _components(pairs) -> List[set]:
        """Merge overlapping pairs sharing a track (A-B, B-C -> {A,B,C}) so a pile-up is one incident."""
        groups: List[set] = []
        for pair in pairs:
            merged = set(pair)
            rest = []
            for g in groups:
                if g & merged:
                    merged |= g
                else:
                    rest.append(g)
            groups = rest + [merged]
        return groups

    # ---- cooldown -----------------------------------------------------
    def _cooldown_blocks_in(self, recent: List[Tuple[float, float, float, FrozenSet[int]]], centroid, key, ts) -> bool:
        radius = self.cfg.cooldown_radius_px * (self.cfg.frame_width / REFERENCE_WIDTH)
        recent[:] = [r for r in recent if ts - r[2] < self.cfg.cooldown_seconds]
        for x, y, _t, old_key in recent:
            if (old_key & key) or math.hypot(centroid[0] - x, centroid[1] - y) <= radius:
                return True
        return False

    def _cooldown_blocks(self, centroid, key, ts) -> bool:
        return self._cooldown_blocks_in(self._recent_alerts, centroid, key, ts)

    # ------------------------------------------------------------------
    def update(self, tracks: Dict[int, Track], frame_index: int, timestamp: float) -> List[AccidentAlert]:
        """Feed one analysed frame. Returns the alerts (usually none) it triggers."""
        cfg = self.cfg
        active = {t: tr for t, tr in tracks.items() if tr.is_active and tr.history}

        per_track = {t: self._motion_signals(tr) for t, tr in active.items()}
        overlaps = self._active_overlaps(active)

        # Build candidate groups: overlap components + lone tracks with motion signals
        candidates: List[Tuple[FrozenSet[int], Dict[str, dict]]] = []
        grouped = set()
        for comp in self._components(overlaps):
            rules: Dict[str, dict] = {}
            for pair, detail in overlaps.items():
                if pair <= comp:
                    rules["collision_overlap"] = detail
            for t in comp:
                rules.update(per_track.get(t, {}))
            candidates.append((frozenset(comp), rules))
            grouped |= comp
        for t, sig in per_track.items():
            if t not in grouped and sig:
                candidates.append((frozenset([t]), dict(sig)))

        # Persistence: an episode continues only if the signals agree again THIS frame
        next_episodes: Dict[FrozenSet[int], _Episode] = {}
        alerts: List[AccidentAlert] = []
        cooldown_blocked: List[List[int]] = []
        for key, rules in candidates:
            if len(rules) < cfg.min_signals:
                continue  # not enough agreeing signals -> episode (if any) is dropped
            parents = [e for k, e in self._episodes.items() if k & key]
            if parents:
                base = max(parents, key=lambda e: e.count)
                ep = _Episode(
                    count=base.count,
                    onset_frame=min(p.onset_frame for p in parents),
                    onset_ts=min(p.onset_ts for p in parents),
                    alerted=any(p.alerted for p in parents),
                    seen={k: v for p in parents for k, v in p.seen.items()},
                )
            else:
                ep = _Episode(count=0, onset_frame=frame_index, onset_ts=timestamp)
            ep.count += 1
            ep.seen.update(rules)
            next_episodes[key] = ep

            if ep.count >= cfg.persistence_frames and not ep.alerted:
                ep.alerted = True  # exactly one decision per episode
                members = [active[t] for t in key if t in active]
                cents = [m.last_point.centroid for m in members]
                centroid = (sum(c[0] for c in cents) / len(cents), sum(c[1] for c in cents) / len(cents))
                if self._cooldown_blocks(centroid, key, timestamp):
                    if cfg.inspect:
                        cooldown_blocked.append(sorted(key))
                    continue
                self._recent_alerts.append((centroid[0], centroid[1], timestamp, key))
                alerts.append(self._build_alert(key, ep, members, centroid, frame_index, timestamp))
        self._episodes = next_episodes

        # Near-miss pipeline (Ph12b): only runs when near_miss flag is ON, never blocks accidents.
        if cfg.near_miss:
            lo = min(cfg.near_miss_min_score, cfg.near_miss_max_score)
            hi = max(cfg.near_miss_min_score, cfg.near_miss_max_score)
            nm_next: Dict[FrozenSet[int], _Episode] = {}
            for key, rules in candidates:
                if len(rules) >= cfg.min_signals or any(k & key for k in next_episodes):
                    continue  # full accident candidate or shares tracks with one
                cand_score = score_for_rules(rules)
                if not (lo <= cand_score <= hi):
                    continue
                parents = [e for k, e in self._near_miss_episodes.items() if k & key]
                if parents:
                    base = max(parents, key=lambda e: e.count)
                    ep = _Episode(
                        count=base.count,
                        onset_frame=min(p.onset_frame for p in parents),
                        onset_ts=min(p.onset_ts for p in parents),
                        alerted=any(p.alerted for p in parents),
                        seen={k: v for p in parents for k, v in p.seen.items()},
                    )
                else:
                    ep = _Episode(count=0, onset_frame=frame_index, onset_ts=timestamp)
                ep.count += 1
                ep.seen.update(rules)
                nm_next[key] = ep

                if ep.count >= cfg.near_miss_persistence_frames and not ep.alerted:
                    ep.alerted = True
                    ep_score = score_for_rules(ep.seen.keys())
                    if not (lo <= ep_score <= hi):
                        continue
                    members = [active[t] for t in key if t in active]
                    cents = [m.last_point.centroid for m in members]
                    centroid = (sum(c[0] for c in cents) / len(cents), sum(c[1] for c in cents) / len(cents))
                    if self._cooldown_blocks_in(self._near_miss_recent, centroid, key, timestamp):
                        continue
                    self._near_miss_recent.append((centroid[0], centroid[1], timestamp, key))
                    alerts.append(
                        self._build_alert(
                            key, ep, members, centroid, frame_index, timestamp, is_near_miss=True
                        )
                    )
            self._near_miss_episodes = nm_next
        else:
            self._near_miss_episodes.clear()

        if cfg.inspect:
            track_diag = {}
            for t, tr in active.items():
                sp = self._speeds(tr)
                track_diag[str(t)] = {
                    "class": tr.class_name,
                    "speed_px": round(sp[-1], 2) if sp else None,
                    "signals": sorted(per_track.get(t, {}).keys()),
                }
            self.last_inspection = {
                "tracks": track_diag,
                "overlaps": [
                    {"pair": sorted(pair), **detail} for pair, detail in sorted(overlaps.items(), key=lambda kv: sorted(kv[0]))
                ],
                "candidates": [
                    {"tracks": sorted(key), "rules": sorted(rules.keys())} for key, rules in candidates
                ],
                "episodes": [
                    {
                        "tracks": sorted(key),
                        "count": ep.count,
                        "required": cfg.persistence_frames,
                        "alerted": ep.alerted,
                    }
                    for key, ep in next_episodes.items()
                ],
                "cooldown_blocked": cooldown_blocked,
                "alerts_emitted": len(alerts),
            }
        else:
            self.last_inspection = None
        return alerts

    def _build_alert(
        self, key, ep, members, centroid, frame_index, timestamp, *, is_near_miss: bool = False
    ) -> AccidentAlert:
        rules = ordered_rules(ep.seen)
        score = score_for_rules(rules)
        severity = "Low" if is_near_miss else severity_for_score(score)
        classes = [m.class_name for m in members]
        pers = self.cfg.near_miss_persistence_frames if is_near_miss else self.cfg.persistence_frames
        causes = classify_causes(rules) if self.cfg.probable_cause else None
        explanation = (
            f"Near-miss logged (not an accident alert; {short_label(rules)}). "
            + plain_explanation(rules, classes, severity, score, pers)
            if is_near_miss
            else plain_explanation(rules, classes, severity, score, pers)
        )
        return AccidentAlert(
            frame_index=frame_index,
            timestamp=timestamp,
            onset_frame=ep.onset_frame,
            onset_timestamp=ep.onset_ts,
            track_ids=sorted(key),
            class_names=classes,
            rules=rules,
            rule_details={r: ep.seen[r] for r in rules},
            confidence=score,
            severity=severity,
            short_label=short_label(rules),
            plain_explanation=explanation,
            persistence_frames=pers,
            bboxes=[m.last_point.bbox for m in members],
            centroid=centroid,
            probable_causes=causes,
            is_near_miss=is_near_miss,
        )
