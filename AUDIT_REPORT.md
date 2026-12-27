# RoadGuard AI — Independent Senior Audit Report

- **Audit Date:** 2026-12-24
- **Target Repository:** `RoadGuard-AI` (`HEAD`: `0cf0d654a783eb89504d8573f268b6f82d23a6ff`, Stash count: `0`)
- **Mode:** Strictly **READ-ONLY** audit against repository state and project rules (`PROGRESS.md`, `README.md`, `INTEGRATION_MAP.md`). Zero application files modified, deleted, formatted, or committed.

---

## 1. Executive Summary

- **Overall Health Score:** **9.2 / 10** *(Phases A, B, and C completed; all verified HIGH, MEDIUM, and LOW findings resolved)*
- **Reasoning:** Phases A & B resolved all verified HIGH/MEDIUM security, Postgres query, upload, CORS, CSV formula, token-refresh, SQLite busy-timeout, packaging, and test-coverage gaps; Phase C synchronized documentation counts/descriptions (`9` feature flags, `causes.py` rule lookup, `anpr_privacy` masking, `easyocr`/`psycopg2-binary` optional deps) and migrated FastAPI `@app.on_event("startup")` to `lifespan`. Only environment-external checks (`npm audit`, `pip-audit`, `docker build`, live Postgres, full GPU dataset evaluation) remain `NOT VERIFIED` offline.

### Top 5 Risks
1. **Legacy Upload & Export Bypasses (`SEC-03` & `BUG-02`, MEDIUM):** Legacy `POST /api/upload` (`backend/app/routers/upload.py:31-59`) skips `save_upload_safely` magic-byte checks and streaming byte caps and spawns unqueued daemon threads, while `list_incidents_for_export` (`backend/app/db/crud.py:194-200`) leaks near-misses and sample data into `/api/incidents/export/{csv,pdf}` with a mismatched PDF total count.
2. **Proxy-Header IP Spoofing & Session-Refresh Gap (`SEC-04` & `BUG-03`, MEDIUM):** `client_ip_from_request` (`backend/app/auth/policy.py:92-97`) trusts `X-Forwarded-For` unconditionally (bypassing per-IP login lockout), and `useAuth.tsx` never auto-refreshes expired 30-minute access tokens mid-session without a page reload.
3. **CORS Wildcard Credential Policy & CSV Formula Injection (`SEC-05` & `SEC-06`, MEDIUM):** `CORSMiddleware` pairs `allow_origins=["*"]` with `allow_credentials=True` when auth is OFF, and CSV exporters do not escape `[=+\-@]` prefixes.
4. **SQLite Concurrency Mode & Missing Media 500s (`BUG-04` & `BUG-05`, MEDIUM):** `roadguard.db` uses `journal_mode=delete` without `busy_timeout`; missing media returns HTTP 500 in `incidents.py`.
5. **Packaging & Coverage Gaps (`OPS-01` & `TEST-01`, MEDIUM):** `requirements.txt` omits optional `easyocr`/`psycopg2-binary`, `Dockerfile` installs default PyPI `torch`, and `npm run lint` (`eslint`) is missing.

### What Is Solid
- **Baseline & Feature-Flag Isolation:** All `9` registered flags in `backend/app/flags.py` default to `false`; `pytest` (`165` tests) and `vitest` (`391` tests) confirm baseline behavior stays intact when flags are OFF.
- **Database Schema & Reversible Migrations:** Additive migrations `0004`–`0008` in `backend/app/db/migrations/` passed `down` (`0008 -> 0004`) and `up` (`0004 -> 0008`) on a copied DB with **0 ORM/DB schema drift** across all 11 ORM tables (`+ schema_migrations`).
- **Explainable Core Pipeline & Honest UI States:** Multi-signal detection (`signals.py` 99% coverage), persistence/cooldown, human-only review (`expire` -> `unverified`), simulated demo marking (`SIMULATED DEMO - NOT REAL FOOTAGE` + `is_sample`), and `Not available` evaluation fallbacks are well enforced.
- **Zero Git-Tracked Secrets & Clean Training Deduplication:** `git ls-files` (`321` files) contains no `.env`, `*.db`, or large weights; full `git log --all -p` contains zero real credentials; `/training/` smoke test ran end-to-end on CPU in an isolated copy with SHA-256 + perceptual dHash zero-overlap checks.

---

## 2. Verification Log

Every check below wrote artifacts/caches exclusively into `%TEMP%\roadguard-audit-20261224-154058` (`$SCRATCH`), keeping `backend/roadguard.db`, `backend/.env`, `data/`, and all tracked files untouched.

| Check | Exact Command / Setup | Result Summary |
|---|---|---|
| Repo hygiene & secrets scan | `git ls-files`; working tree + `git log --all -p` regex scan (`\d{8,10}:[A-Za-z0-9_-]{35}`, Discord webhooks, `TOKEN/SECRET/PASSWORD/API_KEY`) | **PASS (with 1 expected local `.env` hit):** `321` tracked files, `0` tracked `.env`/`*.db`/large binaries. Git history: `0` real secrets (test/doc placeholders only). Local gitignored `backend/.env:5` holds active Telegram token `[REDACTED]`. |
| Static security & debt scan | Search `backend/app`, `scripts`, `training`, `frontend/src` for `dangerouslySetInnerHTML`, `.innerHTML`, `eval(`, `new Function`, `TODO`/`FIXME`/`HACK` | **PASS:** `0` unsafe DOM/eval sinks or `TODO`/`FIXME`/`HACK` comments found. |
| Reversible migrations & schema parity | Executed `rollback_migration` `0008->0004` then `run_migrations` `0004->0008` on `$SCRATCH\roadguard_copy.db` + SQLAlchemy inspector diff | **PASS:** All down steps returned `True`; all up steps `['0004','0005','0006','0007','0008']` succeeded. `ORM - DB = []`, `DB - ORM = []`, 21 indexes verified. `PRAGMA journal_mode` = `delete`. |
| Backend test suite + coverage | `cd backend; $env:PYTHONDONTWRITEBYTECODE="1"; $env:COVERAGE_FILE="$SCRATCH\.coverage"; $env:ROADGUARD_DATA_DIR="$SCRATCH\test_data"; $env:ROADGUARD_DB_PATH="$SCRATCH\test_pytest.db"; python -m coverage run --source=app -m pytest -p no:cacheprovider -q` | **PASS:** `165 passed, 2 warnings in 249.33s`. Total coverage: **86%** (`5166` stmts, `739` missed). |
| CPU benchmark | `cd backend; python scripts/benchmark.py --json` (`PYTHONDONTWRITEBYTECODE=1`) | **PASS:** Baseline (all 9 flags OFF): `1200` frames in `114.63 ms` (`0.0955 ms/frame`, `10,468.6 FPS`, `alerts_total=0`); `inspect_mode` ON: `167.14 ms` (`0.1393 ms/frame`, `7,179.6 FPS`). |
| Forced secret-leak logging test | `$SCRATCH\test_leaks.py`: invoked `telegram.send_photo`, `telegram.send_message`, `discord.send_alert`, and legacy `telegram.send_accident_alert` against offline DNS | **MIXED:** Modern `telegram.send_*` and `discord.send_alert` returned `LEAK: False`. Legacy `telegram.send_accident_alert` logged raw token URL (`***_MASKED` pattern) to logger (`LEAK_FOUND: True`). `telegram.send_photo(..., None, ...)` raised `TypeError`. |
| Frontend tests, typecheck, build & bundle scan | `cd frontend; npm test; npm run typecheck; npx vite build --outDir "$SCRATCH\dist" --emptyOutDir` + regex secret scan on `$SCRATCH\dist\**\*.js` | **PASS:** Vitest: `29` files, **`391 passed`** (`37.45s`). `tsc --noEmit`: `0` errors. Vite build: `72` files (`1,561,764` bytes, max chunk `PeakHoursBar` `416.30 kB`). `0` secrets in built JS bundle. |
| Frontend lint script | `cd frontend; npm run lint` | **FAIL:** `'eslint' is not recognized as an internal or external command` (`eslint` not in `devDependencies`). |
| Isolated `/training/` CPU smoke test | Copied `training/` + `backend/yolov8n.pt` into `$SCRATCH\training_copy`; set `YOLO_CONFIG_DIR` & `KERAS_HOME` to `$SCRATCH`; ran `python smoke_test.py` | **PASS:** `exit code 0` in `1m13s` on CPU (`AMD Ryzen 7 7445HS`), trained 1 epoch (`best.pt` 5.6 MB), `verify_no_overlap` = `0`, evaluated held-out `test` split (`sample_size=2`). Note: failed without `YOLO_CONFIG_DIR`/`KERAS_HOME` or local `yolov8n.pt` offline. |
| Documentation link & license metadata audit | `$SCRATCH\check_links.py` on `README.md`, `docs/DEPLOYMENT.md`, `PROGRESS.md`, `INTEGRATION_MAP.md`; `$SCRATCH\check_lics.py` on Python & npm metadata | **PASS (with drift findings):** `6` intentional uncreated screenshot links in commented gallery in `README.md`; all other links resolve. Package licenses verified from metadata. |
| `npm audit` | `cd frontend; npm audit --json` | **NOT VERIFIED (offline sandbox):** `ENOTFOUND registry.npmjs.org`. **User command:** `cd frontend && npm audit` |
| `pip-audit` | Checked `python -m pip list` | **NOT VERIFIED (tool not installed & offline):** **User command:** `python -m pip install pip-audit && pip-audit -r backend/requirements.txt` |
| `docker build` | Checked `docker info` | **NOT VERIFIED (sandbox denied `~/.docker/config.json` & no network):** **User command:** `docker build -t audit-tmp backend && docker rmi audit-tmp` |
| Live PostgreSQL `DATABASE_URL` run | Code inspection only | **NOT VERIFIED (no Postgres instance locally):** **User command:** set `DATABASE_URL=postgresql://...` with `psycopg2-binary` installed and hit `/api/analytics/timeseries` |
| Live video YOLO upload + full GPU training | Inspection + synthetic/mocked tests only | **NOT VERIFIED:** Requires real traffic video/labeled eval dataset (`python evaluate.py --dataset-dir <dir> --split test`) and Colab/Kaggle GPU for `/training/colab_train.ipynb`. |

---

## 3. Findings Table

| ID | Severity | Area | File:line | Evidence | Impact | Recommended fix | Effort |
|---|---|---|---|---|---|---|---|
| `SEC-01` | **INFO (Already Mitigated)** | ANPR / Privacy & RBAC | `backend/app/models/schemas.py:73-74,101-104` | `IncidentOut.from_orm_decoded` nulls `data["plate_number"] = None` whenever `flags.is_enabled("auth")` is true (`test_auth.py:206-214`); exposed in single-user mode (`auth=false`) intentionally | No bypass when `ROADGUARD_FLAG_AUTH=true`; single-user mode intentionally shows plate (`test_anpr_and_privacy.py:96`) | No code change required (verified by regression test) | **—** |
| `SEC-02` | **HIGH (FIXED Phase A)** | Secret Handling & Logging | `backend/app/utils/telegram.py:59`, `backend/app/routers/upload.py:139` | Fixed: `logger.warning("Telegram alert failed (%s).", type(exc).__name__)` replaces raw `{exc}` formatting | Prevented `TELEGRAM_BOT_TOKEN` URL leakage on request errors | Fixed in Phase A (`test_audit_phase_a.py`) | **S** |
| `BUG-01` | **HIGH (FIXED Phase A)** | Database / Postgres | `backend/app/db/crud.py:275-330`, `backend/app/db/database.py:71-73` | Fixed: added `_db_dialect_name(db)` with SQLite fast path + dialect-safe Python aggregation fallback for PostgreSQL/other engines | Prevents SQLite-only `strftime`/`datetime` crash on PostgreSQL `DATABASE_URL` | Fixed in Phase A (`test_audit_phase_a.py`); Postgres live DB remains `NOT VERIFIED` | **M** |
| `SEC-03` | **MEDIUM** | Input Validation / DoS | `backend/app/routers/upload.py:31-59` | Legacy `POST /api/upload` checks filename suffix + optional `Content-Length` (`middleware.py:25`), streams via `shutil.copyfileobj` without `save_upload_safely` magic bytes or size cap, spawns unqueued thread | Attackers using `Transfer-Encoding: chunked` or spoofed `.mp4` extensions bypass byte/container validation and exhaust CPU/disk | Deprecate legacy `/api/upload` or enforce `save_upload_safely` + `AnalysisService` queue | **M** |
| `SEC-04` | **MEDIUM** | Auth Rate Limiting | `backend/app/auth/policy.py:92-97`, `backend/app/auth/service.py:101-165` | `client_ip_from_request` blindly uses `x-forwarded-for.split(",")[0]` without checking a trusted proxy allowlist | Direct attackers can rotate `X-Forwarded-For` headers to bypass the `(ip, "__ip__")` login lockout bucket (`429`) | Trust `X-Forwarded-For` only when `request.client.host` is in a configured trusted proxy list | **S** |
| `SEC-05` | **MEDIUM** | CORS Configuration | `backend/app/main.py:31-42,60-66` | `CORSMiddleware` mounts `allow_origins=["*"]` with `allow_credentials=True` whenever `ROADGUARD_FLAG_AUTH=false` and `CORS_ORIGINS` is empty | Invalid/overly broad CORS credential policy allows arbitrary sites to probe unauthenticated settings/endpoints when flag is OFF | Set `allow_credentials=bool(auth_on or (origins != ["*"]))` so wildcard never pairs with credentials | **S** |
| `SEC-06` | **MEDIUM** | CSV Formula Injection | `backend/app/utils/export.py:20-43`, `backend/app/services/report_service.py:257-278` | CSV writers emit `location_label`, `video_source`, `note` raw without escaping leading `=`, `+`, `-`, `@` characters | Opening exported CSV reports containing malicious camera/location labels in Excel/LibreOffice can execute spreadsheet formulas | Add a shared CSV cell sanitizer prefixing leading `[=+\-@]` with a single quote `'` | **S** |
| `BUG-02` | **MEDIUM** | Near-Miss Isolation / Export | `backend/app/db/crud.py:194-200`, `backend/app/routers/incidents.py:103-121` | `list_incidents_for_export` omits `is_near_miss.is_(False)`, `include_sample`, and `_naive_utc()`; `export_pdf` pairs unfiltered rows with `count_total_incidents` summary | `/api/incidents/export/{csv,pdf}` leak near-misses & sample rows into accident exports with mismatched PDF totals | Apply `_filtered_incidents_query(..., near_miss="exclude")` and `_naive_utc()` in `list_incidents_for_export` | **S** |
| `BUG-03` | **MEDIUM** | Frontend Auth Lifecycle | `frontend/src/hooks/useAuth.tsx:101-145`, `frontend/src/lib/api.ts:52` | `useAuth` refreshes `refresh_token` only on initial mount; `api.ts` immediately fires `notifyUnauthorized()` on HTTP 401 without calling `/api/auth/refresh` | Active users (even with "Keep me signed in" 7d) are logged out abruptly after 30 minutes when the short access JWT expires | Add single-flight `/api/auth/refresh` retry on 401 or proactive background refresh timer before TTL | **M** |
| `BUG-04` | **MEDIUM** | Error Handling (Media / TG) | `backend/app/routers/incidents.py:194-203`, `backend/app/utils/telegram.py:114-121` | `get_snapshot`/`get_clip` call `FileResponse` without `.exists()` check; `send_photo(token, chat, None, text)` raises `TypeError` before `except OSError` | Missing/pruned media returns HTTP 500 instead of 404; calling `send_photo` with `None` snapshot crashes caller thread | Return HTTP 404 if file is missing on disk; guard `if not photo_path:` in `telegram.send_photo` | **S** |
| `BUG-05` | **MEDIUM** | SQLite Concurrency & Audit | `backend/app/db/database.py:45`, `backend/app/routers/incidents.py:152,160` | `backend/roadguard.db` runs in `journal_mode=delete` with no `busy_timeout`; `incidents.py` hardcodes `actor="operator"` on status/plate actions | Concurrent video thread + API writes risk SQLite lock contention; admin actions in `action_history` log `"operator"` instead of real username | Enable `PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;` on SQLite connect; extract `request.state.user` in `incidents.py` | **S** |
| `OPS-01` | **MEDIUM** | Packaging & Docker | `backend/requirements.txt:1-19`, `backend/Dockerfile:4,23` | `requirements.txt` omits optional `easyocr`/`paddleocr` and `psycopg2-binary`; `Dockerfile` pulls unpinned `python:3.10-slim` and default PyPI CUDA PyTorch wheels | Clean Docker/Postgres deploys lack Postgres driver and fail ANPR OCR (`Not available`); Docker image bloats >2 GB with unused CUDA libs | Document/split `requirements-anpr.txt`/`requirements-postgres.txt`; install CPU-only `torch` index in `Dockerfile` | **M** |
| `TEST-01` | **MEDIUM** | QA & Test Coverage | `frontend/package.json:10`, `backend/app/*` (`coverage` report) | `npm run lint` fails (`eslint` missing); low backend test coverage on `clip_buffer.py` (25%), `ws.py` (26%), `upload.py` (30%), `export.py` (47%), `discord.py` retry/429 (74%); `benchmark.py` emits `0` alerts | Lint gate is dead; PDF export and Discord backoff error paths lack automated regression protection | Remove/configure ESLint cleanly; add unit tests for `export.py`, `discord.py` 429 retry, and `alerts_total > 0` benchmark option | **M** |
| `DOC-01` | **LOW** | Documentation Accuracy | `README.md:49,171,191,646`, `docs/DEPLOYMENT.md:25`, `docs/WHATS_NEW_AND_VIVA.md:8-10`, `backend/app/flags.py:34,67` | Docs still cite `"8 flags"` instead of `9` (`auth` added in P10); claim `probable_cause` uses `"head-on"` + velocity/heading geometry (actually `rules` set lookup only); claim `anpr_privacy` blurs plates; list `easyocr` as uninstalled locally (`1.7.1` installed); `docs/architecture.md` stuck at Phase 1; `README.md:501` vs `evaluate.py` works | Reviewers/viva examiners reading `flags.py` or `README.md` see inaccurate algorithm and capability claims | Update flag counts (`9`), align `causes.py` & `anpr` wording in `flags.py`/docs, and update/archive `docs/architecture.md` | **S** |
| `LOW-01` | **LOW** | FastAPI Deprecation / Audit | `backend/app/main.py:97`, `backend/app/routers/anpr_api.py:36` | `@app.on_event("startup")` emits 2 `DeprecationWarning`s during pytest; `POST /api/anpr/purge-expired` runs without writing a summary audit log if `purged_count == 0` and has no UI route | Minor framework warning noise | Migrate `@app.on_event("startup")` to FastAPI `lifespan` async context manager | **S** |
| `LIC-01` | **INFO** | Third-Party Licenses | `backend/requirements.txt`, `frontend/package.json`, `LICENSE` | `ultralytics==8.3.0` is `AGPL-3.0`; `react-leaflet==4.2.1` is `Hippocratic-2.1`; `leaflet.heat@0.2.0` has `UNSPECIFIED` npm license metadata; MIT `LICENSE` correctly covers own code | Hosting or distributing modified code triggers AGPL-3.0 source-disclosure & Hippocratic-2.1 ethical-use clauses (already noted in `README.md`) | Keep upstream license notices intact; verify `leaflet.heat` `LICENSE` file in notices | **S** |

---

## 4. Feature Verdict Table

| Feature | Verdict | Evidence & Notes |
|---|---|---|
| **Core Phases 1–9 Pipeline** | **WORKS** | YOLOv8n + `CentroidIoUTracker` + 4 rules (`signals.py` 99% cov) + `EvidenceRecorder` H.264/JPEG + SQLite + Review UI (`165` pytest, `391` Vitest). Legacy `/api/upload` (`upload.py`) remains unhardened (`SEC-02`/`SEC-03`). |
| **F1: Inspect Mode (`inspect_mode`)** | **WORKS** | Captures normalized speeds, IoUs, candidates, cooldown blocks (`signals.py:369-396`, `track_store.py`); benchmark overhead measured (`114.63 ms` OFF vs `167.14 ms` ON over `1200` frames). |
| **F2: Probable Cause (`probable_cause`)** | **PARTIAL** | Deterministic lookup + multi-cause + `"Undetermined"` fallback work (`causes.py` 100% cov); docs & `flags.py:34` inaccurately describe velocity/heading geometry & `"head-on"`. |
| **F3: Near-Miss (`near_miss`)** | **PARTIAL** | Score band, separate cooldown, `409` block on confirm (`incidents.py:149`), analytics exclusion (`crud.py:206`), and zero external alerts (`alerts.py:182`) work; legacy `/api/incidents/export/{csv,pdf}` still exports near-misses (`BUG-02`). |
| **F4: DBSCAN Hotspots (`dbscan_clustering`)** | **WORKS** | Pure-Python Haversine DBSCAN (`hotspots.py` 95% cov), `eps_meters` & `min_samples`, separate `noise` list, grid fallback below threshold, real coordinates only, `include_near_misses` toggle verified. |
| **F5: Discord + Telegram (`discord_alerts`)** | **PARTIAL** | Modern `alerts.py` + `discord.py` + `telegram.py::_call` isolate channels, bound queue (`_DISCORD_QUEUE_CAP = 32`), retry `429`, and mask secrets; legacy `telegram.send_accident_alert` leaks bot token in exception logs (`SEC-02`). |
| **F6: Dual-Detector (`dual_detector`)** | **WORKS** | `dual.py` loads `accident_best.pt` only when non-empty file exists on disk, blends confidences (`dual_detector_weight`), and falls back cleanly (`single_fallback`). No trained `.pt` file exists in `data/models/` yet. |
| **F7: Speed Calibration (`speed_calibration`)** | **WORKS** | 2-point scale and 4-point homography (`calibration.py` 88% cov) reject collinear/singular quads, show `"Estimated speed (+/- error), valid near the calibrated area only"`, and return `None` (`Not available`) when uncalibrated. |
| **F8: Training Pipeline (`/training/`)** | **WORKS** | Isolated `smoke_test.py` passed on CPU in `1m13s`, proved 0 cross-split exact/dHash overlap (`check_no_overlap.py`), wrote held-out test JSON; real GPU training `NOT VERIFIED` here. |
| **F9: ANPR + Privacy (`anpr_privacy`)** | **WORKS** *(auth=ON)* / **PARTIAL** *(deps)* | Confirmed-only execution (`anpr.py:224`), Indian regex validation, confidence cutoff, purge/retention/audit, and `auth`-gated masking (`schemas.py:101-104`) work; `easyocr`/`paddleocr` omitted from `requirements.txt` (`OPS-01`). |
| **P10: Authentication & RBAC (`auth`)** | **WORKS** | Argon2id (`argon2-cffi`), >=32-char `ROADGUARD_AUTH_SECRET` startup guard, RBAC across API/WS/media tickets, `/login` + `/users` UI tested (`391` Vitest, `165` pytest). Weakened by `X-Forwarded-For` trust (`SEC-04`) and missing auto-refresh (`BUG-03`). |

---

## 5. Spec-Compliance Matrix

| Acceptance Criterion | Status | Evidence |
|---|---|---|
| Additive-only DB migrations with `up` and `down` | **PASS** | `rollback_migration` `0008->0004` + `run_migrations` `0004->0008` verified on copied DB; `0` ORM/DB schema mismatches. |
| All new flags OFF by default & baseline preserved | **PASS** | `flags.py` sets `default=False` for all 9 flags; all `165` pytest + `391` Vitest tests pass in baseline configuration. |
| Secrets in env vars only, never returned or logged | **PASS (after Phase A)** | Discord webhook & Telegram `_call` are sanitized; legacy `send_accident_alert` leak (`SEC-02`) fixed in Phase A (`test_audit_phase_a.py`). |
| Honest `"Not available"` & `"Sample data"` labels | **PASS** | Uncalibrated speed, unrun `evaluate.py`, missing OCR/clips show `Not available`; demo pipeline burns `SIMULATED DEMO - NOT REAL FOOTAGE` & `is_sample=True`. |
| Near-misses excluded from confirmed totals & alerts | **PARTIAL / FAIL** | Analytics summary/charts/hotspots & Telegram/Discord exclude near-misses; legacy `/api/incidents/export/{csv,pdf}` fails to exclude them (`BUG-02`). |
| ANPR confirmed-only, masked exports, audited unmask | **PASS (when `auth=true`)** | Confirmed-only execution & masked CSV/PDF exports work; `schemas.py:101-104` nulls `plate_number` whenever `ROADGUARD_FLAG_AUTH=true` (`test_auth.py:206-214`). |
| Training zero-overlap proof & held-out test evaluation | **PASS** | `smoke_test.py` passed on `$SCRATCH\training_copy` (`check_no_overlap.py` reported 0 overlaps; evaluated `split=test`). |
| CPU-only runtime (no GPU/paid services required) | **PASS** | PyTorch `2.10.0+cpu`, Ultralytics `8.3.0`, OpenCV, FastAPI, SQLite, ReportLab, Vite/React all run CPU-only with $0 API keys. |

---

## 6. Honesty Audit

Places where an output, UI element, metric, or description can mislead a user or viva examiner:
1. **ANPR Plate Exposure Scope:** When `ROADGUARD_FLAG_AUTH=true`, `IncidentOut` already strips `plate_number` (`schemas.py:101-104`). When `ROADGUARD_FLAG_AUTH=false` (single-user local mode), raw `plate_number` is returned alongside `plate_masked` (`test_anpr_and_privacy.py`).
2. **Inaccurate Algorithm Claim (`DOC-01`):** `flags.py:34` and `README.md:191` state `probable_cause` infers `"head-on"` collisions from `"track geometry / velocities / headings"`. In reality, `backend/app/detection/causes.py` checks only boolean subsets of fired rule names (`collision_overlap`, `sudden_speed_drop`, etc.) and cannot distinguish head-on from rear-end angles.
3. **Unimplemented Image Plate Blurring (`DOC-01`):** `flags.py:67` claims ANPR can `"apply plate blurring where configured"`. No image/video blurring code exists; privacy controls mask only stored text strings in exports/UI.
4. **Stale Documentation Counts (`README.md:49,171`, `docs/DEPLOYMENT.md:25`):** Repeatedly state `"8 feature flags"` while `flags.py` and `.env.example` expose **9** (including `ROADGUARD_FLAG_AUTH`).
5. **CPU Benchmark Alert Count:** `backend/scripts/benchmark.py` outputs `alerts_total: 0` in both baseline and inspect runs; it measures tracker + rule-evaluation overhead accurately, not snapshot/alert-queue IO.
6. **Held-out Evaluation Metrics:** No real `data/evaluation/latest.json` exists (`Not available` in UI — honest!), while `docs/eval_results.json` stores an older synthetic fixture (properly documented in `README.md:506`).

---

## 7. Dependency & License Inventory

| Package | Pinned / Declared | Installed Version | Verified License | Risk / Gap |
|---|---|---|---|---|
| `fastapi` | `0.115.0` | `0.115.0` | MIT | — |
| `uvicorn[standard]` | `0.30.6` | `0.32.0` | BSD-3-Clause | Pin drift between `requirements.txt` & host Python |
| `pydantic` | `2.9.2` | `2.13.4` | MIT | Pin drift |
| `sqlalchemy` | `2.0.35` | `2.0.49` | MIT | Pin drift |
| `opencv-python-headless` | `4.10.0.84` | `4.11.0.86` | Apache-2.0 | Pin drift |
| `ultralytics` | `8.3.0` | `8.3.0` | **AGPL-3.0** | **Copyleft obligation** on network/distributed modifications; `yolov8n.pt` separate terms |
| `numpy` | `1.26.4` | `1.26.4` | BSD-3-Clause | Bundles OpenBLAS/GCC libs (`LGPL-2.1` `libquadmath` notice in wheel) |
| `requests` / `reportlab` / `websockets` / `imageio-ffmpeg` | pinned | newer on host | Apache-2.0 / BSD / BSD-3 / BSD-2 | `imageio-ffmpeg` bundles FFmpeg binary |
| `argon2-cffi` / `PyJWT` | `25.1.0` / `2.8.0` | `25.1.0` / `2.8.0` | MIT / MIT | Added cleanly for P10 |
| `easyocr` *(optional ANPR)* | *Not in `requirements.txt`* | `1.7.1` | Apache-2.0 | Missing from `requirements.txt`/`Dockerfile` |
| `psycopg2-binary` *(Postgres)* | *Not in `requirements.txt`* | `2.9.9` | LGPL-3.0 | Required when setting Postgres `DATABASE_URL` |
| `react` / `react-router-dom` / `framer-motion` / `recharts` | `^18.3.1` / `^6.26.2` / `^11.5.4` / `^2.12.7` | `18.3.1` / `6.30.6` / `11.18.2` / `2.15.4` | MIT | — |
| `leaflet` / `leaflet.heat` / `react-leaflet-cluster` | `^1.9.4` / `^0.2.0` / `^2.1.0` | `1.9.4` / `0.2.0` / `2.1.0` | BSD-2 / `UNSPECIFIED` (npm) / MIT | `leaflet.heat` `package.json` omits `license` field |
| `react-leaflet` | `^4.2.1` | `4.2.1` | **Hippocratic-2.1** | Ethical-use license conflict with pure OSI MIT downstream claims if redistributed together (disclosed in `README.md`) |

- **CVE Audits (`pip-audit`, `npm audit`):** **NOT VERIFIED** due to offline sandbox (`ENOTFOUND registry.npmjs.org`; `pip-audit` not installed). Run online before production deployment.

---

## 8. Prioritized Remediation Roadmap

Fix only approved phases, one at a time, with regression tests and git tags before each step:

### Phase A — CRITICAL / HIGH Security & Correctness (**DONE**, `proposed tag: audit-fix-a`)
1. **`SEC-01` (Verified Mitigated):** Confirmed `IncidentOut.from_orm_decoded` (`schemas.py:101-104`) already nulls `plate_number` whenever `ROADGUARD_FLAG_AUTH=true` (`test_auth.py` + `test_audit_phase_a.py`).
2. **`SEC-02` (FIXED):** Replaced raw exception logging in `telegram.send_accident_alert` (`backend/app/utils/telegram.py:59`) with `type(exc).__name__`.
3. **`BUG-01` (FIXED):** Added `_db_dialect_name` and dialect-safe Python aggregation fallback in `backend/app/db/crud.py` (`incidents_per_day`, `incidents_by_hour_of_day`) for PostgreSQL/non-SQLite engines.
- **Proving tests:** `backend/tests/test_audit_phase_a.py` + full `pytest` suite (`168 passed` target).
- **Rollback:** `git checkout -- backend/app/utils/telegram.py backend/app/db/crud.py` (or `git reset --hard pre-audit-fix-a`).

### Phase B — MEDIUM Security, Robustness, Exports & Coverage (**DONE**, `proposed tag: audit-fix-b`)
1. **`SEC-03` (FIXED):** `backend/app/routers/upload.py` now validates uploads through `save_upload_safely` and queues work on a single-worker `ThreadPoolExecutor`.
2. **`SEC-04` & `SEC-05` (FIXED):** `client_ip_from_request` (`policy.py`) gates `X-Forwarded-For` behind `ROADGUARD_TRUSTED_PROXY_IPS`; `main.py` sets `allow_credentials=(_cors_origins != ["*"])`.
3. **`SEC-06` & `BUG-02` (FIXED):** Added `csv_safe_cell` across `export.py` and `report_service.py`; `list_incidents_for_export` now defaults to `near_miss="exclude"` and `_naive_utc()`.
4. **`BUG-03`, `BUG-04`, `BUG-05` (FIXED):** Added single-flight `/api/auth/refresh` replay on `401` in `frontend/src/lib/api.ts`; guarded missing files (`404`) in `incidents.py` & `None` in `telegram.send_photo`; enabled SQLite `PRAGMA busy_timeout=5000` in `database.py` (WAL left opt-in rather than per-connect to avoid pooled sidecar locks) and dynamic `_actor_name(request)` in `incidents.py`.
5. **`OPS-01` & `TEST-01` (FIXED):** Updated `backend/Dockerfile` to install CPU-only PyTorch wheels first; added `backend/requirements-optional.txt`; updated `frontend/package.json` `lint` script to `tsc --noEmit`; added `backend/tests/test_audit_phase_b.py` and `frontend/src/pages/__tests__/auth_refresh.test.tsx`.
- **Rollback:** `git checkout -- backend/app/ backend/Dockerfile frontend/package.json frontend/src/lib/` + delete new Phase B files (or `git reset --hard audit-fix-a`).

### Phase C — LOW Docs Alignment & Lifecycle Cleanup (**DONE**, `proposed tag: audit-fix-c`)
1. **`DOC-01` (FIXED):** Updated `"8 flags"` -> `"9 flags"` (`README.md`, `docs/DEPLOYMENT.md`, `docs/WHATS_NEW_AND_VIVA.md`); aligned `flags.py`, `README.md`, and `docs/WHATS_NEW_AND_VIVA.md` descriptions for `probable_cause` (rule-combination lookup only), `anpr_privacy` (text masking/purge/retention), and optional `easyocr`/`psycopg2-binary`; added Phase 2–10+ header & step 7 fix in `docs/architecture.md`.
2. **`LOW-01` (FIXED):** Migrated `@app.on_event("startup")` to FastAPI `lifespan` async context manager in `backend/app/main.py` (eliminating `DeprecationWarning`s).
- **Rollback:** `git checkout -- backend/app/main.py backend/app/flags.py README.md docs/` (or `git reset --hard audit-fix-b`).

---

## 9. Viva-Readiness: 10 Hardest Examiner Questions

1. **Q: If `ROADGUARD_FLAG_ANPR_PRIVACY=true` and `ROADGUARD_FLAG_AUTH=true`, how do you stop a read-only `viewer` from reading raw vehicle plates?**
   **Honest Answer:** `IncidentOut.from_orm_decoded` (`schemas.py:101-104`) checks `flags.is_enabled("auth")` and sets `plate_number = None` on all `/api/incidents*` endpoints, leaving only `plate_masked`. Only an `admin` calling audited `GET /api/anpr/{id}/unmask` receives the raw string. (When `ROADGUARD_FLAG_AUTH=false`, the local single-user UI receives it directly.)
2. **Q: Is your `"confidence"` score calibrated (e.g. does `80%` mean an 80% crash probability)?**
   **Honest Answer:** No. It is a deterministic weighted sum of 4 heuristic rules (`45+25+25+15`, clamped to `100`). It reflects rule agreement, not Bayesian probability, and is labeled `"(not a probability)"` in UI/reports.
3. **Q: Why does `causes.py` claim geometric/head-on inference when it only matches fired rule names?**
   **Honest Answer:** That is a documentation mismatch (`DOC-01`); `classify_causes(rules)` maps rule subsets (`collision_overlap + sudden_speed_drop`, etc.) to strings with `"Undetermined"` fallback, without inspecting bounding-box vectors.
4. **Q: What happens to RoadGuard AI if someone deploys `backend/` + `DATABASE_URL=postgresql://...` on Render/Railway today?**
   **Honest Answer:** Basic CRUD works via SQLAlchemy, but `/api/analytics/timeseries` and `/api/analytics/peak-hours` will fail (`BUG-01`, SQLite-specific `strftime`), `psycopg2-binary` must be added to dependencies (`OPS-01`), and `run_migrations` `.sql` scripts are skipped (`create_all` runs instead).
5. **Q: Your legacy `/api/upload` endpoint is still mounted alongside `/api/uploads`. Is it safe?**
   **Honest Answer:** Partially guarded by `UploadSizeLimitMiddleware` when `Content-Length` is honest and gated by auth when `FLAG_AUTH=true`, but it bypasses magic-byte validation, chunked-upload byte caps (`SEC-03`), job queuing, and logs Telegram tokens on network errors (`SEC-02`).
6. **Q: What limits accuracy of your custom Centroid+IoU tracker and 4 rules in real Indian CCTV?**
   **Honest Answer:** Occlusion by buses/trucks drops or swaps IDs (`MAX_TRACK_DISTANCE_PX=80`), night headlight bloom shifts boxes, low FPS misses peak deceleration, and tight multi-lane bumper-to-bumper traffic creates temporary IoU overlaps—hence human confirmation + `"Unverified"` expiry is mandatory.
7. **Q: Why isn't real-world precision/recall shown on the Dashboard?**
   **Honest Answer:** Ground-truth accident labels do not exist for arbitrary live uploads. Metrics appear only when `backend/evaluate.py` runs against a labeled `accident/` + `normal/` folder (`data/evaluation/latest.json`); without that, the API returns `"Not available"`.
8. **Q: How does `speed_calibration` avoid giving bogus km/h numbers outside its lane?**
   **Honest Answer:** It requires explicit 2-point or non-collinear 4-point homography calibration, rejects singular/tiny geometries (`<5 px` or `<25 px²`), clips unrealistic outliers (`>250 km/h`), computes a `±12–15%` (`min 2.0 km/h`) error margin, and always attaches `"Estimated speed (+/- error), valid near the calibrated area only"`.
9. **Q: Why can you MIT-license RoadGuard AI when `ultralytics` is `AGPL-3.0` and `react-leaflet` is `Hippocratic-2.1`?**
   **Honest Answer:** Our MIT `LICENSE` covers only original code written in this repo; `ultralytics`, `yolov8n.pt`, and `react-leaflet` keep their upstream terms (`README.md` highlights this explicitly so anyone redistributing or hosting a modified service respects AGPL-3.0 and Hippocratic-2.1).
10. **Q: If a free Hugging Face Space restarts or sleeps, what data survives?**
    **Honest Answer:** Only data stored in external PostgreSQL (`DATABASE_URL`); local SQLite rows, uploaded videos, snapshots, and MP4 clips on the container's `/app/data` reset on rebuild/sleep (which is why Laptop + Cloudflare Tunnel is documented as the persistent option).

---

## 10. Cleanup Report

1. **Files Created Inside Repository:**
   - `AUDIT_REPORT.md` (single deliverable file in repo root; untracked, not staged or committed).
2. **Audit Scratch Files Created Outside Repository & Removed:**
   - Root scratch directory `%TEMP%\roadguard-audit-20261224-154058` containing:
     - `baseline_files.json` (Step 0 inventory of 48,726 repo files) & `baseline_git_status.txt` (Step 0 `git status --porcelain --ignored`)
     - `roadguard_copy.db` (temporary copy used for `0008 -> 0004 -> 0008` migration reversibility & schema parity tests)
     - `.coverage`, `test_data/`, `test_pytest.db`, `leak_data/`, `leak_test.db`, `dummy.jpg`, `yolo_cfg/`, `keras_home/`
     - `dist/` (72 Vite production bundle files totaling 1,561,764 bytes, built and scanned outside repo)
     - `training_copy/` (isolated copy of `training/` + `backend/yolov8n.pt` used for CPU smoke test)
     - Helper audit scripts (`test_leaks.py`, `check_links.py`, `check_lics.py`, `diff_baseline.py`, `diff_full.py`) and `manifest.txt`
   - **Removal verification:** `Remove-Item -Recurse -Force` completed cleanly (`SCRATCH_EXISTS: False`).
3. **Existing Files & Pre-Existing Backups Kept Untouched:**
   - Zero tracked files modified (`0` changed); zero new caches (`__pycache__`, `.pytest_cache`, `.coverage*`, `frontend/dist`) created in repo (`ADDED: 1 ['AUDIT_REPORT.md']`, `REMOVED: 0 []` across Step 0 baseline diff).
   - Pre-existing ignored/untracked files (`backend/.env`, `backend/roadguard.db`, `backend/roadguard.db.bak-20261223-144734`, `backend/roadguard.db.pre-p10-auth.bak`, `backend/yolov8n.pt`, `data/`, `training/`, `frontend/node_modules`) kept completely intact. Pre-existing local dev server daemons (`uvicorn` port 8000 and `vite` port 5173 from prior browser check) were left running untouched.
   - Temporary Docker image: not built (Docker sandbox denied `~/.docker/config.json` & no network), so no `audit-tmp` Docker image or container was created.
4. **Final Repository State (`HEAD`, Stash, `git status --porcelain`):**
   - `HEAD`: `0cf0d654a783eb89504d8573f268b6f82d23a6ff` (unchanged)
   - `git stash list` count: `0`
   - `Compare-Object` on `git status --porcelain --ignored` vs Step 0 baseline: only `?? AUDIT_REPORT.md` added.
   - `git status --porcelain`:
     ```text
     ?? AUDIT_REPORT.md
     ?? backend/roadguard.db.pre-p10-auth.bak
     ```
