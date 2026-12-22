# RoadGuard AI — Results

## Metric definitions (for the report's methodology section)

- **Accuracy** = (TP + TN) / (TP + TN + FP + FN) — overall fraction correct.
- **Precision** = TP / (TP + FP) — of everything flagged as an accident,
  what fraction actually was one. Low precision = too many false alarms.
- **Recall** = TP / (TP + FN) — of everything that actually was an
  accident, what fraction did the system catch. Low recall = missed
  real accidents.
- **F1 score** = harmonic mean of precision and recall — a single number
  that penalizes a system that's only good at one of the two.

For an accident-detection system, missing a real accident (low recall) is
usually worse than one extra confirm/dismiss click (lower precision) —
which is the actual design justification for keeping the confirm/cancel
human-in-the-loop step rather than trying to push precision to 100% by
making the rules much stricter (which would only increase missed events).

---

## 1. Synthetic scenario suite (worked example — these numbers are real)

Produced by `backend/tests/evaluate_rules_offline.py`, last run during
development of this project:

| Scenario | Expected | Predicted | Outcome |
|---|---|---|---|
| Head-on collision: two tracks' boxes suddenly overlap | Accident | Accident | TP ✅ |
| Sudden stop after sustained speed (rear-end style) | Accident | Accident | TP ✅ |
| Abrupt direction reversal (spin-out) | Accident | Accident | TP ✅ |
| Steady straight-line cruising | No accident | No accident | TN ✅ |
| Gradual braking approaching a red light | No accident | **Accident** | **FP ❌** |
| Gentle, gradual lane change | No accident | No accident | TN ✅ |
| Queued adjacent-lane traffic, sustained light overlap | No accident | No accident | TN ✅ |

**Accuracy: 85.7% · Precision: 75.0% · Recall: 100.0% · F1: 85.7%**
Confusion matrix: TP=3, FP=1, FN=0, TN=3 (n=7)

### Discussion (good viva material)

The one miss is informative, not embarrassing: a car braking smoothly
over ~10 frames to a near-stop triggered `sudden_speed_drop` /
`stopped_after_high_speed` because, near the end of a long gradual
deceleration, the *current* frame's speed becomes small relative to the
*recent average* speed — the rule can't currently tell "gradual, smooth
decay" apart from "sudden stop" once the sequence gets close to zero. Two
concrete fixes worth stating in the report's future-work section:

1. Compare the current frame's speed against the *immediately preceding
   frame* (first derivative / jerk) rather than a multi-frame average, so
   a smooth decay curve is recognized as smooth.
2. Add a minimum-deceleration-rate check: only flag a speed drop if the
   deceleration itself was abrupt (large change in the rate of slowing),
   not just the final speed being low.

This is exactly the kind of false positive the confirm/false-alarm UI
step (Live Monitoring page) exists to catch in practice.

---

## 2. Real video dataset (template — fill in after running `scripts/evaluate_on_labeled_videos.py`)

| Video | Ground truth | Predicted | Confidence | Outcome | Notes |
|---|---|---|---|---|---|
| _clip01.mp4_ | _Accident, 8.0–11.5s_ | | | | |
| _clip02.mp4_ | _Normal_ | | | | |
| ... | | | | | |

**Accuracy: ___% · Precision: ___% · Recall: ___% · F1: ___%**
Confusion matrix: TP=___ FP=___ FN=___ TN=___ (n=___)

Sample size used: ___ clips (___ accident, ___ normal)

### How to fill this in
1. Follow `README.md` section 4 to gather and trim 15-30 short clips.
2. Run `python backend/scripts/evaluate_on_labeled_videos.py` once to
   generate `backend/tests/eval_labels.csv`, then edit that CSV with your
   real clip filenames, labels, and (for accident clips) the ground-truth
   time window.
3. Run the script again. It prints this exact table to the terminal and
   overwrites `docs/eval_results.json`, which the Analytics page's
   evaluation panel reads live.
4. Copy the printed numbers into the table above for your report.

---

## 3. Comparing the two

Expect the real-video numbers to be lower than the synthetic suite's —
that gap is itself a legitimate, reportable finding: it quantifies how
much harder real footage (occlusion, camera shake, lighting, multiple
simultaneous tracks) is than clean synthetic motion, which is precisely
why Step 8 of this project separates "does the rule logic work at all"
(synthetic, fast, 100% reproducible) from "does the system work on real
footage" (the number that actually matters for the report's conclusion).
