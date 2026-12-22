# RoadGuard AI — Deployment Guide (Free / Open-Source Stack)

RoadGuard AI can run completely on your local machine, or with a split public deployment:
1. **Frontend (React + Vite SPA)** on **Vercel** (`frontend/vercel.json`)
2. **Backend (FastAPI + YOLOv8n CPU)** either:
   - **Option A:** Containerized on **Hugging Face Spaces** (Docker SDK, free CPU tier, port `7860`) using [`backend/Dockerfile`](../backend/Dockerfile), OR
   - **Option B (Fallback):** Running locally on your laptop + exposed securely over HTTPS/WSS via **Cloudflare Tunnel** (`cloudflared`).

> **Important limitation:** Running YOLOv8n video analysis and SQLite on a free Hugging Face Space CPU container uses **ephemeral container storage** (local files reset when the Space rebuilds/sleeps) unless `DATABASE_URL` points to an external PostgreSQL database. For persistent local evidence clips + SQLite + webcam/local throughput with zero container resets, the **Laptop + Cloudflare Tunnel** fallback is recommended.

---

## 1. Environment variables overview

Copy [`../.env.example`](../.env.example) (combined reference) or [`../backend/.env.example`](../backend/.env.example) (backend).

| Variable | Where set | Default | Purpose |
|---|---|---|---|
| `VITE_API_BASE_URL` | Vercel / Frontend build | `""` (empty) | Backend origin, e.g. `https://your-user-roadguard.hf.space`. Empty locally so Vite proxies `/api`, `/media`, `/ws`. |
| `CORS_ORIGINS` | Backend runtime | `*` | Comma-separated allowed browser origins, e.g. `https://your-app.vercel.app,http://localhost:5173`. |
| `DATABASE_URL` | Backend runtime | `sqlite:///.../roadguard.db` | Optional external SQLAlchemy URL (e.g. `postgresql://...`). Normalizes `postgres://` automatically. |
| `ROADGUARD_DATA_DIR` | Backend runtime | `data/` (Docker: `/app/data`) | Directory for uploads, snapshots, clips, tracks, and PDF/CSV reports. |
| `ROADGUARD_DB_PATH` | Backend runtime | `backend/roadguard.db` | SQLite file path when `DATABASE_URL` is unset or SQLite. |
| `ROADGUARD_FLAG_*` | Backend runtime | `false` | 8 feature flags (all **OFF** by default). Enable only what you need. |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `DISCORD_WEBHOOK_URL` | Backend runtime | empty | Optional free alert channels (kept out of git and masked in UI/logs). |

> **PostgreSQL driver note:** SQLite works out of the box with zero extra dependencies (`run_migrations` applies additive SQL migrations on startup). If you point `DATABASE_URL` at an external PostgreSQL instance, ensure `psycopg2-binary` is installed in the backend environment; tables are initialized cleanly via SQLAlchemy `Base.metadata.create_all` without running SQLite-specific `.sql` files.

---

## 2. Backend Option A — Hugging Face Spaces (Docker)

1. Create a new Space on Hugging Face choosing **Docker** (blank template), free CPU hardware (`2 vCPU / 16 GB RAM`).
2. Push/copy the `backend/` directory to the Space repository (note `backend/Dockerfile` builds from `backend/` context, exposes port `7860`, runs as non-root `user` UID `1000`, and defines a `HEALTHCHECK` against `/api/health`).
   - If you deploy from the repo root using HF `app_file` / Docker subpath, set the Space Docker context to `backend/` (or build locally first: `docker build -t roadguard-backend backend/`).
3. In **Space Settings -> Variables and secrets**, set:
   - `CORS_ORIGINS=https://your-vercel-domain.vercel.app,http://localhost:5173`
   - Optional `DATABASE_URL`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `DISCORD_WEBHOOK_URL`, and desired `ROADGUARD_FLAG_*` variables.
4. Once built, verify:
   - `GET https://<your-space>.hf.space/api/health` returns `{"status": "ok", "service": "RoadGuard AI backend"}`.
   - `GET https://<your-space>.hf.space/api/system/health` shows `database.ok: true`.

---

## 3. Backend Option B (Fallback) — Laptop + Cloudflare Tunnel

Use this when you want persistent local SQLite + snapshots/clips on disk or faster laptop CPU hardware without external Postgres:

1. Start the backend locally with CORS set for your Vercel URL:
   ```bash
   cd backend
   # Windows PowerShell example:
   $env:CORS_ORIGINS="https://your-vercel-domain.vercel.app,http://localhost:5173"
   python -m app.db.migrate
   uvicorn app.main:app --host 127.0.0.1 --port 8000
   ```
2. Expose port `8000` over HTTPS/WSS using the free Cloudflare Tunnel client (`cloudflared`):
   ```bash
   cloudflared tunnel --url http://127.0.0.1:8000
   ```
3. Copy the printed `https://<random>.trycloudflare.com` URL (or your named tunnel domain) and use it as `VITE_API_BASE_URL` on Vercel. Note that Quick Tunnels generate a new URL each time you restart `cloudflared`; create a free named tunnel for a stable URL.

---

## 4. Frontend — Vercel Deployment

[`frontend/vercel.json`](../frontend/vercel.json) configures Vite builds, SPA client-side route rewrites (`/(.*) -> /index.html`), and baseline security headers.

1. Import the GitHub repository in Vercel.
2. Set **Root Directory** to `frontend`.
3. Add environment variable:
   - `VITE_API_BASE_URL` = `https://<your-space>.hf.space` (or your Cloudflare Tunnel `https://...` URL, with **no trailing slash**).
4. Deploy. All API calls (`/api/...`), evidence media (`/media/...`), downloads (`/api/incidents/export/...`, `/api/reports/...`, `/api/system/export-db`), and WebSockets (`/ws/...`) resolve cleanly against `VITE_API_BASE_URL`.
5. Open the deployed site, verify the **Health** pill turns green (`/api/health` + `/api/system/health` + WebSocket `/ws/jobs/healthcheck`), and test the simulated demo or upload flow.
