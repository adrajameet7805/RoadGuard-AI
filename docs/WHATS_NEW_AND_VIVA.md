# RoadGuard AI — What's New & Viva Q&A Reference

## What's New (Capabilities Added Beyond the Core Baseline)

Every capability below is gated by an environment feature flag (`ROADGUARD_FLAG_*`, all **OFF by default**) so baseline behaviour remains deterministic and unchanged until explicitly opted in:

1. **Feature Flag Infrastructure & Frame Inspection (`ROADGUARD_FLAG_INSPECT_MODE`)**
   - Records per-frame normalized speeds, pairwise IoUs, rule candidates, and cooldown blocks during video analysis, with a baseline benchmark (`backend/scripts/benchmark.py`).
2. **Probable Cause Classification (`ROADGUARD_FLAG_PROBABLE_CAUSE`)**
   - Deterministic lookup table (`backend/app/detection/causes.py`) mapping active detection rule combinations to likely collision patterns (rear-end/sudden-deceleration, high-speed stop, side-impact/deflection, swerve/spin-out) with multi-cause support and an explicit `"Undetermined"` fallback when no combination matches.
3. **Near-Miss Detection (`ROADGUARD_FLAG_NEAR_MISS`)**
   - Captures sub-accident close calls in a configurable score band using separate persistence/cooldown tracking. Near-misses are flagged visually, **never counted in confirmed accident totals**, and **never trigger Telegram or Discord alerts**.
4. **DBSCAN Spatial Hotspots (`ROADGUARD_FLAG_DBSCAN_CLUSTERING`)**
   - Haversine distance in meters (`eps_meters`) and configurable `min_samples` on real incident coordinates (`not_on_map` remains excluded), listing spatial noise separately, excluding near-misses by default unless toggled, and falling back to grid clustering when incident counts are below minimum threshold.
5. **Discord Webhook Alerts (`ROADGUARD_FLAG_DISCORD_ALERTS`)**
   - Independent notification channel alongside Telegram using a queued background sender with timeout, retry, `429` rate-limit backoff handling, real test buttons in Settings, and masked secrets never logged or exposed to the frontend.
6. **Dual-Detector Support (`ROADGUARD_FLAG_DUAL_DETECTOR`)**
   - Optionally loads fine-tuned YOLO weights alongside base `yolov8n.pt` when the `.pt` file exists, displays blended confidence alongside primary confidence, and falls back cleanly on missing or corrupt weights.
7. **Offline Training & Dataset Hygiene Pipeline (`/training/`)**
   - License-documented dataset preparation (`prepare_dataset.py`), perceptual/exact hash zero-overlap enforcement (`check_no_overlap.py`), config-driven YOLO training (`train.py`), held-out test set evaluation (`evaluate_model.py`), Colab/Kaggle GPU notebook, and an honest CPU smoke-test pipeline.
8. **Per-Camera Speed Calibration (`ROADGUARD_FLAG_SPEED_CALIBRATION`)**
   - Supports 2-point distance scaling and optional 4-point homography calibration per camera. Outputs estimated km/h with error bounds and the explicit label `"Estimated speed (+/- error), valid near the calibrated area only"`. Invalid geometries are rejected and uncalibrated cameras stay untouched.
9. **ANPR with Privacy Controls (`ROADGUARD_FLAG_ANPR_PRIVACY`)**
   - Runs strictly on **confirmed** incidents (never pending or near-miss), validates and normalizes Indian plate formats with confidence cutoff and `"Not available"` fallback, supports instant disable/purge + configurable retention auto-purge + masked CSV/PDF exports + action-history audit logs, and keeps plates out of external alerts by default.
10. **Per-Mode Evaluation & Cloud Deployment Support**
    - `backend/evaluate.py` reports per-mode accuracy/precision/recall/F1 across `rules_only`, `rules_plus_near_miss`, and optional `rules_plus_finetuned` on `--split` held-out clip sets.
    - Cross-origin `VITE_API_BASE_URL`, `frontend/vercel.json`, `CORS_ORIGINS`, `DATABASE_URL`, `.env.example`, and CPU `backend/Dockerfile` enable free Vercel + Hugging Face Spaces (or laptop + Cloudflare Tunnel) deployment.

---

## Viva Q&A (Architecture, Trade-offs & Honest Limitations)

1. **Q: Why keep all 9 new capabilities behind OFF-by-default environment flags instead of turning everything on?**
   **A:** Turning on extra detectors, OCR, auth gates, or near-miss logging alters runtime latency, access requirements, and detection behavior. Keeping every `ROADGUARD_FLAG_*` flag OFF by default guarantees reproducible baseline metrics and allows testing or enabling each module independently.

2. **Q: How is "confidence" computed, and is it a statistical probability?**
   **A:** It is **not** a calibrated probability. It is a deterministic weighted sum of the four named rules (`collision_overlap`: 45, `sudden_speed_drop`: 25, `stopped_after_high_speed`: 25, `abrupt_direction_change`: 15, clamped to 100), gated by persistence across consecutive frames and location/track cooldown. Severity maps cleanly to Low (0–44), Medium (45–74), and High (75–100).

3. **Q: Why separate Near-Misses from Confirmed Incidents and exclude them from alerts?**
   **A:** Near-misses intentionally capture lower-score close calls so traffic planners can spot dangerous intersections without causing operator alert fatigue or inflating accident counts. Alert channels (Telegram/Discord) and confirmed incident metrics stay strictly scoped to confirmed crashes.

4. **Q: Why does RoadGuard AI warn `"Estimated speed (+/- error), valid near the calibrated area only"`?**
   **A:** Perspective projection from a 2D monocular CCTV image to ground-plane meters suffers lens distortion, height-parallax error, and extrapolates poorly outside the reference points. Both 2-point scaling and 4-point planar homography are accurate only near the calibrated road patch on a static camera.

5. **Q: Why run ANPR only on confirmed incidents, and how is privacy enforced?**
   **A:** Running plate OCR on unverified or false-alarm clips unnecessarily captures bystander vehicles. By running ANPR only after human confirmation, stripping plates from alerts by default, masking exports, supporting manual purge and retention auto-purge, and logging ANPR/purge events in Action History, operator accountability and data minimization are preserved.

6. **Q: Why not train the fine-tuned accident YOLO model inside the live app on a laptop CPU?**
   **A:** Multi-epoch YOLO backpropagation on CPU is orders of magnitude slower than GPU training and risks stalling live inference. Training lives in an isolated `/training/` pipeline designed for free Google Colab / Kaggle GPUs, producing a `best.pt` file that `dual_detector` loads only if valid on disk.

7. **Q: How do you prevent data leakage when combining multiple public accident datasets?**
   **A:** Public Roboflow/Kaggle splits often leak augmented duplicates or adjacent frames from the same video clip across train and test sets. `/training/prepare_dataset.py` pools raw images, deduplicates by exact file hash and perceptual hash, keeps same-source frames grouped together before splitting, and `/training/check_no_overlap.py` asserts zero cross-split hash overlap.

8. **Q: What happens if you deploy to Vercel + Hugging Face Spaces without an external database?**
   **A:** Vercel hosts only the stateless React SPA (`VITE_API_BASE_URL` pointing to the backend). Hugging Face Spaces free CPU containers reset ephemeral disk on rebuild or sleep unless `DATABASE_URL` points to external PostgreSQL; for zero-reset local persistence, the laptop + Cloudflare Tunnel fallback keeps SQLite and evidence clips on disk while exposing HTTPS/WSS safely.
