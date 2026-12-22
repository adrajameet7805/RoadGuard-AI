# RoadGuard AI

An explainable, 100% free and open-source road accident detection system.
Upload dashcam or CCTV footage; it detects and tracks vehicles/pedestrians,
flags likely accidents using named, auditable rules (not a black-box
classifier), and gives you a live dashboard to review and confirm them.

No paid APIs. No cloud billing. No GPU required — it runs on a normal
laptop CPU.

---

## 1. Prerequisites

| Tool | Version | Check with |
|---|---|---|
| Python | 3.10–3.12 | `python3 --version` |
| Node.js | 18+ | `node --version` |
| npm | 9+ | `npm --version` |

~2 GB free disk space (Python packages + the YOLOv8n model, which is only
~6 MB itself, but `ultralytics`/`torch` pull in a few hundred MB of
dependencies).

---

## 2. Backend setup

```bash
cd roadguard-ai/backend

# Create and activate a virtual environment
python3 -m venv venv

# macOS / Linux:
source venv/bin/activate
# Windows (PowerShell):
# venv\Scripts\Activate.ps1
# Windows (cmd.exe):
# venv\Scripts\activate.bat

# Install dependencies
pip install -r requirements.txt

# (Optional) enable free Telegram alerts
cp .env.example .env
# then edit .env with your own bot token — see the comments in that file

# Start the API
uvicorn app.main:app --reload --port 8000
```

You should see Uvicorn start on `http://localhost:8000`. The **first**
request that touches the detector downloads `yolov8n.pt` (~6 MB) from
Ultralytics automatically — this needs internet once; after that it's
cached locally and works fully offline.

Open **http://localhost:8000/docs** — this is FastAPI's auto-generated,
interactive API documentation. You can try every endpoint from there
directly, which is useful for debugging without the frontend running.

### Run the backend tests

```bash
# still inside backend/, with the venv active
pip install -r requirements-dev.txt
pytest tests/ -v
```

These are unit tests against the accident rule engine using hand-built
synthetic track data — they run in milliseconds and don't need a video
file, a GPU, or even `ultralytics` installed, because `app/detection/types.py`
deliberately keeps the rule engine's data types decoupled from the YOLO
model-loading code. This is also a good file to walk through in a viva:
it directly demonstrates that every detection rule is independently testable.

---

## 3. Frontend setup

Open a **second terminal** (leave the backend running in the first one):

```bash
cd roadguard-ai/frontend
npm install
npm run dev
```

Open **http://localhost:5173**. The Vite dev server proxies `/api`,
`/media`, and `/ws` to the backend on port 8000 (see `vite.config.ts`), so
both must be running for the app to work.

### Production build

```bash
npm run build
```

This runs the full pipeline: client build → SSR build of the landing page
→ the prerender script that splices static landing-page HTML into
`dist/index.html` → cleanup. Preview it with:

```bash
npm run preview
```

---

## 4. Getting a sample video to test with

You don't need real CCTV. Any of these work:

1. **Kaggle accident/dashcam datasets** (free, made for exactly this kind
   of project) — search Kaggle for "Car Crash Dataset (CCD)" or "Accident
   Detection From CCTV Footage Dataset" and download a short clip.
2. **A dashcam compilation clip from YouTube**, downloaded for personal,
   non-distributed educational testing with a tool like `yt-dlp`. Keep
   clips short (15–30s) — the pipeline processes every frame, so shorter
   clips mean faster demos. Respect the source channel's terms; don't
   re-upload or redistribute the clip itself.
3. **Any traffic footage you film yourself** on a phone — great for
   demonstrating detection and tracking (boxes following cars) even if it
   never shows an actual accident.

Trim a clip to something short and road-relevant with `ffmpeg` if you
have it:

```bash
ffmpeg -i original.mp4 -ss 00:00:10 -t 00:00:20 -c copy data/sample_videos/clip1.mp4
```

### A note on getting an actual "accident" to show

Most ordinary driving footage has **zero** accidents in it — which is
correct and expected, not a bug. For a reliable demo:

- Use a clip that's specifically a crash/near-miss compilation (common
  on Kaggle's accident-detection datasets and on YouTube).
- Or, to demonstrate the alert **UI and workflow** even without a real
  crash in your footage, temporarily raise sensitivity on the Settings
  page (1.5–2.0×) so an ordinary hard brake or sharp turn is enough to
  trigger a Low/Medium-severity alert. This is a legitimate thing to show
  in a viva, framed honestly: *"here's the system correctly flagging an
  ambiguous event, and here's the confirm/false-alarm step that exists
  precisely because rule-based detection can't be 100% certain."*

---

## 5. First end-to-end test, step by step

With both servers running:

1. Go to `http://localhost:5173/upload`.
2. Drag in your clip (or click to browse). Optionally click the map to
   drop a location pin and give it a label.
3. Click **Start processing** — you're redirected to the Live Monitoring
   page immediately, with a `job_id` in the URL.
4. Watch the annotated video stream: bounding boxes with track IDs appear
   as detections come in, and a progress bar fills as the backend works
   through the file.
5. If a rule fires, an alert popup appears (with a short alarm beep) —
   click **Confirm** or **False alarm**. This writes the decision back to
   the incident's status in SQLite immediately.
6. Go to `/incidents` — your incident is listed, with its saved snapshot,
   its ~10-second clip (once the post-trigger buffer finishes writing),
   the 0–100 confidence score, and which specific rules triggered.
7. Go to `/dashboard` and `/analytics` to see it reflected in the KPIs,
   severity donut, timeline, and peak-hours chart.
8. If you set a location pin, check `/map` — it should appear as a
   colored marker.

---

## 6. Tuning and troubleshooting

| Symptom | What to do |
|---|---|
| Processing is slow on an older CPU | Raise `FRAME_SKIP` in `backend/app/config.py` (e.g. to `2` or `3`) to process every 2nd/3rd frame. Trade-off: slightly less precise tracking. |
| `ModuleNotFoundError: cv2` or similar | Your virtual environment isn't active, or `pip install -r requirements.txt` didn't finish — re-run both. |
| First run hangs on "downloading model" | That's the one-time YOLOv8n download — needs internet. If it fails, check your network/firewall allows `github.com` and retry. |
| Nothing happens in the browser console / CORS errors | Make sure the backend (port 8000) is running **before** you load the frontend — the Vite proxy needs a live target. |
| Live Monitoring page never connects | The `job_id` in the URL only exists for the backend process that created it — job state is **in-memory**, so restarting the backend invalidates any in-flight `job_id` (completed incidents already saved to SQLite are unaffected). Start a fresh upload. |
| No incidents ever trigger | Expected on calm footage — see the "accident" note in section 4 above. |
| Telegram alerts don't arrive | Check `/api/settings` (or the Settings page) — `telegram_configured` must be `true` (meaning `.env` has a token) **and** the toggle must be on. |

---

## 7. Project structure

See `docs/architecture.md` for the full annotated folder tree and data
flow diagram. In short: `backend/app/detection/` is the AI pipeline,
`backend/app/routers/` + `db/` is the API and storage, and
`frontend/src/pages/` is the dashboard UI — each built and explained in
the project report (`docs/report.md`).
