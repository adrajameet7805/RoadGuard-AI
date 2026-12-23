# RoadGuard AI — Results Template

## Metric definitions (for the report's methodology section)

- **Accuracy** = (TP + TN) / (TP + TN + FP + FN) — overall fraction correct.
- **Precision** = TP / (TP + FP) — of everything flagged as an accident,
  what fraction actually was one. Low precision = too many false alarms.
- **Recall** = TP / (TP + FN) — of everything that actually was an
  accident, what fraction did the system catch. Low recall = missed
  real accidents.
- **F1 score** = harmonic mean of precision and recall — a single number
  that penalizes a system that's only good at one of the two.
- **False alarms per hour** = total alerts raised on `normal/` clips ÷ total hours of `normal/` footage — measures operator alert fatigue directly.

For an accident-detection system, missing a real accident (low recall) is
usually worse than one extra confirm/dismiss click (lower precision) —
which is the design justification for keeping the confirm/false-alarm
human-in-the-loop step (and transitioning unanswered alerts to `Unverified`)
rather than pushing precision to 100% by making rules overly strict.

---

## 1. Synthetic scenario suite (unit regression check)

Produced by `backend/tests/evaluate_rules_offline.py` against `backend/tests/eval_scenarios.py`
(note: this is a fast synthetic rule sanity check, NOT served by `/api/analytics/evaluation`):

| Scenario | Expected | Predicted | Outcome |
|---|---|---|---|
| Head-on collision: two tracks' boxes suddenly overlap | Accident | Accident | TP |
| Sudden stop after sustained speed (rear-end style) | Accident | Accident | TP |
| Abrupt direction reversal (spin-out) | Accident | Accident | TP |
| Steady straight-line cruising | No accident | No accident | TN |
| Gradual braking approaching a red light | No accident | **Accident** | **FP** |
| Gentle, gradual lane change | No accident | No accident | TN |
| Queued adjacent-lane traffic, sustained light overlap | No accident | No accident | TN |

**Accuracy: 85.7% · Precision: 75.0% · Recall: 100.0% · F1: 85.7%**
Confusion matrix: TP=3, FP=1, FN=0, TN=3 (n=7)

---

## 2. Real labelled video dataset (`backend/evaluate.py`)

Run `backend/evaluate.py` against a labelled folder containing `accident/` and `normal/` clips:

```bash
cd backend
python evaluate.py --dataset-dir ../data/eval_dataset --dataset-name "Your-Dataset-Name"
```

This writes `data/evaluation/latest.json` (read live by **Overview** and **Analytics**). Fill in the tables below from its terminal output:

### Per-clip results

| Clip | Folder (`accident` / `normal`) | Alerts raised | Duration (s) | Outcome (`TP`/`FP`/`FN`/`TN`) | Notes |
|---|---|---|---|---|---|
| _clip01.mp4_ | _accident_ | | | | |
| _clip02.mp4_ | _normal_ | | | | |
| ... | | | | | |

### Summary metrics & comparison

| Configuration | Dataset | Accuracy | Precision | Recall | F1 Score | False Alarms / hr | Confusion Matrix (`TP / FP / FN / TN`) |
|---|---|---|---|---|---|---|---|
| **Rules only** (`yolov8n.pt` + multi-signal rules) | _Name (n=___)_ | ___% | ___% | ___% | ___% | ___ /hr | `TP=__ FP=__ FN=__ TN=__` |
| **Rules + fine-tuned model** (`--fine-tuned-model`) | _Name (n=___)_ | _Not available (unless trained)_ | | | | | |

> If you have not trained a fine-tuned model yet, leave the second row as **"Not available"** and cite the Roboflow Universe / Kaggle training workflow printed by `evaluate.py`.

---

## 3. Discussion points for the report

1. **Gap between synthetic scenarios and real footage:** Real dashcam/CCTV clips introduce camera shake, lighting changes, occlusion, and partial detections—quantifying the drop between synthetic sanity tests and real footage is an honest, strong academic finding.
2. **Gradual braking false positive:** Explain how `MIN_SPEED_FOR_DROP_PX` and requiring `>= 2` agreeing signals for `N=8` frames in `MultiSignalDetector` mitigate single-rule braking triggers, and propose jerk (acceleration derivative) filtering as future work.
