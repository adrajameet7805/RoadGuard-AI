"""
evaluate_rules_offline.py — runs the accident rule engine against the
labeled scenarios in eval_scenarios.py, frame by frame (mirroring exactly
how video_processor.py calls evaluate_frame() once per real video frame,
so stateful rules like the collision-spike detector see the same
incremental history they would in production), and writes:

  - docs/eval_results.json  (read live by GET /api/analytics/evaluation
    and shown on the Analytics page)
  - a Markdown results table printed to stdout, ready to paste into
    docs/report.md / the project report's results section.

Run with:  cd backend && python tests/evaluate_rules_offline.py
No video files, no ultralytics/torch, no GPU needed — see the module
docstring in eval_scenarios.py for what this evaluation does and doesn't
represent.
"""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.detection.accident_rules import AccidentRuleEngine
from app.detection.tracker import Track
from tests.eval_scenarios import SCENARIOS


def run_scenario(scenario_fn) -> bool:
    """Replays a scenario's tracks frame-by-frame through a fresh engine,
    exactly as video_processor.py would for a real video. Returns True if
    ANY rule fired at any point during the sequence."""
    full_tracks = scenario_fn()
    engine = AccidentRuleEngine(sensitivity=1.0)
    max_len = max(len(t.history) for t in full_tracks.values())
    fired = False

    for frame_i in range(max_len):
        partial = {}
        for tid, track in full_tracks.items():
            if frame_i < len(track.history):
                partial_track = Track(track_id=tid, class_name=track.class_name)
                partial_track.history.extend(list(track.history)[: frame_i + 1])
                partial[tid] = partial_track
        if not partial:
            continue
        timestamp = frame_i * 0.05
        events = engine.evaluate_frame(partial, frame_index=frame_i, timestamp=timestamp)
        if events:
            fired = True

    return fired


def main():
    tp = fp = fn = tn = 0
    rows = []

    for scenario_fn, expected_accident, description in SCENARIOS:
        predicted_accident = run_scenario(scenario_fn)
        correct = predicted_accident == expected_accident

        if expected_accident and predicted_accident:
            tp += 1
            outcome = "TP"
        elif not expected_accident and predicted_accident:
            fp += 1
            outcome = "FP"
        elif expected_accident and not predicted_accident:
            fn += 1
            outcome = "FN"
        else:
            tn += 1
            outcome = "TN"

        rows.append({
            "scenario": scenario_fn.__name__,
            "description": description,
            "expected": "Accident" if expected_accident else "No accident",
            "predicted": "Accident" if predicted_accident else "No accident",
            "outcome": outcome,
            "correct": correct,
        })

    total = tp + fp + fn + tn
    accuracy = round(100 * (tp + tn) / total, 1) if total else 0.0
    precision = round(100 * tp / (tp + fp), 1) if (tp + fp) else 0.0
    recall = round(100 * tp / (tp + fn), 1) if (tp + fn) else 0.0
    f1 = round(2 * precision * recall / (precision + recall), 1) if (precision + recall) else 0.0

    results = {
        "accuracy": accuracy,
        "precision": precision,
        "recall": recall,
        "f1_score": f1,
        "confusion_matrix": {"tp": tp, "fp": fp, "fn": fn, "tn": tn},
        "sample_size": total,
        "evaluation_type": "synthetic_scenario_suite",
        "note": (
            "Controlled synthetic scenarios, not real video footage — see "
            "eval_scenarios.py docstring and docs/results-template.md for "
            "the real-video evaluation methodology and its separate results."
        ),
    }

    out_path = Path(__file__).resolve().parent.parent.parent / "docs" / "eval_results.json"
    out_path.parent.mkdir(exist_ok=True)
    out_path.write_text(json.dumps(results, indent=2))

    # Markdown table for the report
    print("\n| Scenario | Expected | Predicted | Outcome |")
    print("|---|---|---|---|")
    for r in rows:
        mark = "✅" if r["correct"] else "❌"
        print(f"| {r['description']} | {r['expected']} | {r['predicted']} | {r['outcome']} {mark} |")

    print(f"\nAccuracy: {accuracy}%  Precision: {precision}%  Recall: {recall}%  F1: {f1}%")
    print(f"Confusion matrix: TP={tp} FP={fp} FN={fn} TN={tn}  (n={total})")
    print(f"\nWrote {out_path.relative_to(out_path.parent.parent)}")


if __name__ == "__main__":
    main()
