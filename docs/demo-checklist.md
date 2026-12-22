# RoadGuard AI — Pre-Demo Verification Checklist

Run through this checklist before any live demonstration or viva so you know every video file, browser player, WebSocket stream, and export works on your machine.

## 1. Download and verify the 3 free test clips

From `backend/` (with your virtual environment active):

```bash
python scripts/download_test_clips.py
```

If you want to start with only the tiny `~0.3 MB` traffic clip first:

```bash
python scripts/download_test_clips.py --small-only
```

And to re-verify clips already in `data/sample_videos/`:

```bash
python scripts/download_test_clips.py --verify-only
```

| File | Source / License | Purpose in demo |
|---|---|---|
| `ultralytics_traffic_demo.mp4` | Ultralytics official release asset | Fast vehicle detection & tracking check (normal traffic, 0 accidents) |
| `dashcam_collision_lapd.webm` | Wikimedia Commons (public domain) | Real intersection collision clip (accident flagging + snapshot + ~10 s H.264 clip) |
| `dashcam_normal_driving.webm` | Wikimedia Commons (CC) | Negative control (normal driving; checks false-alarm rate) |

> **Tip:** The two Wikimedia clips are ~76–124 MB full recordings. For faster CPU demos, trim a 15–20 s segment with `ffmpeg`:
> ```bash
> ffmpeg -i data/sample_videos/dashcam_collision_lapd.webm -ss 00:00:05 -t 00:00:20 -c:v libx264 -an data/sample_videos/crash_short.mp4
> ```

---

## 2. Verify backend & frontend health

- [ ] Backend running on `http://localhost:8000` (`uvicorn app.main:app --port 8000`)
- [ ] Frontend running on `http://localhost:5173` (`npm run dev`)
- [ ] Visit `http://localhost:8000/api/system/health` and confirm:
  - `database.ok` is `true`
  - `model.loaded` is `true` (`yolov8n`)
  - `clips_playable_in_browser.available` is `true`
- [ ] Open `http://localhost:5173/dashboard` and confirm the topbar Health pill is green and WebSocket is `Connected`.

---

## 3. Verify each clip end-to-end in the UI

For each of the 3 clips on `http://localhost:5173/upload`:

- [ ] Try submitting without a location — confirm the form blocks submission and requires a map pin, typed coordinates, or saved camera.
- [ ] Pick a real location pin on the map, upload the clip, and confirm real byte upload progress and live WebSocket stage progress.
- [ ] On `Live Monitoring`, verify bounding boxes track vehicles in sync with the video clock.
- [ ] On the collision clip:
  - [ ] Confirm the alert card appears with plain-language explanation, rule score (not a probability), and review countdown.
  - [ ] Verify letting the countdown expire sets status to **`Unverified`** (never auto-confirmed).
  - [ ] On a second incident or via `/incidents`, verify **Confirm** / **False alarm** updates status and writes to Action History, and the ~10 s H.264 clip plays in the browser.
- [ ] On `/map`, verify located incidents appear with severity colours, `?camera=ID` focuses saved cameras, and any unlocated incidents appear under **Not on the map**.
- [ ] On `/analytics`, verify charts load in your local timezone, `"Unverified"` appears in status breakdown, and **Detection accuracy** displays **"Not available"** until `python evaluate.py` has been run.
- [ ] On `/reports`, preview an **Incident summary** report, export both **PDF** and **CSV**, and verify the data source / `"Sample data"` notice and **Re-download** in Report History.
