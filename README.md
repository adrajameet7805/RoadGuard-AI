<a id="top"></a>

<div align="center">

<img src="assets/header-banner.svg" alt="RoadGuard AI — Explainable CPU-Only Road Accident Detection and Traffic Intelligence" width="100%" />

<br/>

<a href="https://github.com/adrajameet7805/RoadGuard-AI">
  <img src="assets/tagline.svg" alt="Explainable Multi-Signal Accident Detection · Runs on a Normal Laptop CPU · 10 Feature Flags All OFF by Default" width="760" />
</a>

<br/><br/>

<img src="https://img.shields.io/badge/Python-3.10--3.12-3776AB?style=flat-square&logo=python&logoColor=white" alt="Python 3.10-3.12" />
<img src="https://img.shields.io/badge/FastAPI-0.115-009688?style=flat-square&logo=fastapi&logoColor=white" alt="FastAPI" />
<img src="https://img.shields.io/badge/React_18-TypeScript-61DAFB?style=flat-square&logo=react&logoColor=0f172a" alt="React 18 and TypeScript" />
<img src="https://img.shields.io/badge/YOLOv8-Ultralytics-111827?style=flat-square&logo=yolo&logoColor=white" alt="YOLOv8" />
<a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-22C55E?style=flat-square" alt="License: MIT" /></a>

<img src="https://img.shields.io/github/stars/adrajameet7805/RoadGuard-AI?style=flat-square&logo=github&color=0284c7" alt="GitHub stars" />
<img src="https://img.shields.io/github/forks/adrajameet7805/RoadGuard-AI?style=flat-square&logo=github&color=0284c7" alt="GitHub forks" />
<img src="https://img.shields.io/github/issues/adrajameet7805/RoadGuard-AI?style=flat-square&color=0284c7" alt="GitHub issues" />
<img src="https://img.shields.io/github/last-commit/adrajameet7805/RoadGuard-AI?style=flat-square&color=0284c7" alt="Last commit" />
<img src="https://img.shields.io/github/repo-size/adrajameet7805/RoadGuard-AI?style=flat-square&color=0284c7" alt="Repository size" />

<br/><br/>

<img src="assets/hero.svg" alt="Animated illustration: two vehicles approach, their boxes overlap, and RoadGuard AI flags the collision_overlap and sudden_speed_drop rules" width="100%" />

<br/>

<a href="#why-roadguard-ai"><b>Why</b></a> &nbsp;•&nbsp;
<a href="#how-it-works"><b>How it works</b></a> &nbsp;•&nbsp;
<a href="#features"><b>Features</b></a> &nbsp;•&nbsp;
<a href="#phase-10-feature-flags"><b>Feature flags</b></a> &nbsp;•&nbsp;
<a href="#quick-start"><b>How to run</b></a> &nbsp;•&nbsp;
<a href="#alerts-setup"><b>Alerts</b></a> &nbsp;•&nbsp;
<a href="#two-way-telegram-bot"><b>Telegram bot</b></a> &nbsp;•&nbsp;
<a href="#deployment"><b>Deploy</b></a> &nbsp;•&nbsp;
<a href="#license"><b>License</b></a>

</div>

<br/>

<table align="center">
  <tr>
    <td align="center" width="200"><h2>4</h2><sub>transparent<br/>detection rules</sub></td>
    <td align="center" width="200"><h2>10</h2><sub>feature flags<br/>all OFF by default</sub></td>
    <td align="center" width="200"><h2>0</h2><sub>paid APIs<br/>or cloud costs</sub></td>
    <td align="center" width="200"><h2>CPU</h2><sub>no GPU needed<br/>at runtime</sub></td>
  </tr>
</table>

<img src="assets/divider.svg" width="100%" alt="" />

## Why RoadGuard AI

**RoadGuard AI** turns dashcam and CCTV video into reviewable accident intelligence. It ingests uploaded videos or live browser webcam frames, tracks road users across frames, flags likely collisions with **four transparent rules** (never an opaque probability), saves an annotated snapshot and a ~10-second H.264 evidence clip, and gives operators a review queue, interactive map, analytics, and PDF/CSV reports.

It is built with FastAPI, SQLite/SQLAlchemy, OpenCV, Ultralytics YOLOv8n, and React + TypeScript, and runs on a normal laptop CPU.

<table>
  <tr>
    <td width="33%" valign="top">
      <h4>🔍 Explainable</h4>
      Every alert shows exactly which rules fired and how much each contributed. You can audit the score line by line.
    </td>
    <td width="33%" valign="top">
      <h4>🧑‍⚖️ Human in the loop</h4>
      Operators confirm or reject incidents. Expired alerts become <code>Unverified</code>, never auto-confirmed.
    </td>
    <td width="33%" valign="top">
      <h4>🪪 Honest by design</h4>
      Unmeasurable values show <code>Not available</code> with a reason. Simulated demos carry a visible <code>Sample data</code> badge.
    </td>
  </tr>
</table>

> [!IMPORTANT]
> **Honest scope:** RoadGuard AI is an educational and demonstration platform. It is **not a certified traffic-enforcement or life-safety system**. Confidence scores are deterministic weighted rule sums (0–100), and calibrated speed estimates always state an error margin valid only inside the calibrated zone.

<img src="assets/divider.svg" width="100%" alt="" />

## How it works

<img src="assets/pipeline.svg" alt="Animated pipeline: source, detector, tracker, rules, evidence, delivery" width="100%" />

<details>
<summary><b>Full architecture diagram</b></summary>

```mermaid
flowchart LR
    SRC["Video Upload / Webcam / Simulated Demo"] --> ANA["StreamAnalyzer (OpenCV Resize + Frame Skip)"]
    ANA --> DET["YOLOv8n VehicleDetector (+ Optional Dual Model)"]
    DET --> TRK["CentroidIoUTracker (Track History, Speed, Heading)"]
    TRK --> SIG["MultiSignalDetector (4 Rules, Persistence N, Cooldown)"]
    SIG --> EVD["EvidenceRecorder (Annotated JPEG + 10s H.264 MP4)"]
    SIG --> SINK["AlertSink"]
    SINK --> DB["SQLite / SQLAlchemy (Incidents, History, Settings)"]
    EVD --> DB
    SINK -. "If enabled & not near-miss" .-> AL["Telegram / Discord Async Queues"]
    DB --> API["FastAPI REST + WebSocket (/api/*, /ws/*)"]
    API --> UI["React Dashboard (Review, Map, Analytics, Reports, Settings)"]
    DB -. "Confirmed + ANPR enabled" .-> ANPR["Local ANPR + Privacy Audit"]
```

More detail: [`docs/architecture.md`](docs/architecture.md) and [`INTEGRATION_MAP.md`](INTEGRATION_MAP.md).

</details>

## Explainable detection rules

No black box. Each incident carries the named rules that fired:

| Rule | Weight | Bar |
|---|:---:|---|
| `collision_overlap` | **45** | `█████████░░░░░░░░░░░` |
| `sudden_speed_drop` | **25** | `█████░░░░░░░░░░░░░░░` |
| `stopped_after_high_speed` | **25** | `█████░░░░░░░░░░░░░░░` |
| `abrupt_direction_change` | **15** | `███░░░░░░░░░░░░░░░░░` |

The score is a deterministic **weighted rule sum (0–100)** with a persistence requirement and a cooldown. It is not a learned probability. Rules live in [`backend/app/detection/signals.py`](backend/app/detection/signals.py).

<img src="assets/divider.svg" width="100%" alt="" />

## Features

<table>
  <tr>
    <td width="33%" valign="top">
      <h4>🎯 Detection and tracking</h4>
      YOLOv8n road classes (<code>car</code>, <code>motorcycle</code>, <code>bus</code>, <code>truck</code>, <code>bicycle</code>, <code>person</code>) with a centroid + IoU tracker.<br/>
      <sub><a href="backend/app/detection/detector.py">detector.py</a> · <a href="backend/app/detection/tracker.py">tracker.py</a></sub>
    </td>
    <td width="33%" valign="top">
      <h4>🧠 Multi-signal rules</h4>
      Four named rules plus persistence and cooldown, so one real event produces one alert.<br/>
      <sub><a href="backend/app/detection/signals.py">signals.py</a></sub>
    </td>
    <td width="33%" valign="top">
      <h4>🛰️ Live review</h4>
      WebSocket frame and track stream, with a human Confirm / False Alarm workflow.<br/>
      <sub><a href="backend/app/routers/ws_jobs.py">ws_jobs.py</a> · <a href="backend/app/routers/incidents.py">incidents.py</a></sub>
    </td>
  </tr>
  <tr>
    <td width="33%" valign="top">
      <h4>🎞️ Evidence recorder</h4>
      Annotated JPEG snapshot plus a ~10 s H.264 MP4 pre/post clip via bundled <code>ffmpeg</code> (<code>imageio-ffmpeg</code>).<br/>
      <sub><a href="backend/app/detection/evidence.py">evidence.py</a></sub>
    </td>
    <td width="33%" valign="top">
      <h4>🗺️ Map, analytics, reports</h4>
      Leaflet map (with a <code>Not on the map</code> list for unlocated incidents), Recharts analytics, CSV and ReportLab PDF exports.<br/>
      <sub><a href="frontend/src/pages/">frontend/src/pages</a></sub>
    </td>
    <td width="33%" valign="top">
      <h4>📣 Telegram alerts</h4>
      Optional, best-effort background photo + Google Maps link notifications.<br/>
      <sub><a href="backend/app/utils/telegram.py">telegram.py</a></sub>
    </td>
  </tr>
</table>

<img src="assets/divider.svg" width="100%" alt="" />

## Phase 10+ feature flags

Ten modular capabilities, **all OFF by default**. With every flag off, the app behaves exactly like the Phase 1–9 baseline. Enable them one at a time in `backend/.env`.

| # | Capability | Flag | Default | What it does |
|:-:|---|---|:-:|---|
| 1 | **Frame & signal inspection** | `ROADGUARD_FLAG_INSPECT_MODE` | OFF | Per-frame speeds, pairwise IoUs, rule candidates, cooldown blocks |
| 2 | **Probable cause** | `ROADGUARD_FLAG_PROBABLE_CAUSE` | OFF | Deterministic rule-combination lookup with an `Undetermined` fallback |
| 3 | **Near-miss detection** | `ROADGUARD_FLAG_NEAR_MISS` | OFF | Close calls logged separately; excluded from confirmed totals and alerts |
| 4 | **DBSCAN hotspots** | `ROADGUARD_FLAG_DBSCAN_CLUSTERING` | OFF | Haversine clustering, separate noise list, grid fallback |
| 5 | **Discord alerts** | `ROADGUARD_FLAG_DISCORD_ALERTS` | OFF | Async webhook delivery with retry, 429 backoff, masked secrets |
| 6 | **Dual-detector fusion** | `ROADGUARD_FLAG_DUAL_DETECTOR` | OFF | Optional fine-tuned accident model beside YOLOv8n, clean fallback |
| 7 | **Speed calibration** | `ROADGUARD_FLAG_SPEED_CALIBRATION` | OFF | 2-point scale or 4-point homography → estimated km/h (± error) |
| 8 | **ANPR + privacy** | `ROADGUARD_FLAG_ANPR_PRIVACY` | OFF | Confirmed-only plate OCR, purge, retention, masked exports |
| 9 | **Role-based authentication** | `ROADGUARD_FLAG_AUTH` | OFF | Argon2id + HS256 JWT login, RBAC (`admin`/`operator`/`viewer`), WS/media tickets |
| 10 | **Two-way Telegram bot** | `ROADGUARD_FLAG_TELEGRAM_BOT` | OFF | Isolated long-polling bot (`getUpdates`), RBAC commands, reviewer buttons, `/report`, watcher |

<details>
<summary><b>1 · Frame &amp; signal inspection</b> &nbsp;<code>ROADGUARD_FLAG_INSPECT_MODE</code></summary>

- **How it works:** Captures per-frame normalized pixel speeds, pairwise track IoUs, active rule candidates, and cooldown suppressions as JSONL inspection timelines (`backend/app/services/track_store.py`).
- **Limitations:** Adds disk I/O and CPU per analysed frame (`272.96 ms` vs `211.24 ms` baseline over `1200` synthetic benchmark frames on the author's laptop). Meant for debugging, not high-throughput streams.
- **Disable:** `ROADGUARD_FLAG_INSPECT_MODE=false` (default), then restart the backend.

</details>

<details>
<summary><b>2 · Probable cause</b> &nbsp;<code>ROADGUARD_FLAG_PROBABLE_CAUSE</code></summary>

- **How it works:** A deterministic lookup table ([`causes.py`](backend/app/detection/causes.py)) maps active detection rule combinations to likely collision patterns (rear-end/sudden-deceleration, high-speed to full stop, side-impact/deflection, loss-of-control swerve, spin-out, hard braking) with multi-cause support. Unmatched combinations return `Undetermined`.
- **Limitations:** **These tags are rule-level heuristics, not an accident-investigation finding or fault attribution.** Rule jitter or occlusion can trigger partial rule combinations.
- **Disable:** `ROADGUARD_FLAG_PROBABLE_CAUSE=false` (default).

</details>

<details>
<summary><b>3 · Near-miss detection</b> &nbsp;<code>ROADGUARD_FLAG_NEAR_MISS</code></summary>

- **How it works:** Tracks close calls inside a configurable sub-accident score band (`near_miss_min_score`..`near_miss_max_score`, `near_miss_persistence_frames`) with separate cooldown tracking.
- **Limitations:** Near-misses are **strictly separate from confirmed accidents**. They are excluded from confirmed totals, cannot be marked `confirmed` (`HTTP 409`), and **never trigger Telegram or Discord alerts**.
- **Disable:** `ROADGUARD_FLAG_NEAR_MISS=false` (default).

</details>

<details>
<summary><b>4 · DBSCAN hotspot clustering</b> &nbsp;<code>ROADGUARD_FLAG_DBSCAN_CLUSTERING</code></summary>

- **How it works:** Clusters incidents that have real coordinates using Haversine distance (`dbscan_eps_meters`, `dbscan_min_samples`), lists noise points separately, excludes near-misses unless toggled, and falls back to coarse grid grouping below `dbscan_min_incidents`.
- **Limitations:** Clusters are **statistical groupings**, sensitive to `eps_meters` and missing coordinates. Unlocated incidents stay in `Not on the map`.
- **Disable:** `ROADGUARD_FLAG_DBSCAN_CLUSTERING=false` (default).

</details>

<details>
<summary><b>5 · Discord webhook alerts</b> &nbsp;<code>ROADGUARD_FLAG_DISCORD_ALERTS</code></summary>

- **How it works:** Sends incident summaries and snapshots ([`discord.py`](backend/app/utils/discord.py)) through a bounded background queue with timeouts, retries, `429` backoff, and masked URLs (`DISCORD_WEBHOOK_URL` is env-only).
- **Limitations:** Needs outbound HTTPS and an active webhook. Excess burst alerts are dropped if the queue cap is exceeded, and the failure is logged.
- **Disable:** `ROADGUARD_FLAG_DISCORD_ALERTS=false` (default) or toggle OFF in Settings.

</details>

<details>
<summary><b>6 · Dual-detector fusion</b> &nbsp;<code>ROADGUARD_FLAG_DUAL_DETECTOR</code></summary>

- **How it works:** Optionally loads a fine-tuned accident model (`data/models/accident_best.pt` or `ROADGUARD_FINETUNED_MODEL_PATH`) beside YOLOv8n and blends confidences (`dual_detector_weight`).
- **Limitations:** Subject to **domain shift** when trained on foreign, dashcam, or internet crash images rather than target CCTV angles. Falls back to single-detector mode (`single_fallback`) if weights are missing or corrupt.
- **Disable:** `ROADGUARD_FLAG_DUAL_DETECTOR=false` (default).

</details>

<details>
<summary><b>7 · Per-camera speed calibration</b> &nbsp;<code>ROADGUARD_FLAG_SPEED_CALIBRATION</code></summary>

- **How it works:** Converts pixel motion using a 2-point real-world distance or a 4-point planar homography ([`calibration.py`](backend/app/detection/calibration.py)), rejecting collinear or degenerate geometry.
- **Limitations:** Speed is always **estimated** and labeled *"Estimated speed (+/- error), valid near the calibrated area only"*. Camera shake, lens distortion, parallax, and motion outside the calibrated zone reduce accuracy. Uncalibrated cameras show `Not available`.
- **Disable:** `ROADGUARD_FLAG_SPEED_CALIBRATION=false` (default).

</details>

<details>
<summary><b>8 · ANPR &amp; privacy controls</b> &nbsp;<code>ROADGUARD_FLAG_ANPR_PRIVACY</code></summary>

- **How it works:** Runs **only on operator-confirmed real accidents** ([`anpr.py`](backend/app/detection/anpr.py)), validates Indian plate formats (`AA00AA0000` and BH series), and supports manual purge, retention auto-purge (`anpr_retention_days`), masked CSV/PDF exports, and audit logging.
- **Limitations:** OCR can be wrong or return `Not available` under low resolution, motion blur, night glare, oblique angles, or when optional OCR packages (`easyocr` / `paddleocr`) are not installed.
- **Disable:** `ROADGUARD_FLAG_ANPR_PRIVACY=false` (default), or disable `anpr_enabled` in Settings and click **Purge all stored plates**.

</details>

<details>
<summary><b>9 · Role-based authentication</b> &nbsp;<code>ROADGUARD_FLAG_AUTH</code></summary>

- **How it works:** Enforces Argon2id login (`argon2-cffi`), HS256 JWT access tokens in browser memory, short-lived scoped tickets for WebSocket/media/download routes, brute-force `429 Retry-After` lockout, `/login` + `/users` UI, and `admin` / `operator` / `viewer` RBAC ([`auth/`](backend/app/auth/)).
- **Limitations:** Requires `ROADGUARD_AUTH_SECRET` (`>= 32` chars) to start when enabled; application-level auth must still run behind HTTPS in production.
- **Disable:** `ROADGUARD_FLAG_AUTH=false` (default).

</details>

<details>
<summary><b>10 · Two-way Telegram bot</b> &nbsp;<code>ROADGUARD_FLAG_TELEGRAM_BOT</code></summary>

- **How it works:** Runs an isolated background `getUpdates` long-polling worker, read-only incident watcher, and daily digest scheduler under [`backend/app/telegram_bot/`](backend/app/telegram_bot/), plus an admin console at `/telegram-bot`.
- **Limitations:** Long polling has ~1–2s response latency, supports one active poller instance via DB lease, sleeps when hosted on free sleeping tiers (such as Hugging Face Spaces), obeys Telegram's ~1 msg/s per-chat and 20 MB download caps, and uses fixed templates/queries (never generative AI).
- **Disable:** `ROADGUARD_FLAG_TELEGRAM_BOT=false` (default), then restart the backend.

</details>

<img src="assets/divider.svg" width="100%" alt="" />

## Tech stack

<div align="center">
  <img src="https://img.shields.io/badge/Python-3776AB?style=for-the-badge&logo=python&logoColor=white" alt="Python" />
  <img src="https://img.shields.io/badge/FastAPI-009688?style=for-the-badge&logo=fastapi&logoColor=white" alt="FastAPI" />
  <img src="https://img.shields.io/badge/SQLite-003B57?style=for-the-badge&logo=sqlite&logoColor=white" alt="SQLite" />
  <img src="https://img.shields.io/badge/OpenCV-5C3EE8?style=for-the-badge&logo=opencv&logoColor=white" alt="OpenCV" />
  <img src="https://img.shields.io/badge/PyTorch-EE4C2C?style=for-the-badge&logo=pytorch&logoColor=white" alt="PyTorch" />
  <img src="https://img.shields.io/badge/React_18-20232A?style=for-the-badge&logo=react&logoColor=61DAFB" alt="React 18" />
  <img src="https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Vite-646CFF?style=for-the-badge&logo=vite&logoColor=white" alt="Vite" />
  <img src="https://img.shields.io/badge/Tailwind_CSS-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white" alt="Tailwind CSS" />
  <img src="https://img.shields.io/badge/Docker-2496ED?style=for-the-badge&logo=docker&logoColor=white" alt="Docker" />
  <img src="https://img.shields.io/badge/Vercel-000000?style=for-the-badge&logo=vercel&logoColor=white" alt="Vercel" />
</div>

<br/>

Detection uses **Ultralytics YOLOv8n**. Reports use **ReportLab**, maps use **Leaflet**, charts use **Recharts**, and clips are encoded with the bundled **ffmpeg** from `imageio-ffmpeg`. See the full [third-party list](#license).

<a id="quick-start"></a>

## How to run the project

**Prerequisites:** Python `3.10–3.12`, Node.js `18+` (20 LTS recommended), npm `9+`, ~2 GB free disk space. The first real video upload downloads `yolov8n.pt` (~6 MB) automatically.

### 1. Clone the repository
```bash
git clone https://github.com/adrajameet7805/RoadGuard-AI.git
cd RoadGuard-AI
```

### 2. First-time setup & run (2 terminals)

<details open>
<summary><b>🪟 Windows (PowerShell)</b></summary>

**Terminal 1 — Backend API (`http://127.0.0.1:8000`)**
```powershell
cd backend
python -m venv venv
.\venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
# Optional (only for PostgreSQL DATABASE_URL or local EasyOCR ANPR):
# python -m pip install -r requirements-optional.txt
python -m app.db.migrate
copy .env.example .env
python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

**Terminal 2 — Frontend UI (`http://localhost:5173`)**
```powershell
cd frontend
npm install
npm run dev
```

</details>

<details>
<summary><b>🐧 Linux / macOS (Bash)</b></summary>

**Terminal 1 — Backend API (`http://127.0.0.1:8000`)**
```bash
cd backend
python -m venv venv
source venv/bin/activate
python -m pip install -r requirements.txt
# Optional (PostgreSQL or local EasyOCR ANPR):
# python -m pip install -r requirements-optional.txt
python -m app.db.migrate
cp .env.example .env
python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

**Terminal 2 — Frontend UI (`http://localhost:5173`)**
```bash
cd frontend
npm install
npm run dev
```

</details>

### 3. Open & test in your browser
- **Web Dashboard:** Open `http://localhost:5173` (Vite proxies `/api`, `/media`, and `/ws` to `http://127.0.0.1:8000` via [`vite.config.ts`](frontend/vite.config.ts)).
- **Backend Health Check:** `http://127.0.0.1:8000/api/health` → `{"status":"ok"}`.
- **Interactive API Docs:** `http://127.0.0.1:8000/docs`.
- **Quick try-out:** Go to **Upload & Analyze** → choose **Simulated demo** (no video file needed) or upload a `.mp4`/`.avi`/`.mov`/`.mkv` clip.
- *(If `ROADGUARD_FLAG_AUTH=true` is enabled in `backend/.env`, create an admin first with `python scripts/create_admin.py`.)*

### 4. Running again later (already installed)
```powershell
# Terminal 1 (from repo root)
cd backend; .\venv\Scripts\Activate.ps1; python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000

# Terminal 2 (from repo root)
cd frontend; npm run dev
```

<details>
<summary><b>🐳 Docker option (backend container, port 7860)</b></summary>

```bash
cd backend
docker build -t roadguard-backend .
docker run -p 8000:7860 --env-file .env roadguard-backend
```

Open `http://127.0.0.1:8000/docs`.

</details>

## Configuration

Copy [`backend/.env.example`](backend/.env.example) to `backend/.env`. **Never commit real credentials.**

<details>
<summary><b>All environment variables and defaults</b></summary>

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | `sqlite:///.../backend/roadguard.db` | Optional SQLAlchemy URL (supports PostgreSQL; `postgres://` normalized) |
| `CORS_ORIGINS` / `ALLOWED_ORIGINS` | `*` (if unset) | Comma-separated allowed browser origins for cross-origin deployments |
| `ROADGUARD_DATA_DIR` | `data/` (`/app/data` in Docker) | Storage root for uploads, snapshots, clips, tracks, reports |
| `ROADGUARD_DB_PATH` | `backend/roadguard.db` | Local SQLite path when `DATABASE_URL` is SQLite/unset |
| `TELEGRAM_BOT_TOKEN` | `""` | `@BotFather` bot token (env or Settings DB) |
| `TELEGRAM_CHAT_ID` | `""` | Destination Telegram chat/account ID |
| `TELEGRAM_API_BASE` | `https://api.telegram.org` | Optional Bot API base URL override (local testing) |
| `DISCORD_WEBHOOK_URL` | `""` | Discord channel webhook URL (env-only; never saved to DB or sent to the UI) |
| `ROADGUARD_FINETUNED_MODEL_PATH` | `data/models/accident_best.pt` | Custom YOLO weights when `ROADGUARD_FLAG_DUAL_DETECTOR=true` |
| `ROADGUARD_PLATE_MODEL_PATH` | `data/models/plate_best.pt` | Plate YOLO weights when `ROADGUARD_FLAG_ANPR_PRIVACY=true` |
| `ROADGUARD_FLAG_*` (10 flags) | `false` | See [Phase 10+ feature flags](#phase-10-feature-flags), [Authentication](#authentication), and [Two-way Telegram bot](#two-way-telegram-bot) |
| `ROADGUARD_AUTH_SECRET` | `""` | Required (`>= 32` chars) when `ROADGUARD_FLAG_AUTH=true` |
| `ROADGUARD_ACCESS_TOKEN_MINUTES` / `ROADGUARD_REFRESH_TOKEN_MINUTES` | `30` / `480` | Access JWT TTL and default refresh TTL (`ROADGUARD_REMEMBER_ME_DAYS=7`) |
| `ROADGUARD_LOGIN_MAX_ATTEMPTS` / `ROADGUARD_LOGIN_LOCKOUT_SECONDS` | `5` / `900` | Failed logins before `429 Retry-After` lockout |
| `ROADGUARD_PUBLIC_DOCS` | `false` | When `true`, exposes `/docs` & `/openapi.json` even with auth ON |
| `VITE_API_BASE_URL` | `""` | Frontend build-time backend origin for split Vercel deployment |

</details>

## Alerts setup

> [!WARNING]
> **Secret safety:** never commit `backend/.env` or paste tokens or webhook URLs into issues, screenshots, logs, or chats. If a secret is exposed, revoke it immediately and create a new one.

<details>
<summary><b>📨 Telegram (free)</b></summary>

1. Message **`@BotFather`**, run `/newbot`, and save the token as `TELEGRAM_BOT_TOKEN=` in `backend/.env`. If a token was ever leaked, send `/revoke` to `@BotFather` first.
2. **Important:** `TELEGRAM_CHAT_ID` is **your own Telegram user or group chat ID**, **not** the digits before `:` in the bot token.
3. Open your bot, press **Start**, send `hi`, then from the repo root run:
   ```bash
   python scripts/telegram_find_chat_id.py
   python scripts/telegram_find_chat_id.py --write
   ```
4. Verify text and snapshot delivery through the app's real send path:
   ```bash
   python scripts/send_telegram_test.py
   ```
5. In the web UI (`/settings`), enable **Send Telegram alerts when incidents are detected** and click **Save settings**.

</details>

<details>
<summary><b>💬 Discord webhook (requires flag ON)</b></summary>

1. In Discord: channel → **Edit Channel → Integrations → Webhooks → New Webhook → Copy Webhook URL**.
2. Set in `backend/.env`:
   ```ini
   ROADGUARD_FLAG_DISCORD_ALERTS=true
   DISCORD_WEBHOOK_URL=https://discord.com/api/webhooks/<id>/<token>
   ```
3. Restart the backend, enable **Send Discord alerts when incidents are detected** in `/settings`, and click **Send test Discord alert**.

</details>

## Authentication

Optional role-based login (`ROADGUARD_FLAG_AUTH=true`, **OFF by default** so baseline single-user installs behave identically).

1. **Generate a strong secret (>= 32 chars)** and set both variables in `backend/.env`:
   ```bash
   python -c "import secrets; print(secrets.token_urlsafe(48))"
   ```
   ```ini
   ROADGUARD_FLAG_AUTH=true
   ROADGUARD_AUTH_SECRET=<your-generated-secret>
   ```
   *(If `ROADGUARD_FLAG_AUTH=true` without a >= 32-character secret, the backend refuses to start rather than falling back to a default secret.)*
2. **Create your first admin account** (no default password exists):
   ```bash
   python scripts/create_admin.py
   ```
   *(For headless Docker / cloud containers, set `ROADGUARD_BOOTSTRAP_ADMIN_USER` and `ROADGUARD_BOOTSTRAP_ADMIN_PASSWORD`; ignored once any active admin exists.)*
3. **Roles & permissions:**

| Role | Allowed Actions |
|---|---|
| `viewer` | Read-only overview, analytics, incident list/map, masked ANPR plates, reports, and `/ws/jobs/*` feeds |
| `operator` | All `viewer` permissions + confirm/false-alarm/expire incidents, uploads, `/ws/webcam`, simulated demo, CSV/PDF exports |
| `admin` | All `operator` permissions + Settings/cameras/alert tests, `/users` account management, ANPR purge & audited `/api/anpr/{id}/unmask`, DB export |

4. **Security notes & limitations:** Passwords use Argon2id (`argon2-cffi`); access JWTs stay in JS memory (short-lived scoped tickets authorize `/media/*`, downloads, and WebSockets); failed logins rate-limit per IP and username (`5` failures → 15 min `429 Retry-After`) with generic errors. This is **app-level authentication for a demonstration platform, not a substitute for HTTPS or a WAF** — always serve behind HTTPS in production and set explicit `CORS_ORIGINS`.

## Two-way Telegram bot

Optional interactive Telegram bot (`ROADGUARD_FLAG_TELEGRAM_BOT=true`, **OFF by default**) built as an **isolated add-on package** ([`backend/app/telegram_bot/`](backend/app/telegram_bot/)) so the existing detection pipeline, alerts sender, and core schemas remain untouched.

1. **Isolation design (what was & was not touched):**
   - **Untouched core (verified by [`scripts/verify_core_untouched.py`](scripts/verify_core_untouched.py)):** `app/detection/**`, `app/utils/telegram.py`, `app/utils/discord.py`, `app/db/models.py`, existing routers, existing migrations `0001`–`0008`, `evaluate.py`, and `training/**` have zero edits.
   - **Add-on tables:** `telegram_users`, `telegram_chat_state`, `telegram_reports`, `telegram_bot_audit`, `telegram_offsets`, and `telegram_watcher_state` live in isolated migration [`0009_telegram_bot.sql`](backend/app/telegram_bot/migrations/0009_telegram_bot.sql) and run only when `ROADGUARD_FLAG_TELEGRAM_BOT=true`.
   - **Notifications & reviews:** A separate read-only watcher polls `incidents` (excluding the primary alert chat ID and near-misses), attaches interactive Confirm / False alarm buttons for reviewers, and calls `history.change_status(...)` cleanly.
2. **Roles (verified server-side on every message & button tap):**
   - `unknown`: Refused with rate limiting; receives only their numeric chat ID so an admin can approve access in `/telegram-bot`.
   - `subscriber`: Read-only queries, alert subscriptions, mutes, `/report`, danger-zone check, `/digest`, `/lang`, `/faq`.
   - `reviewer`: All `subscriber` actions + `/pending` and inline **Confirm** / **False alarm** incident review buttons.
   - `admin`: Approved via `/telegram-bot` UI (approve/block/remove users, masked audit log, test message, personal-data purge).
3. **Command table:**

| Command | Role | Purpose |
|---|---|---|
| `/start`, `/help`, `/menu` | All approved | Show chat ID & role, command list, or role-aware inline menu |
| `/status`, `/today`, `/stats` | Subscriber+ | Flag/channel status (`SET`/`EMPTY`), daily/overall counts (near-misses separate) |
| `/latest`, `/incident <id>`, `/snapshot <id>`, `/map <id>` | Subscriber+ | Incident detail (`"Not available"` / `"Not on the map"` fallbacks) & snapshot photo |
| `/pending` | Reviewer+ | Last 5 pending incidents with interactive Confirm / False alarm buttons |
| `/subscribe`, `/unsubscribe`, `/mute <30m\|2h\|off>`, `/unmute` | Subscriber+ | Per-chat alert subscription and temporary mute |
| `/report` | Subscriber+ | 3-step report wizard (media → location → summary) |
| `/dangerzone <lat> <lng>` or share location pin | Subscriber+ | Distance to nearest DBSCAN hotspot cluster (*statistical grouping only*) |
| `/digest <on\|off>`, `/lang <en\|hi\|gu>`, `/faq`, `/cancel` | Subscriber+ | Daily summary schedule, offline fixed translations, fixed FAQ, cancel state |

4. **User report flow & privacy:**
   - `/report` validates photo/video magic bytes + OpenCV decode, enforces Telegram's 20 MB download limit, 120s video cap, SHA-256 duplicate rejection, and a 3 reports/hour rate limit.
   - Submissions are stored strictly in `telegram_reports` as `"Unverified, user-submitted"`, never inserted into `incidents`, never auto-analyzed by YOLO, and cleared by retention/admin purge (`POST /api/telegram-bot/purge`).
   - Audit logs store masked chat IDs (`***1234`) only, admin APIs use opaque hashes (`user_ref`) and never return tokens or raw chat IDs, and license plates are never included in replies unless `telegram_bot_include_plates=true` and `ROADGUARD_FLAG_ANPR_PRIVACY=true` for admins.
5. **BotFather `/setcommands` template:**
   ```text
   start - Show your chat ID and role
   menu - Open role-based interactive menu
   status - System and alert channel status
   latest - Latest confirmed incident
   incident - Details for an incident ID
   snapshot - Snapshot image for an incident ID
   map - Map coordinates for an incident ID
   today - Today's incident counts (UTC)
   stats - Overall counts (near-misses separate)
   pending - Review pending incidents (reviewers)
   subscribe - Subscribe to alert notifications
   unsubscribe - Unsubscribe from alert notifications
   mute - Mute notifications (30m, 2h, off)
   unmute - Resume notifications
   report - Submit an unverified accident report
   digest - Toggle daily summary (on or off)
   lang - Switch language (en, hi, gu)
   faq - View frequently asked questions
   cancel - Reset current multi-step flow
   help - List bot commands
   ```
6. **Known limitations:** Long-polling response latency (~1–2s), single active poller instance enforced via DB lease (`telegram_offsets`), free sleeping hosts (e.g. Hugging Face Spaces free tier) stop polling when asleep until awakened, Telegram Bot API ~1 msg/s per-chat and 20 MB file caps apply, and replies use fixed database queries/templates rather than generative AI.

## Privacy and ethics

- **Data minimization:** plate strings from ANPR are personal data. ANPR is disabled by default.
- **Confirmed-only OCR:** it runs only after a human confirms a real accident, never on pending alerts, false alarms, or near-misses.
- **Alert exclusion and masking:** plates are excluded from Telegram and Discord alerts by default (`anpr_include_in_alerts=false`) and masked in CSV/PDF exports.
- **Retention, purge, audit:** operators can purge one or all plates (`DELETE /api/incidents/{id}/plate`, `POST /api/anpr/purge`) or rely on `anpr_retention_days`. Every ANPR detection and purge is logged in `action_history`.

<img src="assets/divider.svg" width="100%" alt="" />

## Training pipeline

An isolated, leakage-guarded YOLO training pipeline lives in [`training/`](training/README.md), with a free GPU notebook ([`colab_train.ipynb`](training/colab_train.ipynb)). CPU is only for the [`smoke_test.py`](training/smoke_test.py). Train real epochs on a free Colab or Kaggle GPU. The pipeline never touches the running app until you place a `.pt` file at the model path.

<details>
<summary><b>Dataset license and attribution table</b> (see <a href="training/DATASETS.md"><code>training/DATASETS.md</code></a>)</summary>

| Dataset | Source | License | Status | Attribution |
|---|---|---|---|---|
| `cctv-accident` | [Roboflow Universe](https://universe.roboflow.com/tammy/cctv-accident) | **CC BY 4.0** | Included (CCTV priority) | `tammy`, *"cctv-accident Dataset"*, Roboflow Universe (CC BY 4.0) |
| `AccidentDetection-9k` | [Mendeley Data](https://data.mendeley.com/datasets/4x5my8gbcs/2) | **CC BY 4.0** | Included | Mendeley Data record `4x5my8gbcs/2` (CC BY 4.0) |
| `ACCIDENT benchmark` (`picekl/accident`) | [Kaggle](https://www.kaggle.com/datasets/picekl/accident) | **CC BY-NC-SA 4.0** | Excluded by default (NC-SA) | Non-commercial research only if manually opted in (`picekl`, Kaggle, CC BY-NC-SA 4.0) |
| `carcrashdetection` | [Roboflow Universe](https://universe.roboflow.com/blue-cisv7/carcrashdetection-nz7ce) | Unverified | **Excluded until verified** | None |
| `Accident detection model hol9j` | [Roboflow Universe](https://universe.roboflow.com/projeto-omcyg/accident-detection-model-hol9j) | Unverified | **Excluded until verified** | None |
| `Accident detection model` (`snegha`) | [Roboflow Universe](https://universe.roboflow.com/snegha/accident-detection-model-ndiln) | Unverified | **Excluded until verified** | None |
| `Synthetic accident videos` | [Kaggle](https://www.kaggle.com/datasets/mehwishtahir722/synthetic-dataset-for-accident-detection) | Unspecified | Smoke-test only, never for metrics | None |

**Limitation:** most public accident data is foreign, dashcam, or internet imagery. A model fine-tuned on it can lose accuracy on Indian CCTV angles, lighting, and traffic (domain shift).

</details>

## Testing and evaluation

| Check | Command | Output |
|---|---|---|
| **Backend tests** | `cd backend && python -m pytest tests -q` | `188` tests using an isolated temporary DB (`tests/conftest.py`), never `roadguard.db` |
| **Core isolation check** | `python scripts/verify_core_untouched.py` | Verifies SHA-256 digests of all `185` protected core files against `pre-telegram-bot` |
| **Frontend tests, types, build** | `cd frontend && npm run lint && npm run typecheck && npm test && npm run build` | `tsc --noEmit`, Vitest (`31` files / `395` tests), Vite + SSR prerender to `frontend/dist/` |
| **CPU benchmark (1200 synthetic frames)** | `python backend/scripts/benchmark.py` | `66.88 ms` (`17942.0 FPS`) with bot flag OFF vs `66.75 ms` (`17977.2 FPS`) with bot flag ON |
| **Offline labelled-video evaluation** | `cd backend && python evaluate.py --dataset-dir ../data/eval_dataset --split test` | Writes `data/evaluation/latest.json` (`rules_only`, `rules_plus_near_miss`, `rules_plus_finetuned`) |

> [!NOTE]
> **Measured metrics:** real-world held-out Precision / Recall / F1 in `data/evaluation/latest.json` is currently **Not measured** (no labelled local video dataset evaluated yet). [`docs/eval_results.json`](docs/eval_results.json) holds a legacy 7-scenario synthetic sanity fixture only and is not served by the API.

## Deployment

```mermaid
flowchart LR
    U["Browser"] --> V["Vercel: React frontend"]
    V -->|"VITE_API_BASE_URL"| B["Backend: Hugging Face Spaces (Docker CPU) or laptop + Cloudflare Tunnel"]
    B --> D[("SQLite or Postgres via DATABASE_URL")]
    B --> A["Telegram / Discord"]
```

- **Frontend → Vercel:** [`frontend/vercel.json`](frontend/vercel.json) (Root Directory = `frontend`, SPA rewrites). Set `VITE_API_BASE_URL` to your backend HTTPS origin.
- **Backend → Hugging Face Spaces (Docker CPU):** [`backend/Dockerfile`](backend/Dockerfile) exposes port `7860`, runs as non-root UID `1000`, and defines a `HEALTHCHECK` on `/api/health`.
- **Backend fallback → laptop + Cloudflare Tunnel:** run `uvicorn app.main:app --host 127.0.0.1 --port 8000` with `CORS_ORIGINS=https://your-app.vercel.app`, then `cloudflared tunnel --url http://127.0.0.1:8000`.

<details>
<summary><b>Why the backend cannot run on Vercel</b></summary>

- **Bundle size:** PyTorch + OpenCV + Ultralytics exceed serverless function size limits.
- **Timeouts:** video decoding, frame extraction, and `ffmpeg` H.264 encoding exceed short request timeouts.
- **Workers and WebSockets:** analysis uses a persistent in-process worker pool and stateful `/ws/*` connections.
- **Persistent disk:** uploads, snapshots, clips, tracks, and SQLite state need durable storage. On free Hugging Face Spaces, expect cold starts, throttled CPU, and an ephemeral filesystem, so use a PostgreSQL `DATABASE_URL`.

</details>

Full guide: [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md).

## Troubleshooting

<details>
<summary><b>Windows: "An Application Control policy has blocked this file" (PyTorch)</b></summary>

Windows 11 **Smart App Control** can block unsigned native `.pyd` / `.dll` files inside `torch` and `torchvision`.

1. Check its state:
   ```powershell
   Get-ItemProperty -Path 'HKLM:\SYSTEM\CurrentControlSet\Control\CI\Policy' -Name VerifiedAndReputablePolicyState
   ```
   `1` = enforcement, `2` = evaluation, `0` = off.
2. **Warning:** turning Smart App Control **Off** is **one-way**. Windows will not let you re-enable it without a clean reinstall.
3. **Safer alternatives:** run the backend in **WSL2 (Ubuntu)**, or in **Docker** with [`backend/Dockerfile`](backend/Dockerfile).

</details>

<details>
<summary><b>Telegram: empty chat ID, no alert on upload, .env not reloaded</b></summary>

- **`telegram_find_chat_id.py` finds no updates:** open your bot, press **Start**, and send a message first.
- **Wrong chat ID:** it must be your own chat ID, not the number before `:` in the bot token (Telegram returns `can't send messages to the bot`).
- **Edited `.env` after starting:** restart `uvicorn`. Startup variables such as `ROADGUARD_DATA_DIR`, `CORS_ORIGINS`, and `DATABASE_URL` are read once.
- **No alert on upload:** check that **Send Telegram alerts when incidents are detected** is enabled and saved in `/settings`. Near-misses never alert.

</details>

<details>
<summary><b>CORS errors in split Vercel / tunnel setups</b></summary>

- Set `CORS_ORIGINS` on the backend to your exact frontend origin(s), comma-separated, no trailing slash:
  ```ini
  CORS_ORIGINS=https://your-app.vercel.app,http://localhost:5173
  ```
- Set `VITE_API_BASE_URL` on Vercel to your backend HTTPS origin (no trailing slash).

</details>

<details>
<summary><b>Clips, WebSockets, ports, model download</b></summary>

- **Clips won't play:** check `/api/system/health` (`clips_playable_in_browser.available`). Install `imageio-ffmpeg` or system `ffmpeg` so clips re-encode to H.264.
- **WebSockets fail immediately:** make sure `uvicorn[standard]` and `websockets` from `backend/requirements.txt` are installed.
- **Port `8000` or `5173` in use:** change `--port` and update `server.proxy` in `frontend/vite.config.ts`.
- **First upload pauses:** `yolov8n.pt` (~6 MB) downloads once, then works offline.

</details>

<details>
<summary><b>10 · Two-way Telegram bot</b> &nbsp;<code>ROADGUARD_FLAG_TELEGRAM_BOT</code></summary>

- **How it works:** Runs an isolated background `getUpdates` long-polling worker, read-only incident watcher, and daily digest scheduler under [`backend/app/telegram_bot/`](backend/app/telegram_bot/), plus an admin console at `/telegram-bot`.
- **Limitations:** Long polling has ~1–2s response latency, supports one active poller instance via DB lease, sleeps when hosted on free sleeping tiers (such as Hugging Face Spaces), obeys Telegram's ~1 msg/s per-chat and 20 MB download caps, and uses fixed templates/queries (never generative AI).
- **Disable:** `ROADGUARD_FLAG_TELEGRAM_BOT=false` (default), then restart the backend.

</details>

<img src="assets/divider.svg" width="100%" alt="" />

## Project structure

```text
roadguard-ai/
├── assets/                 # Animated SVGs (hero, pipeline, divider) and screenshots
├── backend/
│   ├── app/                # FastAPI routers, auth/RBAC, isolated telegram_bot/, detection engine, DB models/migrations
│   ├── scripts/            # benchmark.py, download_test_clips.py, evaluate_on_labeled_videos.py
│   ├── tests/              # Pytest unit, auth, migration, API, WebSocket, and telegram_bot/ suites
│   ├── .env.example        # Backend environment template
│   ├── Dockerfile          # CPU Hugging Face Spaces / Docker image (port 7860)
│   ├── evaluate.py         # Labelled-video evaluator -> data/evaluation/latest.json
│   └── requirements.txt
├── docs/
│   ├── screenshots/        # Synthetic UI captures
│   ├── architecture.md
│   ├── DEPLOYMENT.md
│   └── WHATS_NEW_AND_VIVA.md
├── frontend/
│   ├── public/
│   ├── scripts/            # Build prerender helper
│   ├── src/                # React + TypeScript pages (incl. Login, Users, TelegramBot), components, hooks, tests
│   ├── package.json
│   └── vercel.json
├── scripts/
│   ├── create_admin.py
│   ├── send_telegram_test.py
│   ├── telegram_find_chat_id.py
│   └── verify_core_untouched.py
├── training/               # Isolated YOLO training pipeline (see training/README.md)
├── .env.example
├── INTEGRATION_MAP.md
├── LICENSE                 # MIT, Copyright (c) 2026 Meet Adraja
├── PROGRESS.md
└── README.md
```

## Navigation, pages and design system

### Grouped Sidebar & Pages

Navigation is grouped into **Monitor**, **Review**, **Analyze**, **Manage**, and **System** (`frontend/src/lib/nav.ts`) with collapsible rail persistence, `Ctrl+K` command palette search (sending Bearer auth tokens when enabled), live pending review & failing alert channel badges, mobile focus-trapped drawer (`Esc` closes), role gating when auth is enabled, and disabled lock hints when a feature flag is OFF.

| Group | Page | Route | Data Source | Feature Flag | Limitations / Honest Notes |
|---|---|---|---|---|---|
| **Monitor** | Overview | `/dashboard` | `/api/overview`, `/api/system/health` | — | Sample counts separated; missing FPS shows `"Not available"` |
| **Monitor** | Live Monitoring | `/live` | `/api/uploads/{id}`, `/ws/jobs/{id}` | — | Simulated demo marked `SIMULATED DEMO` + `Sample data` |
| **Review** | Review Queue | `/review-queue` | `/api/incidents?status=pending_review` | — | Human triage only (`Confirm` / `False alarm`) |
| **Review** | Near-Misses | `/near-misses` | `/api/incidents?event_type=near_miss` | `ROADGUARD_FLAG_NEAR_MISS` | Separate log; excluded from confirmed accident totals |
| **Analyze** | Incident Map | `/map` | `/api/incidents/map`, `/api/cameras` | — | Requires real GPS coordinates; unlocated events omitted |
| **Analyze** | Hotspots | `/hotspots` | `/api/analytics/hotspots` | `ROADGUARD_FLAG_DBSCAN_CLUSTERING` | Statistical groupings only; grid fallback below minimum sample threshold |
| **Analyze** | Analytics | `/analytics` | `/api/analytics/*` | — | Detection timestamp, not recording time |
| **Analyze** | Evaluation | `/evaluation` | `/api/analytics/evaluation` | — | Reads `data/evaluation/latest.json`; `"Not measured"` until `evaluate.py` runs |
| **Manage** | Upload & Analyze | `/upload` | `POST /api/uploads` | — | CPU-bound video processing |
| **Manage** | Incidents | `/incidents` | `/api/incidents`, `/api/incidents/{id}/history` | — | Probable causes marked `"Unverified, auto-generated"` |
| **Manage** | Reports | `/reports` | `/api/reports`, export endpoints | — | Exports reflect confirmed/stored records only; plates masked by default |
| **Manage** | Cameras | `/cameras` | `/api/cameras`, `/api/cameras/{id}/calibration` | `ROADGUARD_FLAG_SPEED_CALIBRATION` | Speed labeled `"Estimated speed (+/- error), valid near the calibrated area only"` |
| **Manage** | Alerts Center | `/alerts` | `/api/telegram/status`, `/api/discord/status`, `/api/ops/alerts-history` | `ROADGUARD_FLAG_DISCORD_ALERTS` | Secrets masked server-side; near-miss alerts OFF by default |
| **Manage** | System Health | `/system-health` | `/api/system/health`, `/api/ops/telemetry`, `/api/flags` | — | FPS `"Not available"` before first job |
| **Manage** | Audit Log | `/audit-log` | `/api/ops/audit-log` | — | Tokens, webhooks & plates scrubbed (`[REDACTED]` / `[MASKED_PLATE]`) |
| **Manage** | Privacy | `/privacy` | `/api/incidents`, `/api/anpr/purge*` | `ROADGUARD_FLAG_ANPR_PRIVACY` | `admin` role when auth ON; renders `plate_masked` only |
| **Manage** | Users | `/users` | `/api/auth/users` | `ROADGUARD_FLAG_AUTH` | `admin` role only |
| **System** | Settings | `/settings` | `/api/config`, `/api/flags` | — | Sticky unsaved-changes bar; tokens write-only |
| **System** | Telegram Bot | `/telegram-bot` | `/api/telegram-bot/*` | `ROADGUARD_FLAG_TELEGRAM_BOT` | `admin` role when auth ON; chat IDs masked |
| **System** | Help & Documentation | `/about` | Static rules & honest scope | — | Documents rule weights and domain-shift limits |

### Design System Tokens & Primitives

- **Theme tokens** (`frontend/src/styles/tokens.css`, `frontend/tailwind.config.js`): dark & light CSS RGB channel variables (`--c-bg`, `--c-sidebar`, `--c-card`, `--c-elevated`, `--c-hover`, `--c-primary`, `--c-danger`, `--c-warning`, `--c-success`, `--c-info` and WCAG AA `*-text` pairs) verified at $\ge 4.5:1$ contrast by `tokens.test.ts` and `primitives.test.tsx`. Theme preference (`dark` / `light` / `system`) is applied pre-paint cleanly without SSR errors.
- **Shared primitives** (`frontend/src/components/ui/` & `frontend/src/components/`): `PageHeader`, `StatCard`, `StatusBadge`, `EmptyState`, `ErrorState`, `Skeleton`, `Toast`, `ConfirmDialog`, `DataTable`, `Tooltip`, `Kbd`, `HonestLabel`, `ErrorBoundary`, and `NotFound`. All transitions honor `prefers-reduced-motion`.

## Roadmap

| Part | Phase | Scope | Status | Git tag | Date |
|:-:|:-:|---|:-:|---|---|
| P1 | 10 | Inspect mode + 8 feature flags | ✅ DONE | `p1-baseline-bench` | 2026-12-22 |
| P2 | 12 | Probable cause + near-miss | ✅ DONE | `p2-cause-near-miss` | 2026-12-22 |
| P3 | 14 | DBSCAN hotspot clustering | ✅ DONE | `p3-dbscan-hotspots` | 2026-12-22 |
| P4 | 15 | Discord + Telegram alerts | ✅ DONE | `p4-discord-alerts` | 2026-12-22 |
| P5 | 11 | Dual-detector fusion | ✅ DONE | `p5-dual-detector` | 2026-12-22 |
| P6 | 13 | Per-camera speed calibration | ✅ DONE | `p6-speed-calibration` | 2026-12-22 |
| P7 | 11b | Isolated YOLO training pipeline | ✅ DONE | `p7-training-pipeline` | 2026-12-22 |
| P8 | 16 | ANPR + privacy controls | ✅ DONE | `p8-anpr-privacy` | 2026-12-22 |
| P9 | 17+18 | Docs, `evaluate.py`, Vercel + Docker deploy | ✅ DONE | `p9-docs-eval-deploy` | 2026-12-22 |
| P10 | Authentication | Argon2id + JWT auth, RBAC, `/login` & `/users` UI | ✅ DONE | `p10-auth-login` | 2026-12-23 |
| P11 | Two-way bot | Isolated two-way Telegram bot + `/telegram-bot` Admin UI | ✅ DONE | `p11-telegram-bot` | 2026-12-27 |
| P12 | Sidebar & pages | Grouped sidebar, palette auth, 9 operational/analytics pages | ✅ DONE | `p12-sidebar-pages` | 2026-12-27 |
| P13 | Tier 2 UX polish | Design tokens, primitives, Overview/Incidents/Settings/Live polish | ✅ DONE | `p13-ux-polish` | 2026-12-27 |

Source of truth: [`PROGRESS.md`](PROGRESS.md).

## Screenshots

UI captures from the built-in simulated demo (`SIMULATED DEMO - NOT REAL FOOTAGE`; full gallery in [`docs/screenshots/`](docs/screenshots/README.md)):

<table>
  <tr>
    <td width="50%" align="center"><img src="docs/screenshots/phase4-overview.png" alt="Overview Dashboard" /><br/><sub><b>Overview Dashboard</b></sub></td>
    <td width="50%" align="center"><img src="docs/screenshots/phase4-live-review.png" alt="Live Monitoring and Review" /><br/><sub><b>Live Monitoring &amp; Review</b></sub></td>
  </tr>
  <tr>
    <td width="50%" align="center"><img src="docs/screenshots/phase4-alert-countdown.png" alt="Incident Alert Countdown" /><br/><sub><b>Human-in-the-Loop Alert Countdown</b></sub></td>
    <td width="50%" align="center"><img src="docs/screenshots/phase4-webcam.png" alt="Live Webcam Feed" /><br/><sub><b>Webcam Detection Stream</b></sub></td>
  </tr>
</table>

<sub>To replace these with real-footage captures, add `dashboard.png`, `live-monitoring.png`, `incidents.png`, `incident-map.png`, `analytics.png`, `settings.png`, `login.png`, `users.png`, `review-queue.png`, `hotspots.png`, `cameras.png`, `alerts-center.png`, `system-health.png`, `audit-log.png`, `evaluation.png`, and `privacy.png` to `assets/` and link them here.</sub>

## Contributing

1. Fork the repo and create a branch.
2. Keep new capabilities optional, flag-gated, and OFF by default.
3. Run `python -m pytest tests -q` (backend) and `npm test && npm run typecheck` (frontend) before opening a PR.
4. Never commit `.env`, databases, tokens, or webhook URLs.

## License

This project's original source code is licensed under the **[MIT License](./LICENSE)**. Copyright (c) 2026 Meet Adraja.

> [!CAUTION]
> **License notes:** the MIT License covers **only this project's own code**. Third-party dependencies carry their own licenses. In particular, **`ultralytics` (`8.3.0`) is licensed under `AGPL-3.0`**, the pretrained **`yolov8n.pt` weights** carry Ultralytics' own terms, and **`react-leaflet` (`4.2.1`) uses `Hippocratic-2.1`**. Anyone redistributing, modifying, or publicly hosting this software should review those upstream terms independently.

<details>
<summary><b>Third-party software inventory (verified from installed package metadata)</b></summary>

| Package | Role | License |
|---|---|---|
| `fastapi` (`0.115.0`) | Backend REST and WebSocket framework | MIT |
| `uvicorn` (`0.30.6` pinned / `0.32.0` installed) | ASGI server | BSD-3-Clause |
| `pydantic` (`2.9.2` pinned / `2.13.4` installed) | Schema validation | MIT |
| `sqlalchemy` (`2.0.35` pinned / `2.0.49` installed) | ORM and SQL toolkit | MIT |
| `python-multipart` (`0.0.9` pinned / `0.0.12` installed) | Multipart upload parsing | Apache-2.0 |
| `opencv-python-headless` (`4.10.0.84` pinned / `4.11.0.86` installed) | Frame decoding, resizing, drawing, perspective math | Apache-2.0 |
| `ultralytics` (`8.3.0`) | YOLOv8 detection and weights loader | **AGPL-3.0** |
| `numpy` (`1.26.4`) | Array operations | BSD-3-Clause *(wheel bundles OpenBLAS/GCC helper libs)* |
| `requests` (`2.32.3` pinned / `2.32.5` installed) | Telegram and Discord HTTP delivery | Apache-2.0 |
| `reportlab` (`4.2.5` pinned / `5.0.0` installed) | PDF reports | BSD |
| `python-dotenv` (`1.0.1`) | `.env` loader | BSD-3-Clause |
| `websockets` (`13.1` pinned / `16.1` installed) | WebSocket transport | BSD-3-Clause |
| `imageio-ffmpeg` (`0.5.1` pinned / `0.6.0` installed) | Bundled `ffmpeg` wrapper for H.264 clips | BSD-2-Clause *(bundled `ffmpeg` carries its own FFmpeg license)* |
| `psutil` (`6.0.0` pinned / `7.2.2` installed) | CPU usage telemetry | BSD-3-Clause |
| `argon2-cffi` (`25.1.0`) | Argon2id password hashing (`ROADGUARD_FLAG_AUTH=true`) | MIT |
| `PyJWT` (`2.8.0`) | HS256 JWT tokens & scoped tickets (`ROADGUARD_FLAG_AUTH=true`) | MIT |
| `react` / `react-dom` (`^18.3.1`) | UI library | MIT |
| `react-router-dom` (`^6.26.2`) | Client routing | MIT |
| `framer-motion` (`^11.5.4`) | UI motion | MIT |
| `recharts` (`^2.12.7`) | Analytics charts | MIT |
| `leaflet` (`^1.9.4`) | Map engine | BSD-2-Clause |
| `leaflet.heat` (`^0.2.0`) | Heatmap layer (`LICENSE` verified) | BSD-2-Clause |
| `react-leaflet` (`^4.2.1`) | React bindings for Leaflet | **Hippocratic-2.1** |
| `react-leaflet-cluster` (`^2.1.0`) | Marker clustering (`LICENSE` verified) | MIT |
| `lucide-react` (`^0.445.0`) | Icon set | ISC |
| `clsx` (`^2.1.1`) | Class helper | MIT |
| `@fontsource-variable/inter` (`^5.3.2`) | Local UI font | OFL-1.1 |
| `tailwindcss` (`^3.4.10`) / `vite` (`^5.4.5`) / `vitest` (`^2.1.9`) | Styling, bundler, test runner | MIT |
| `typescript` (`^5.6.2`) | Type checking | Apache-2.0 |
| `easyocr` (`1.7.1`, `backend/requirements-optional.txt`) | Optional local plate OCR engine | Apache-2.0 |
| `paddleocr` *(optional ANPR fallback)* | Optional fallback plate OCR engine | **Unverified** *(not installed locally)* |
| `psycopg2-binary` (`2.9.9`, `backend/requirements-optional.txt`) | Optional PostgreSQL driver when `DATABASE_URL` is set | LGPL-3.0 |

</details>

<img src="assets/divider.svg" width="100%" alt="" />

<div align="center">

<h3>Built by <a href="https://github.com/adrajameet7805">Meet Adraja</a></h3>
<p>If RoadGuard AI helped you, please star the <a href="https://github.com/adrajameet7805/RoadGuard-AI">repo</a> ⭐</p>

<a href="#top">↑ Back to top</a>

<br/><br/>

<img src="assets/footer-wave.svg" alt="Footer wave" width="100%" />

</div>