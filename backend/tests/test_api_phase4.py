"""
Phase 4 backend: simulated demo, video streaming (HTTP Range), box timeline, Overview.
Run:  cd backend && pytest tests/test_api_phase4.py -v
"""
import datetime as dt
import json
import random
import sqlite3
import time
from pathlib import Path

import pytest

from helpers import crash_frames
from test_api_phase2 import client, post_video, wait_done, wait_idle, incidents_of, LAT, LNG  # noqa: F401  (fixtures)

from app.config import DB_PATH
from app.services import track_store

DEMO_LOC = {"location_lat": LAT, "location_lng": LNG, "location_label": "Demo junction"}


def run_demo(client, body=None):
    r = client.post("/api/demo/run", json=DEMO_LOC if body is None else body)
    assert r.status_code == 202, r.text
    return r.json()["job_id"], wait_done(client, r.json()["job_id"])


def stored_path(upload_id):
    with sqlite3.connect(DB_PATH) as db:
        return Path(db.execute("SELECT stored_path FROM uploads WHERE id=?", (upload_id,)).fetchone()[0])


# ------------------------------------------------------------------ simulated demo
def test_demo_needs_a_location_like_any_upload(client):
    r = client.post("/api/demo/run", json={})
    assert r.status_code == 422 and "Location is required" in r.json()["detail"]


def test_demo_raises_exactly_the_two_designed_incidents_and_is_labelled_sample(client):
    job, up = run_demo(client)
    assert up["status"] == "completed" and up["source_type"] == "simulated_demo" and up["is_sample"] is True
    assert up["frames_total"] == 720 and up["incidents_found"] == 2

    inc = sorted(incidents_of(client, job), key=lambda i: i["onset_timestamp_seconds"])
    assert [(i["severity"], i["short_label"]) for i in inc] == [
        ("High", "overlap + speed drop + sudden stop"),
        ("Medium", "speed drop + sudden stop + sharp turn")]
    assert [i["confidence"] for i in inc] == [95, 65]
    assert all(i["is_sample"] is True and i["source_type"] == "simulated_demo" for i in inc)
    assert all(i["clip_url"] and client.get(i["clip_url"]).status_code == 200 for i in inc)
    # ordinary traffic produced no incident: 6 vehicles drove, only the 2 that crashed alerted
    assert {i["location_label"] for i in inc} == {"Demo junction"}


def test_demo_reports_no_model_confidence_because_it_has_none(client):
    job, _ = run_demo(client)
    frames = client.get(f"/api/uploads/{job}/tracks", params={"start": 0, "end": 30}).json()
    boxes = [k for f in frames["frames"] for k in f["k"]]
    assert frames["simulated"] is True and boxes
    assert all(k[2] is None for k in boxes)                    # null, never an invented number
    assert {k[1] for k in boxes} == {"car", "truck"}


def test_demo_with_a_camera(client):
    cam = client.post("/api/cameras", json={"name": "Demo cam", "latitude": 12.5, "longitude": 77.5,
                                            "source_type": "simulated_demo"}).json()
    job, up = run_demo(client, {"camera_id": cam["id"]})
    inc = incidents_of(client, job)[0]
    assert (inc["location_lat"], inc["location_lng"], inc["camera_id"]) == (12.5, 77.5, cam["id"])


# ------------------------------------------------------------------ box timeline
def test_tracks_timeline_is_ordered_windowed_and_flags_only_after_the_alert(client):
    job, _ = run_demo(client)
    full = client.get(f"/api/uploads/{job}/tracks", params={"start": 0, "end": 30}).json()
    ts = [f["t"] for f in full["frames"]]
    assert len(ts) == 360 and ts == sorted(ts) and ts[0] == 0 and ts[-1] < 24      # every 2nd of 720 frames
    assert (full["width"], full["height"]) == (640, 360)
    assert full["next_start"] is None and full["status"] == "completed"

    win = client.get(f"/api/uploads/{job}/tracks", params={"start": 6, "end": 8}).json()["frames"]
    assert win and all(6 <= f["t"] < 8 for f in win) and len(win) == 30

    first_flag = min(f["t"] for f in full["frames"] if any(k[7] for k in f["k"]))
    alert_t = min(i["timestamp_seconds"] if "timestamp_seconds" in i else i["video_timestamp_seconds"]
                  for i in incidents_of(client, job))
    assert first_flag > 6.7                                     # nothing is highlighted before the crash is recognised
    assert client.get("/api/uploads/nope/tracks").status_code == 404


def test_track_store_bisect_matches_brute_force_and_pages_without_loss(tmp_path):
    path = tmp_path / "t.jsonl"
    with path.open("w") as f:
        for i in range(5000):
            f.write(json.dumps({"t": round(i / 15, 3), "f": i, "w": 640, "h": 360, "k": []}) + "\n")
        f.write('{"t": 333.4, "f": 5000, "w": 64')                 # half-written last line (job still running)
    rnd = random.Random(1)
    for _ in range(40):
        s = rnd.uniform(0, 340); e = s + rnd.uniform(0.1, 20)
        got = [x["t"] for x in track_store.read_window(path, s, e)["frames"]]
        assert got == [round(i / 15, 3) for i in range(5000) if s <= round(i / 15, 3) < e]
    paged, start = [], 0.0
    while start is not None:                                       # follow next_start with a tiny limit
        w = track_store.read_window(path, start, 400, limit=700)
        paged += [x["f"] for x in w["frames"]]
        start = w["next_start"]
    assert paged == list(range(5000))
    assert track_store.read_window(tmp_path / "missing.jsonl", 0, 10)["frames"] == []


# ------------------------------------------------------------------ video streaming
def test_video_streaming_supports_range_requests_exactly(client):
    job, _ = run_demo(client)
    data = stored_path(job).read_bytes()
    size = len(data)

    full = client.get(f"/api/uploads/{job}/video")
    assert full.status_code == 200 and full.content == data
    assert full.headers["accept-ranges"] == "bytes" and full.headers["content-type"] == "video/mp4"
    assert full.headers["content-length"] == str(size)

    part = client.get(f"/api/uploads/{job}/video", headers={"Range": "bytes=0-99"})
    assert part.status_code == 206 and part.content == data[:100]
    assert part.headers["content-range"] == f"bytes 0-99/{size}" and part.headers["content-length"] == "100"

    mid = client.get(f"/api/uploads/{job}/video", headers={"Range": "bytes=1000-1999"})
    assert mid.status_code == 206 and mid.content == data[1000:2000]

    tail = client.get(f"/api/uploads/{job}/video", headers={"Range": "bytes=1000-"})       # what browsers send to seek
    assert tail.status_code == 206 and tail.content == data[1000:]
    assert tail.headers["content-range"] == f"bytes 1000-{size - 1}/{size}"

    last = client.get(f"/api/uploads/{job}/video", headers={"Range": "bytes=-50"})
    assert last.status_code == 206 and last.content == data[-50:]

    over = client.get(f"/api/uploads/{job}/video", headers={"Range": f"bytes=0-{size * 10}"})   # end is clamped
    assert over.status_code == 206 and over.content == data
    assert over.headers["content-range"] == f"bytes 0-{size - 1}/{size}"           # the HEADERS must be true too,
    assert over.headers["content-length"] == str(size) and int(over.headers["content-length"]) == len(over.content)


def test_a_range_that_starts_beyond_the_file_is_416_even_with_an_explicit_end(client):
    job, _ = run_demo(client)
    size = stored_path(job).stat().st_size
    for header in (f"bytes={size}-{size + 100}", f"bytes={size + 5}-{size + 500}", f"bytes={size}-"):
        r = client.get(f"/api/uploads/{job}/video", headers={"Range": header})
        assert r.status_code == 416 and r.headers["content-range"] == f"bytes */{size}", header
    assert client.get(f"/api/uploads/{job}/video", headers={"Range": f"bytes={size - 1}-{size + 100}"}).status_code == 206   # last byte is valid


@pytest.mark.parametrize("header", ["bytes=99999999999-", "bytes=5-2", "bytes=abc-def", "items=0-5", "bytes=0-5,10-20", "bytes=-0"])
def test_unsatisfiable_or_malformed_ranges_get_416(client, header):
    job, _ = run_demo(client)
    r = client.get(f"/api/uploads/{job}/video", headers={"Range": header})
    assert r.status_code == 416 and r.headers["content-range"].startswith("bytes */")


def test_video_404s_are_clear(client):
    assert client.get("/api/uploads/nope/video").status_code == 404
    job, _ = run_demo(client)
    stored_path(job).unlink()
    r = client.get(f"/api/uploads/{job}/video")
    assert r.status_code == 404 and "no longer on the server" in r.json()["detail"]


# ------------------------------------------------------------------ overview
def test_empty_overview_never_invents_numbers(client):
    o = client.get("/api/overview").json()
    k = o["kpis"]
    assert (k["total_incidents"], k["high_severity"], k["videos_processed"]) == (0, 0, 0)
    assert k["avg_confidence"] is None                                           # not 0%
    assert o["performance"]["avg_fps"] is None and "Not available" in o["performance"]["avg_fps_note"]
    assert o["performance"]["incidents_per_video"] is None
    assert o["performance"]["accuracy"]["available"] is False and "evaluate.py" in o["performance"]["accuracy"]["reason"]
    assert len(o["trend"]) == 14 and all(d["count"] == 0 for d in o["trend"]) and len(o["hourly"]) == 24
    assert o["recent"] == [] and o["latest_upload"] is None and o["sample"] == {"incidents": 0, "uploads": 0}


def test_overview_counts_and_the_sample_data_toggle(client):
    real = wait_done(client, post_video(client, crash_frames(after=100)).json()["job_id"])        # 1 real High incident
    run_demo(client)                                                                              # +2 sample incidents

    both = client.get("/api/overview").json()
    assert both["kpis"]["total_incidents"] == 3 and both["kpis"]["high_severity"] == 2
    assert both["kpis"]["videos_processed"] == 2 and both["severity"] == {"Low": 0, "Medium": 1, "High": 2}
    assert both["sample"] == {"incidents": 2, "uploads": 1}
    assert both["kpis"]["avg_confidence"] == round((95 + 95 + 65) / 3, 1)

    only_real = client.get("/api/overview", params={"include_sample": "false"}).json()
    assert only_real["kpis"]["total_incidents"] == 1 and only_real["kpis"]["videos_processed"] == 1
    assert only_real["kpis"]["avg_confidence"] == 95 and only_real["include_sample"] is False
    assert only_real["sample"] == {"incidents": 2, "uploads": 1}                  # still reported, so the UI can say what is hidden
    assert [r["id"] for r in only_real["recent"]] == [i["id"] for i in incidents_of(client, real["id"])]
    assert only_real["latest_upload"]["id"] == real["id"]

    p = both["performance"]
    assert p["videos_analysed"] == 2 and p["frames_analysed"] > 0 and p["detections"] > 0 and p["avg_fps"] > 0
    assert p["incidents_per_video"] == 1.5
    assert len(both["recent"]) == 3 and both["recent"][0]["plain_explanation"]


@pytest.mark.parametrize("offset", [0, 330, -300, 765])
def test_hours_and_days_use_the_browsers_timezone_not_utc(client, offset):
    wait_done(client, post_video(client, crash_frames(after=100)).json()["job_id"])
    now_local = dt.datetime.utcnow() + dt.timedelta(minutes=offset)
    o = client.get("/api/overview", params={"tz_offset_minutes": offset}).json()
    assert o["hourly"][now_local.hour]["count"] == 1 and sum(h["count"] for h in o["hourly"]) == 1
    assert o["trend"][-1] == {"date": now_local.date().isoformat(), "count": 1}
    assert "DETECTED" in o["hourly_basis"]
    assert client.get("/api/overview", params={"tz_offset_minutes": 99999}).status_code == 422


def test_overview_trend_respects_days_and_zero_fills(client):
    o = client.get("/api/overview", params={"days": 7}).json()
    assert len(o["trend"]) == 7 and o["trend"][0]["date"] < o["trend"][-1]["date"]


def test_incidents_can_be_filtered_to_one_video(client):
    a, _ = run_demo(client)
    b = wait_done(client, post_video(client, crash_frames(after=100)).json()["job_id"])["id"]
    only_demo = client.get("/api/incidents", params={"upload_id": a, "page_size": 100}).json()
    assert only_demo["total"] == 2 and {i["upload_id"] for i in only_demo["items"]} == {a}
    only_real = client.get("/api/incidents", params={"upload_id": b}).json()
    assert only_real["total"] == 1 and only_real["items"][0]["upload_id"] == b
    assert client.get("/api/incidents", params={"upload_id": "nope"}).json()["total"] == 0
