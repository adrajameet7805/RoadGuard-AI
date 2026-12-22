"""
explain.py — turns rule names into plain language.

Explainability requirement: every incident stores WHICH rules fired and the
UI must say so in words an operator (or a viva examiner) understands.
This module is pure text logic (no heavy imports) so it is trivially testable.
"""

from collections import Counter
from typing import Dict, Iterable, List

# Display order = the order rules are listed in labels and sentences.
RULE_ORDER: List[str] = [
    "collision_overlap",
    "sudden_speed_drop",
    "stopped_after_high_speed",
    "abrupt_direction_change",
]

RULE_INFO: Dict[str, Dict[str, str]] = {
    "collision_overlap": {
        "label": "overlap",
        "plain": "The outlines of two road users suddenly overlapped, which usually means they touched.",
    },
    "sudden_speed_drop": {
        "label": "speed drop",
        "plain": "A road user slowed down far faster than normal braking would explain.",
    },
    "stopped_after_high_speed": {
        "label": "sudden stop",
        "plain": "A road user that had been moving fast came to an almost complete stop.",
    },
    "abrupt_direction_change": {
        "label": "sharp turn",
        "plain": "A road user changed direction sharply within a fraction of a second, like a swerve or spin.",
    },
}

_PLURALS = {"person": "people", "bus": "buses", "bicycle": "bicycles"}

_SEVERITY_NOTE = {
    "Low": "This is weak evidence.",
    "Medium": "This is moderate evidence.",
    "High": "This is strong evidence: several independent signs agreed.",
}


def ordered_rules(rules: Iterable[str]) -> List[str]:
    rules = set(rules)
    return [r for r in RULE_ORDER if r in rules] + sorted(rules - set(RULE_ORDER))


def short_label(rules: Iterable[str]) -> str:
    """e.g. ['collision_overlap', 'stopped_after_high_speed'] -> 'overlap + sudden stop'."""
    return " + ".join(RULE_INFO.get(r, {"label": r})["label"] for r in ordered_rules(rules))


def vehicle_phrase(class_names: Iterable[str]) -> str:
    """['car', 'car', 'truck'] -> '2 cars and 1 truck'."""
    counts = Counter(class_names)
    if not counts:
        return "road users"
    parts = []
    for name, n in counts.items():
        word = name if n == 1 else _PLURALS.get(name, name + "s")
        parts.append(f"{n} {word}")
    return parts[0] if len(parts) == 1 else ", ".join(parts[:-1]) + " and " + parts[-1]


def plain_explanation(
    rules: Iterable[str],
    class_names: Iterable[str],
    severity: str,
    confidence: float,
    persistence_frames: int,
) -> str:
    sentences = [f"The system flagged {vehicle_phrase(class_names)}."]
    sentences += [RULE_INFO[r]["plain"] for r in ordered_rules(rules) if r in RULE_INFO]
    sentences.append(
        f"These signs held for {persistence_frames} analysed frames in a row, "
        "so this was not a one-frame glitch."
    )
    sentences.append(f"Rule score: {confidence:.0f}% ({severity}). {_SEVERITY_NOTE.get(severity, '')}".rstrip())
    sentences.append(
        "The score comes from fixed rules, not a trained model, and it is not the probability "
        "that a crash happened. Please check the evidence before acting."
    )
    return " ".join(sentences)
