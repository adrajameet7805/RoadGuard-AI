# Prompt to continue RoadGuard AI in a new chat

Attach the project zip to the new chat, then paste everything below the line.

---

ROLE
You are a principal product designer and senior full-stack architect, continuing work on my project
"RoadGuard AI" (attached as a zip): an AI traffic-surveillance and accident-intelligence platform.
FastAPI + SQLite + OpenCV + YOLO (ultralytics) backend; React + TypeScript + Vite + Tailwind +
framer-motion + Recharts + react-leaflet frontend. 100% free/open source, runs on a laptop CPU.

SAFETY RULES (highest priority, unchanged from the start)
- Do NOT delete or rewrite working files without asking. Never drop tables or delete rows in migrations.
- DB changes are additive, numbered SQL migrations in backend/app/db/migrations (runner: app/db/migrate.py).
- Work ONE phase at a time. After each phase: list files added/edited, give the test command, then STOP
  and wait for me to say "next". Finish a phase completely so output is never truncated.
- Hard rules: no fake data presented as real (demo data carries a visible "Sample data" label); no fake
  progress; no dead buttons/placeholders/TODOs; every page has loading, empty and error states; never invent
  metrics ("Not available" + the reason instead); one main action per page.
- Be honest about what was and was NOT verified. Run the tests; mutation-test safety-critical behaviour
  (break the code on purpose and confirm a test fails). Verify UI in a real browser where possible.

START by reading docs/CONTINUE_PROMPT.md "CURRENT STATE" below, running the test commands to confirm the
numbers, and replying with a short report before changing anything. Then wait for "go".

## CURRENT STATE (what exists, what is verified)

Phase 1 DONE: migrations 0001-0003, multi-signal detector (backend/app/detection/signals.py: IoU-overlap onset,
sudden speed drop, stop-after-high-speed, abrupt direction change -> one 0-100 score -> Low/Medium/High;
persistence N frames, cooldown by place+tracks, min 2 agreeing signals), plain-language explanations
(explain.py), settings store (settings_store.py), action history (history.py).
Phase 2 DONE: background analysis service (one worker, queue), WebSocket /ws/jobs/{id} (replay for late
clients), /ws/webcam, evidence (annotated snapshot + ~10 s H.264 clip), safe uploads (extension, size,
magic bytes, decode check), Telegram sender (real HTTPS; "Send test message" endpoint), cameras CRUD,
/api/config, /api/system/health. Legacy routes (upload.py, video_processor.py, ws.py, settings.py) are
untouched on purpose.
Phase 3 DONE: design tokens (frontend/src/styles/tokens.css, dark + light, WCAG-AA tested), app shell
(sidebar, topbar, search palette Ctrl/Cmd+K, health pill, notifications, theme menu, shortcuts).
Phase 4 DONE: Overview (/api/overview) and Live Monitoring (video + boxes synced to the video clock, event
timeline, alert card with review countdown -> "Unverified", never auto-confirmed; webcam; labelled
SIMULATED DEMO via /api/demo/run). Box timeline served by /api/uploads/{id}/tracks, video by
/api/uploads/{id}/video (HTTP Range).
Phase 5 DONE (backend was already tested; frontend test gap is now closed):
  - Backend DONE + tested (12 tests, part of the full suite below): GET /api/incidents has sort_by
    (created_at|severity|confidence|status|location; severity sorts by meaning), sort_dir, upload_id,
    date_from/date_to (accepts Z/+05:30, stored as naive UTC), stable pagination.
  - Frontend DONE + unit-tested: lib/upload.ts, lib/incidentQuery.ts (unchanged from before).
  - Frontend pages/components (Upload.tsx, UploadDropzone/LocationPicker/LocationMap/RecentUploads,
    Incidents.tsx, IncidentFilters/IncidentsTable/IncidentDetail) are now ALSO covered by 75 new tests
    across 4 files: components/upload/__tests__/{UploadDropzone,LocationPicker}.test.tsx (dropzone
    validation/drag-drop/preview; location picker modes, nothing ever pre-selected, map wiring via a
    mocked LocationMap), pages/__tests__/upload.test.tsx (full page flow: validation, real-byte upload
    progress + cancel, server/network failure wording, live analysis via a real WebSocket, results vs.
    honest "no incidents found" vs. never-invented FPS, retry with a fresh socket, "would duplicate
    incidents" warning, cancelled-job discovery via socket-close->poll, Recent Analyses list),
    pages/__tests__/incidents.test.tsx (loading/empty/error/refresh-failure, debounced search, every
    filter incl. real UTC day conversion, Clear filters' exact scope, camera scoping, past-last-page
    redirect, column sorting + aria-sort, pagination edges, row and drawer actions, Escape closing the
    drawer AND returning focus to the triggering row).
    One real bug was found and fixed in the TEST HARNESS only (not app code): a `beforeEach(() =>
    stubXHR())` arrow function was implicitly returning stubXHR()'s return value, which Vitest then
    invoked as a bogus teardown callback; fixed to a block body. No application file was changed in
    Phase 5 finish-up, only test files plus frontend/src/test/utils.tsx (added FakeXHR/stubXHR).

Verified numbers at hand-off: frontend typecheck clean; 349 frontend tests passing (vitest, was 274);
production build OK; full backend suite 105 passing (~3.5 min). Phase 4 was verified end-to-end in headless
Chromium against the real backend (progress, alerts, countdown expiry, box/canvas pixel sync, webcam with
Chromium's fake camera) in an EARLIER session.

NOT verified anywhere yet: the real YOLO model (ultralytics was not installed in my sandbox; tests use a
stand-in detector and synthetic videos), accuracy on real dashcam footage, real Telegram delivery (tested
against a local fake server only), the app on your own machine, and — new gap from this session — the
Phase 5 pages were NOT re-verified in a real rendered browser at the six breakpoints/both themes: this
sandbox has no network path to a browser binary (Playwright's download host does not resolve; only a
package-registry allowlist is reachable), so only a dev-server smoke test (both routes return HTTP 200, no
runtime errors) and a code-level review of the responsive classes (flex-wrap, mobile-first grid-cols,
overflow-x-auto on the incidents table) were done. No markup/CSS was changed in this session, so there is
no NEW layout risk versus what Phase 3/4 already screenshotted — but a real visual pass on your own machine
(`npm run dev`, check /upload and /incidents at 320/360/390/820/1024/1440px in both themes) is still owed.

Phase 6 (Incident Map + Analytics) was STARTED but NOT implemented: in the previous session I re-read the
existing pages/IncidentMap.tsx end to end (it already has severity-coloured markers via L.divIcon, react-
leaflet-cluster clustering, a heatmap toggle using leaflet.heat, and filters out incidents with no
coordinates — but it has NO `?camera=` focus yet, and uses a client-side page_size:200 fetch rather than
real server-side map/hotspot filtering) and stopped before touching pages/Analytics.tsx, its backend route,
or writing any code. Nothing in Phase 6 has been changed yet.

## REMAINING WORK (do in this order, one phase at a time)

### Phase 5 (finish): Upload & Analyze + Incidents
Write the missing tests, then verify in a real browser (puppeteer-core + @sparticuz/chromium from npm works in
the sandbox; run servers and the browser inside ONE tool call, background processes die when a call ends;
install `uvicorn[standard]` / `websockets==13.1` or WebSockets silently fail).
Tests to write: dropzone (type/size/empty/multiple files, keyboard, drag highlight, preview + revoke URL),
location picker (typed coords, camera mode, map click via a mocked LocationMap, nothing pre-selected, errors),
Upload page flow with fake XHR + FakeWebSocket (blocked without location; upload progress; stages; results;
retry; cancel upload; cancel analysis; server 413/400 shown inline; history actions), Incidents page (URL
sync, debounced search = one request, sort headers + aria-sort, pagination, page-size, date range -> UTC
params, clear filters, "past the last page" redirect, empty vs no-match vs error states, row open via
keyboard, drawer content incl. plain explanation / clip / technical details / history, confirm / false
alarm / reopen, save-error handling, Esc closes and returns focus, sample + unverified badges).
Mutation-test: severity sort order, date->UTC conversion, "location required", confirm-error handling.
Browser checks: upload a real file through the UI; oversize/wrong-type rejected client-side; location map
click; incidents sort/filter/drawer; layout at 320/360/390/820/1024/1440 px in both themes.
Known gaps to decide: Incidents "virtualize long lists" is satisfied by server paging (max 100 rows/page); say so.

### Phase 6: Incident Map + Analytics
NOTE from the prior session: pages/IncidentMap.tsx already exists as a working EARLIER DRAFT, not a blank
slate — it already has severity-coloured L.divIcon markers, react-leaflet-cluster clustering, a leaflet.heat
heatmap toggle, and already filters out incidents with no coordinates (never guesses). What it is MISSING:
`?camera=ID` focus, a real "not on the map" list/count for located-vs-total (it silently drops unlocated
incidents from the view rather than showing them as excluded), and it fetches via a client-side
page_size:200 useIncidents call rather than a server-side map/hotspot endpoint. pages/Analytics.tsx also
already exists as a working earlier draft (peak hours, hotspots, an evaluation card) — but its evaluation
card is wired to GET /api/analytics/evaluation, which still reads the OLD synthetic docs/eval_results.json
(clearly labelled as synthetic in the file itself, so it is not lying, just stale). Decide whether
/api/overview's pattern of reading data/evaluation/latest.json (and honestly saying "Not available" when it
does not exist yet, since evaluate.py has not been built until Phase 8) should be reused for this endpoint
too, rather than inventing a second mechanism. Read both page files plus
backend/app/routers/{analytics,overview,incidents,cameras}.py before writing anything.

Map: large Leaflet + OpenStreetMap view, severity-coloured markers (red/amber/green = danger/warning/safe),
clustering (react-leaflet-cluster), popups with link to /incidents?open=ID, location filters, hotspot layer
(leaflet.heat), `?camera=ID` focuses a camera, cameras shown. Locations come ONLY from the camera record or the
upload form; never guess; incidents without coordinates are listed as "not on the map", not hidden.
Analytics: incidents over time, hourly distribution (user's timezone, say it is DETECTION time), severity,
hotspots, vehicle classes (class_names is now saved), confidence distribution (rule score, not probability),
by-status incl. "unverified" (the backend analytics endpoints still predate it; fix by_status).
Precision/recall/F1/confusion matrix ONLY from evaluate.py output (data/evaluation/latest.json) with dataset
name + run date; otherwise "Not available" + why. Remove/relabel the old synthetic docs/eval_results.json
served by /api/analytics/evaluation. Charts need text alternatives; consider bars instead of a smoothed line.

### Phase 7: Reports + Settings + Help + landing
Reports: filters (date range, severity, status, location); types: incident summary, single incident report,
analytics summary; PREVIEW before export; PDF + CSV generated by the BACKEND from real DB rows (reportlab is
already a dependency); report history from the `reports` table with filters used + re-download; every report
states its data source and any "Sample data" included. Add the "Reports" nav item (nav config:
frontend/src/lib/nav.ts) and breadcrumbs.
Settings page (rebuild; it still uses the legacy /api/settings): detection sensitivity, persistence N,
cooldown, process-every-Nth, min signals, false-alarm countdown, allowed formats/size limit (from
/api/config specs), camera management (name, lat/lng picked on a map or typed, source type), Telegram
(token + chat id, WORKING "Send test message" -> POST /api/telegram/test, token never shown back), theme
(dark/light/system), notification sound, Data: "Clear demo data" (delete is_sample rows + their files;
explicit confirm) and "Export database". Use the AA form-control border token (--c-border-strong).
Help & Documentation (rename of the About page): how detection works (rules, thresholds, limitations
written honestly: night, rain, occlusion, camera angle, low resolution, false-positive risk of rule-based
detection; the score is NOT a probability), supported formats, FAQ, keyboard shortcuts (render
lib/shortcuts.ts), architecture diagram, methodology, tech stack.
Landing page: semantic HTML, meta tags, Open Graph, JSON-LD, sitemap.xml, robots.txt (exists; verify and
target Lighthouse 95+). Retire or clearly deprecate the legacy routes only after asking me.

### Phase 8: evaluate.py + docs
backend/evaluate.py: run on a labelled folder of accident/ and normal/ clips; print precision, recall, F1,
confusion matrix, false alarms per hour; save results with dataset name + run date to
data/evaluation/latest.json (the Overview/Analytics read it); compare "rules only" vs "rules + fine-tuned
model" (show "Not available" and explain how to train one with Roboflow Universe / Kaggle if no fine-tuned
model exists). A script + checklist to download 3 free test videos and verify each before the demo.
README: setup commands, architecture diagram, screenshots section (docs/screenshots has synthetic-data
screenshots; replace with real ones), testing instructions, troubleshooting (ffmpeg, uvicorn[standard],
Node version, port 8000/5173).

### Phase 9: academic material
College report outline, results-table template, viva Q&A (explain each rule, thresholds, persistence,
cooldown, why a rule score is not a probability, limitations, ethics/privacy), slides outline, 3-minute demo
script that uses the simulated demo AND a real clip.

## COMMANDS
Backend:  cd backend && pip install -r requirements-dev.txt && python -m app.db.migrate &&
          python -m pytest tests -q          # ~3 min; WebSocket tests use Starlette's TestClient
          uvicorn app.main:app --port 8000
Frontend: cd frontend && npm install && npm test && npm run typecheck && npm run dev
Tests set ROADGUARD_DATA_DIR / ROADGUARD_DB_PATH to a temp folder (tests/conftest.py); they never touch your
real roadguard.db. Frontend tests run in TZ=Asia/Kolkata on purpose (makes timezone bugs visible).

## CONVENTIONS TO KEEP
- Colours only via CSS tokens (tokens.css); use *-text variants for text, *-solid for filled buttons.
- Dates from the API are UTC with a "Z"; display in the user's locale; send the browser's UTC offset when
  grouping by hour/day.
- A location is REQUIRED for uploads, the demo and the webcam, and is never guessed.
- Unknown/unmeasurable values are null in the API and "Not available" (+ reason) in the UI.
- Every safety-critical behaviour has a test that fails when the behaviour is broken.
