# RoadGuard AI — Architecture

> **Note:** This document outlines the core Phase 1 three-tier architecture. For Phases 2–10+ extensions (`migrations/`, `auth/`, `anpr.py`, Discord alerts, dual-detector, calibration, DBSCAN hotspots), see [`README.md`](../README.md) and [`INTEGRATION_MAP.md`](../INTEGRATION_MAP.md).

## System overview

Three tiers:

1. **AI/Vision engine (Python)** — reads video frame-by-frame with OpenCV,
   runs YOLOv8n (pretrained) for vehicle/pedestrian detection, tracks
   objects across frames with a custom centroid+IoU tracker, and runs an
   explainable, rule-based accident-inference layer on top of each track's
   motion history.
2. **Backend API (FastAPI + SQLite)** — REST endpoints for upload,
   incident CRUD, analytics, and CSV/PDF export; a WebSocket channel that
   streams live annotated frames and incident events while a video is
   being processed; SQLite persistence for every incident (snapshot path,
   clip path, timestamp, location, confidence, severity, status).
3. **Frontend (React + Vite + Tailwind)** — a SaaS-style dashboard:
   landing page, dashboard, live monitoring, incident map, incidents
   table, analytics, upload page, settings, and this project's own
   report/about page.

## Data flow

1. **Video input** — upload or webcam, sampled every `FRAME_SKIP`-th frame.
2. **YOLOv8 detection + tracking** — `yolov8n.pt` restricted to COCO
   classes `car, motorcycle, bus, truck, person, bicycle`; a custom
   centroid+IoU tracker (see `backend/app/detection/tracker.py`) assigns a
   persistent `track_id` and keeps a rolling history of each object's
   position, speed, and heading.
3. **Accident rule engine** — four independent, named rules (collision
   IoU spike between two different tracks, sudden speed drop, abrupt
   direction change, stopped-after-high-speed) each contribute weighted
   points to a 0–100 confidence score and a Low/Medium/High severity
   label. See `backend/app/detection/accident_rules.py`.
4. **FastAPI + SQLite** — on a positive, cooldown-deduplicated detection,
   a snapshot and a ~10-second clip (5s pre-trigger + 5s post-trigger,
   `backend/app/detection/clip_buffer.py`) are saved to disk and a row is
   written to SQLite with status `pending_review`.
5. **WebSocket live stream** — annotated frames and incident/clip-ready
   events are pushed to connected clients in real time
   (`backend/app/routers/ws.py`, bridged from the worker thread by
   `backend/app/jobs.py`).
6. **React dashboard** — consumes the REST API and WebSocket; the
   confirm/false-alarm step (Live Monitoring page) is the human-in-the-loop
   safety net for rule-based false positives.
7. **Telegram & Discord alerts (optional, free)** — when an incident is detected (`is_near_miss=False`), `backend/app/services/alerts.py` dispatches notifications in bounded background workers via Telegram (`backend/app/utils/telegram.py`) and optional Discord (`backend/app/utils/discord.py`).

## Folder tree

```
roadguard-ai/
├── backend/
│   ├── app/
│   │   ├── main.py                     # FastAPI app entrypoint, CORS, startup
│   │   ├── config.py                   # thresholds, paths, settings — single source of truth
│   │   ├── jobs.py                     # bridges background processing threads <-> WebSocket
│   │   ├── detection/
│   │   │   ├── types.py                # plain-data types (no heavy imports — unit-testable)
│   │   │   ├── detector.py             # YOLOv8 wrapper
│   │   │   ├── tracker.py              # custom centroid + IoU tracker
│   │   │   ├── accident_rules.py       # explainable rule engine
│   │   │   ├── video_processor.py      # orchestrates the above, per frame
│   │   │   └── clip_buffer.py          # rolling pre/post buffer -> snapshot + clip
│   │   ├── models/schemas.py           # Pydantic request/response models
│   │   ├── db/
│   │   │   ├── database.py             # SQLite engine/session
│   │   │   ├── models.py               # SQLAlchemy ORM models
│   │   │   └── crud.py                 # all query logic
│   │   ├── routers/
│   │   │   ├── incidents.py            # CRUD + filters + export
│   │   │   ├── upload.py               # video upload + background job kickoff
│   │   │   ├── analytics.py            # summary, peak hours, hotspots, evaluation
│   │   │   ├── settings.py             # sensitivity, telegram toggle
│   │   │   └── ws.py                   # WebSocket live stream
│   │   └── utils/
│   │       ├── telegram.py             # optional alert sender
│   │       ├── export.py               # CSV/PDF report generation
│   │       └── geo.py                  # hotspot grid helper
│   ├── tests/
│   │   └── test_accident_rules.py      # unit tests, no model/video needed
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── components/ (layout, ui, charts, map)
│   │   ├── pages/                      # all 9 pages
│   │   ├── hooks/                      # data-fetching + WebSocket hooks
│   │   ├── lib/                        # api client, types, SEO metadata
│   │   ├── entry-client.tsx            # hydrates the prerendered landing page
│   │   ├── entry-server.tsx            # build-time SSR entry (landing page only)
│   │   └── styles/
│   ├── scripts/prerender.mjs           # splices SSR output into dist/index.html
│   └── public/                         # favicon, OG image, sitemap.xml, robots.txt
├── data/ (sample_videos, uploads, snapshots, clips)
├── docs/ (architecture.md, report.md, screenshots)
└── README.md
```
