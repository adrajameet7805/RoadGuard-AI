"""
causes.py — deterministic probable-cause lookup from active detection signals.

Pure lookup table with multi-cause support and an explicit "Undetermined"
fallback when no known combination matches. No black-box guessing.
"""

from typing import FrozenSet, Iterable, List, Tuple

CAUSE_LOOKUP: List[Tuple[FrozenSet[str], str]] = [
    (frozenset({"collision_overlap", "sudden_speed_drop"}), "Rear-end / sudden-deceleration impact"),
    (frozenset({"collision_overlap", "stopped_after_high_speed"}), "High-speed collision to full stop"),
    (frozenset({"collision_overlap", "abrupt_direction_change"}), "Side-impact / deflection collision"),
    (frozenset({"abrupt_direction_change", "sudden_speed_drop"}), "Loss of control / swerve braking"),
    (frozenset({"abrupt_direction_change", "stopped_after_high_speed"}), "Spin-out / swerve to stop"),
    (frozenset({"sudden_speed_drop", "stopped_after_high_speed"}), "Hard braking / stationary hazard"),
]

FALLBACK_CAUSE = "Undetermined"


def classify_causes(rules: Iterable[str]) -> List[str]:
    """Return all matching probable causes in deterministic order, or ['Undetermined']."""
    active = frozenset(rules)
    if not active:
        return [FALLBACK_CAUSE]
    matched: List[str] = []
    for required, label in CAUSE_LOOKUP:
        if required <= active and label not in matched:
            matched.append(label)
    return matched if matched else [FALLBACK_CAUSE]
