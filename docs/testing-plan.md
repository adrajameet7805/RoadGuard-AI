# RoadGuard AI — Testing Plan

Four levels, from fastest/cheapest to most realistic. All four are part of
a complete testing story for the project report; none substitutes for
another.

## 1. Unit tests — rule engine logic

**What**: `backend/tests/test_accident_rules.py`, run with `pytest tests/ -v`.
**Needs**: just Python + the repo. No video, no model, no GPU.
**Covers**: IoU math, each of the four rules firing/not-firing on
hand-built track histories, and that sensitivity scaling is monotonic.
**Status**: 6/6 passing (verified while building this project — one test
genuinely failed on first write due to a bug in the test's own synthetic
data, which is exactly the kind of thing this test layer exists to catch
early and cheaply).

This is the layer to extend first if you add or change a rule: write the
scenario as a `Track`, assert on `engine.evaluate_frame(...)`.

## 2. Synthetic scenario evaluation — accuracy/precision/recall/F1

**What**: `backend/tests/evaluate_rules_offline.py`, run with
`python tests/evaluate_rules_offline.py`.
**Needs**: just Python + the repo.
**Covers**: a labeled set of 7 hand-built scenarios (3 should-trigger, 4
should-not) in `tests/eval_scenarios.py`, replayed frame-by-frame through
a fresh `AccidentRuleEngine` exactly as `video_processor.py` would for a
real video, producing a real confusion matrix.
**Result when last run**: Accuracy 85.7%, Precision 75.0%, Recall 100.0%,
F1 85.7% (TP=3, FP=1, FN=0, TN=3). The one false positive (gradual
braking, mislabeled as an accident) is a genuine, informative finding —
see `docs/results-template.md` for the discussion.
**What this is NOT**: a measure of real-world accuracy. Synthetic
scenarios are clean by construction; real footage has occlusion, camera
shake, and far more ambiguous motion. Use this layer as a fast regression
check when tuning thresholds in `config.py`, not as your headline number.

## 3. Real video evaluation — the number that belongs in your report

**What**: `backend/scripts/evaluate_on_labeled_videos.py`.
**Needs**: `ultralytics`/`torch` installed, and a labeled sample of real
video clips (see `README.md` section 4 for free sources; 15-30 short
clips, mixing real accidents and ordinary driving, is a reasonable scope
for a college project).
**Covers**: the full pipeline (YOLOv8 + tracker + rule engine) against
real footage, clip-level TP/FP/FN/TN with a time-window tolerance for
localizing the real accident moment. Full methodology is documented in
the script's own docstring.
**Status**: not run as part of building this project (the sandbox this
was built in has no real labeled video dataset and intentionally doesn't
install the multi-GB PyTorch/Ultralytics stack just to prove it runs —
every line of this script was still written, type-checked, and reviewed
against the exact same `VideoProcessor` API used by the live backend).
This is the script you run yourself with your own labeled clips before
submitting your report, and its output directly populates the Analytics
page's evaluation panel (`docs/eval_results.json`).

## 4. Manual UI / integration smoke test

A short checklist to run through after any frontend or backend change,
or before a demo:

- [ ] `GET /api/health` returns `{"status": "ok"}`
- [ ] Upload a clip on `/upload` → redirected to `/live?job=...` with a
      visible progress bar and streaming annotated frames
- [ ] An alert popup appears (with sound) for at least one detected event;
      Confirm and False alarm buttons both update the incident status
- [ ] `/incidents` shows the new incident; filters (severity, status,
      search) and pagination all narrow the list correctly; CSV and PDF
      export buttons download a non-empty file
- [ ] The detail drawer shows the snapshot, the clip (once ready), the
      confidence bar, and the triggered-rules list
- [ ] `/dashboard` KPI cards, severity donut, and timeline chart update
      to reflect the new incident
- [ ] `/map` shows a marker at the picked location (if one was set); the
      heatmap toggle works
- [ ] `/analytics` peak-hours chart and hotspot list render without
      errors; the evaluation panel shows real numbers once
      `eval_results.json` exists, and an honest "not available" message
      before that
- [ ] `/settings` sensitivity slider and Telegram toggle persist after a
      page reload (i.e. actually round-trip through the backend)
- [ ] Dark/light toggle works and persists across a reload
- [ ] Keyboard-only navigation reaches every interactive control; a
      screen reader announces modal/drawer open and close

### Responsive / accessibility spot-checks
- [ ] Resize to a phone width (375px) — sidebar collapses, no horizontal
      scroll on any page, tables scroll within their own container
- [ ] Run the production build through Lighthouse (`npm run build && npm run preview`,
      then audit `http://localhost:4173/`) — target 95+ across all four
      categories, per the Step 6 performance checklist

## What this project deliberately does NOT test

Being honest about scope for a final-year project:

- **Concurrent/multi-user load.** Job state (`app/jobs.py`) is in-process
  and in-memory; this is a single-operator demo tool, not a
  production multi-tenant service, and wasn't load-tested as one.
- **Security/auth.** There is no login system — anyone who can reach the
  API can see and manage incidents. Fine for a local/demo deployment;
  would need addressing before any real production use.
- **Long-running stability** (memory leaks over many hours of continuous
  processing) — not profiled.
