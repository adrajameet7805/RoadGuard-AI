"""
evaluate_on_labeled_videos.py — the REAL evaluation methodology: runs the
full detection pipeline (YOLOv8 + tracker + rule engine) against actual
hand-labeled video clips and computes accuracy/precision/recall/F1/a
confusion matrix from real footage.

This is the evaluation your project report should ultimately report —
backend/tests/evaluate_rules_offline.py (the synthetic scenario suite) is
a fast sanity check / regression test for the rule logic itself, not a
substitute for this.

--------------------------------------------------------------------------
SETUP
--------------------------------------------------------------------------
1. Gather a labeled sample set. Reasonable for a college project: 15-30
   short clips (10-30s each), a mix of:
     - clips that contain a real accident/collision/near-miss
     - clips of ordinary driving with NO accident (negative controls —
       just as important as the positive examples, since these are what
       catch false positives)
   Kaggle's accident-detection datasets conveniently come pre-split this
   way; see README.md section 4 for sources.

2. Place the clips in data/sample_videos/ (or anywhere — the CSV below
   just needs a path to each file).

3. Create backend/tests/eval_labels.csv (a template is written next to
   this script the first time you run it, if missing) with one row per
   video:

     video_file,label,accident_start_s,accident_end_s,notes
     clip01.mp4,accident,8.0,11.5,rear-end collision at intersection
     clip02.mp4,normal,,,steady highway driving
     ...

   accident_start_s/accident_end_s define the ground-truth time window
   (in seconds into the clip) where the real accident occurs. Leave them
   blank for "normal" (negative) clips.

--------------------------------------------------------------------------
METHODOLOGY (clip-level evaluation, time-window matching)
--------------------------------------------------------------------------
For each "accident" clip: if the pipeline raises ANY incident whose
video_timestamp_seconds falls inside [start - TOLERANCE, end + TOLERANCE],
that clip counts as a True Positive (the system correctly found and
roughly localized the real accident). If it raises zero incidents in that
window, it's a False Negative, even if it raised incidents elsewhere in
the clip (those are tallied separately as "spurious_incidents" in the
report, not folded into the main confusion matrix, which stays at one
verdict per clip to keep the metric simple and explainable for a viva).

For each "normal" clip: any incident at all is a False Positive; zero
incidents is a True Negative.

Run with (from backend/, with the venv active):
    python scripts/evaluate_on_labeled_videos.py
--------------------------------------------------------------------------
"""

import csv
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.config import SAMPLE_VIDEOS_DIR
from app.detection.video_processor import VideoProcessor, ProcessedIncident

TOLERANCE_SECONDS = 3.0

LABELS_CSV = Path(__file__).resolve().parent.parent / "tests" / "eval_labels.csv"
RESULTS_JSON = Path(__file__).resolve().parent.parent.parent / "docs" / "eval_results.json"


def write_template_if_missing():
    if LABELS_CSV.exists():
        return
    LABELS_CSV.parent.mkdir(exist_ok=True)
    with LABELS_CSV.open("w", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(["video_file", "label", "accident_start_s", "accident_end_s", "notes"])
        writer.writerow(["example_accident_clip.mp4", "accident", "8.0", "11.5", "REPLACE with your real clips"])
        writer.writerow(["example_normal_clip.mp4", "normal", "", "", "REPLACE with your real clips"])
    print(f"No labels file found — wrote a template to {LABELS_CSV}. Fill it in with real clips and re-run.")


def evaluate_clip(video_path: Path, label: str, start_s, end_s):
    incidents: list[ProcessedIncident] = []

    def on_incident(processed: ProcessedIncident):
        if processed.clip_path is None:  # the "incident just fired" callback, not the later clip-ready one
            incidents.append(processed)

    processor = VideoProcessor(sensitivity=1.0)
    processor.process_video(str(video_path), on_incident=on_incident)

    predicted_timestamps = [p.event.timestamp for p in incidents]

    if label == "accident":
        window_start = float(start_s) - TOLERANCE_SECONDS
        window_end = float(end_s) + TOLERANCE_SECONDS
        matched = any(window_start <= ts <= window_end for ts in predicted_timestamps)
        spurious = [ts for ts in predicted_timestamps if not (window_start <= ts <= window_end)]
        outcome = "TP" if matched else "FN"
        return outcome, len(spurious)
    else:
        outcome = "FP" if predicted_timestamps else "TN"
        return outcome, 0


def main():
    write_template_if_missing()
    if not LABELS_CSV.exists():
        return

    with LABELS_CSV.open() as f:
        rows = list(csv.DictReader(f))

    if not rows or rows[0]["video_file"].startswith("example_"):
        print("eval_labels.csv still contains only the template rows — add your real labeled clips first.")
        return

    tp = fp = fn = tn = 0
    total_spurious = 0
    results_table = []

    for row in rows:
        video_path = SAMPLE_VIDEOS_DIR / row["video_file"]
        if not video_path.exists():
            print(f"WARNING: {video_path} not found, skipping.")
            continue

        outcome, spurious_count = evaluate_clip(video_path, row["label"], row.get("accident_start_s"), row.get("accident_end_s"))
        total_spurious += spurious_count

        if outcome == "TP": tp += 1
        elif outcome == "FP": fp += 1
        elif outcome == "FN": fn += 1
        else: tn += 1

        results_table.append({"video": row["video_file"], "label": row["label"], "outcome": outcome, "notes": row.get("notes", "")})
        print(f"{row['video_file']}: {outcome}" + (f" ({spurious_count} spurious incident(s) elsewhere in clip)" if spurious_count else ""))

    total = tp + fp + fn + tn
    if total == 0:
        print("No videos evaluated — check eval_labels.csv paths.")
        return

    accuracy = round(100 * (tp + tn) / total, 1)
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
        "evaluation_type": "real_video_dataset",
        "spurious_incidents_outside_window": total_spurious,
        "note": f"Clip-level evaluation with a {TOLERANCE_SECONDS}s matching tolerance. See script docstring for methodology.",
    }

    RESULTS_JSON.write_text(json.dumps(results, indent=2))
    print(f"\nAccuracy: {accuracy}%  Precision: {precision}%  Recall: {recall}%  F1: {f1}%")
    print(f"Confusion matrix: TP={tp} FP={fp} FN={fn} TN={tn}  (n={total})")
    print(f"Wrote real-video evaluation results to {RESULTS_JSON}")


if __name__ == "__main__":
    main()
