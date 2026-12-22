# RoadGuard AI

An explainable, 100% free and open-source road accident detection and traffic-intelligence platform.
Upload dashcam/CCTV footage or stream a webcam; RoadGuard AI detects and tracks vehicles and road users on a laptop CPU, flags likely accidents using transparent multi-signal rules (not a black-box score), records snapshot + H.264 clip evidence, and provides live review, interactive mapping, analytics, PDF/CSV reports, and optional Telegram/Discord alerts.

Additional advanced capabilities (frame inspection, probable cause, near-miss tracking, DBSCAN hotspots, Discord alerts, dual-detector fusion, speed calibration, and ANPR with privacy controls) are included behind OFF-by-default environment feature flags. See [docs/WHATS_NEW_AND_VIVA.md](docs/WHATS_NEW_AND_VIVA.md).

No paid APIs. No cloud billing. No GPU required.

---

## 1. Prerequisites

| Tool | Version | Check with |
|---|---|---|
| Python | 3.10–3.12 | `python --version` |
| Node.js | 18+ (20 LTS recommended) | `node --version` |
| npm | 9+ | `npm --version` |

~2 GB free disk space (Python packages including `ultralytics`/`torch` + the ~6 MB `yolov8n.pt` weights downloaded on first real detection run).

---

## 2. Setup commands

### Backend (FastAPI + SQLite + OpenCV + YOLOv8n)

```bash
cd backend

# Create and activate a virtual environment
python -m venv venv
# Linux / macOS:
source venv/bin/activate
# Windows (PowerShell):
venv\Scripts\Activate.ps1

# Install dependencies and apply additive SQLite migrations
pip install -r requirements.txt
python -m app.db.migrate

# (Optional) Configure Telegram bot env vars (or set them later in Settings)
cp .env.example .env

# Start API server (port 8000)
uvicorn app.main:app --reload --port 8000
```

Interactive API docs are available at **http://localhost:8000/docs**.

### Frontend (React + TypeScript + Vite + Tailwind)

Open a **second terminal** while the backend stays running:

```bash
cd frontend
npm install
npm run dev
```

Open **http://localhost:5173** (Vite proxies `/api`, `/media`, and `/ws` to `http://localhost:8000`).

### Production build (client + SSR landing prerender)

```bash
cd frontend
npm run build
npm run preview
```

---

## 3. Architecture

```mermaid
flowchart LR
    SRC["Sources: Video Upload / Webcam / Simulated Demo"] --> DEC["OpenCV + YOLOv8n (CPU)"]
    DEC --> TRK["Centroid + IoU Tracker"]
    TRK --> SIG["Multi-Signal Rule Engine (4 rules, persistence N, cooldown, min >= 2 signals)"]
    SIG --> EVD["Evidence Recorder (Annotated JPEG + ~10s H.264 MP4)"]
    SIG --> DB["FastAPI + SQLite (WAL, versioned migrations, action_history)"]
    EVD --> DB
    DB --> WS["WebSocket Streams (/ws/jobs/{id}, /ws/webcam)"]
    DB --> API["REST API (Overview, Incidents, Map, Analytics, Reports, Config)"]
    DB --> TG["Telegram Bot API (optional free alerts)"]
    WS --> UI["React Dashboard (Live Review -> Confirm / False Alarm / Unverified)"]
    API --> UI
```

Key design principles:
- **Explainable 0–100 rule score (not a probability):** `collision_overlap` (45), `sudden_speed_drop` (25), `stopped_after_high_speed` (25), `abrupt_direction_change` (15), clamped to 100.
- **Human-in-the-loop safety:** expired review countdowns transition to **`Unverified`**, never auto-confirmed.
- **Honesty:** unmeasurable values return `null` (`"Not available"` + reason in the UI), coordinates are never guessed (`"Not on the map"` list), and simulated demos carry a visible **`Sample data`** badge.

See [docs/architecture.md](docs/architecture.md) for the full folder tree and module breakdown.

---

## 4. Download test clips & pre-demo checklist

Download and validate 3 free, open-license test clips into `data/sample_videos/`:

```bash
cd backend
python scripts/download_test_clips.py
# Or start with only the ~0.3 MB Ultralytics traffic clip:
python scripts/download_test_clips.py --small-only
# Re-verify existing clips without downloading:
python scripts/download_test_clips.py --verify-only
```

Follow [docs/demo-checklist.md](docs/demo-checklist.md) to verify each clip end-to-end before a live demo or viva.

---

## 5. Screenshots

Current UI captures live in [docs/screenshots/](docs/screenshots/README.md):
- App shell (dark/light, global search, mobile drawer): `phase3-shell-dark.png`, `phase3-shell-light.png`, `phase3-global-search.png`, `phase3-mobile-drawer.png`
- Live monitoring, alert countdown, webcam, overview: `phase4-live-review.png`, `phase4-alert-countdown.png`, `phase4-webcam.png`, `phase4-overview.png`

> **Note:** The screenshots currently in `docs/screenshots/` were captured using synthetic test clips and Chromium's fake camera. After running the real test clips on your machine via [docs/demo-checklist.md](docs/demo-checklist.md), replace them with captures from real footage (including `/map`, `/analytics`, `/reports`, and `/settings`).

---

## 6. Testing & offline evaluation

### Backend test suite

```bash
cd backend
pip install -r requirements-dev.txt
python -m pytest tests -q
```

Tests automatically isolate `ROADGUARD_DATA_DIR` and `ROADGUARD_DB_PATH` to a temporary directory (`tests/conftest.py`) and never touch your real `roadguard.db`.

### Frontend test suite, typecheck & build

```bash
cd frontend
npm test
npm run typecheck
npm run build
```

Frontend tests intentionally run in `TZ=Asia/Kolkata` (`src/test/setup.ts`) so UTC-to-local conversion bugs fail loudly.

### Offline labelled evaluation (`evaluate.py`)

Place labelled clips into `<dataset_dir>/accident/` and `<dataset_dir>/normal/` (or under `<dataset_dir>/test/{accident,normal}` with `--split test` for a held-out split), then run:

```bash
cd backend
python evaluate.py --dataset-dir ../data/eval_dataset --split test --dataset-name "My-Eval-Set"
```

This prints **Accuracy**, **Precision**, **Recall**, **F1 score**, **Confusion matrix**, **False alarms per hour**, and a per-mode breakdown (`rules_only`, `rules_plus_near_miss`, and `rules_plus_finetuned`), writing `data/evaluation/latest.json` (read live by **Overview** and **Analytics**).

If you do not have a fine-tuned model yet, `rules_plus_finetuned` reports `"Not available"` and points to the Roboflow / Kaggle training workflow. To train custom weights cleanly without data leakage (and on a free Colab/Kaggle GPU — laptop CPU training is impractical), see [`training/README.md`](training/README.md) and pass `--fine-tuned-model path/to/best.pt`.

---

## 7. Optional feature flags & deployment

- **Feature flags:** All 8 experimental flags (`ROADGUARD_FLAG_*`) default to `false`. Inspect active flags via `GET /api/flags` or on the Settings page, and enable them only in `backend/.env` or your host environment variables (see [`.env.example`](.env.example)).
- **Cloud / hybrid deployment:**
  - **Frontend on Vercel:** [`frontend/vercel.json`](frontend/vercel.json) + `VITE_API_BASE_URL` pointing to your backend URL.
  - **Backend on Hugging Face Spaces:** [`backend/Dockerfile`](backend/Dockerfile) (CPU, port `7860`, health check on `/api/health`) + `CORS_ORIGINS` and optional `DATABASE_URL` (PostgreSQL recommended for persistence on free ephemeral containers).
  - **Laptop + Cloudflare Tunnel fallback:** run the backend locally (`uvicorn app.main:app --port 8000`) and expose it over HTTPS/WSS with `cloudflared tunnel --url http://localhost:8000`.
  - Full step-by-step setup & honest limitations: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

---

## 8. Troubleshooting

| Issue | Cause & Fix |
|---|---|
| **Evidence clips don't play in browser** | OpenCV's default `.mp4` codec (`mp4v`) is not playable in many browsers. RoadGuard AI uses `ffmpeg` (bundled via `imageio-ffmpeg`) to re-encode clips to H.264. Check `/api/system/health` (`clips_playable_in_browser.available`). If `false`, reinstall `imageio-ffmpeg==0.5.1` or install system `ffmpeg` on `PATH`. |
| **WebSocket `/ws/jobs/{id}` or `/ws/webcam` fails or disconnects immediately** | Plain `uvicorn` without WebSocket extras silently rejects WS upgrades. Install `uvicorn[standard]==0.30.6` and `websockets==13.1` (both in `requirements.txt`). |
| **`npm run build` or Vite fails on Node version** | Use **Node.js 18+** (Node 20 LTS recommended; tested on Node 24 as well). Run `node --version` to check. |
| **Port 8000 or 5173 already in use** | Stop the conflicting process or change ports: `uvicorn app.main:app --port 8001` and update the proxy target in `frontend/vite.config.ts` (`server.proxy`). Ensure the backend on port 8000 is started before opening `http://localhost:5173`. |
| **First upload hangs on model load** | `yolov8n.pt` (~6 MB) downloads from Ultralytics on first real run (`ultralytics` installed). Ensure internet access for the first run; subsequent runs use the local cache offline. |
| **Zero accidents detected on normal driving clips** | Expected behaviour — ordinary traffic should produce 0 alerts. Use a collision clip or the simulated demo (`Live Monitoring -> Simulated demo`) to verify alerting, or check [docs/demo-checklist.md](docs/demo-checklist.md). |
