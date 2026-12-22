"""
Phase 2 end-to-end tests: real HTTP + WebSocket calls against the FastAPI app,
real video files, real database, real evidence files, and a local fake of the
Telegram server (so the exact HTTP requests we send can be inspected).

Only YOLO is replaced (see helpers.FakeDetector).
Run:  cd backend && pytest tests/test_api_phase2.py -v
"""
import json
import os
import sqlite3
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import cv2
import pytest
from fastapi.testclient import TestClient

from helpers import (FakeDetector, crash_frames, draw_scene, encode_jpeg, normal_frames,
                     write_video, RED, BLUE)

from app.config import DB_PATH, DATA_DIR
from app.main import app
from app.services import analysis_service as svc

LAT, LNG, LABEL = 23.0225, 72.5714, "Test junction"
LOC = {"location_lat": str(LAT), "location_lng": str(LNG), "location_label": LABEL}
TABLES = ["incidents", "uploads", "cameras", "action_history", "reports", "settings"]


# ------------------------------------------------------------------ fixtures
@pytest.fixture
def client(tmp_path):
    svc.set_detector_factory(lambda: FakeDetector(delay=0.01))
    with TestClient(app) as c:
        with sqlite3.connect(DB_PATH) as db:                       # clean slate per test
            for t in TABLES:
                db.execute(f"DELETE FROM {t}")
            db.execute("UPDATE app_settings SET sensitivity=1.0, telegram_enabled=0")
        c.tmp = tmp_path
        yield c
    wait_idle()


def wait_idle(timeout=60):
    end = time.time() + timeout
    while time.time() < end:
        snap = svc.service.queue_snapshot()
        if not snap["active"] and not snap["queued"]:
            return
        time.sleep(0.05)
    raise AssertionError("analysis worker never became idle")


def post_video(client, frames, name="crash.mp4", data=None, fps=30.0):
    path = write_video(client.tmp / name, frames, fps)
    with open(path, "rb") as fh:
        return client.post("/api/uploads", files={"file": (name, fh, "video/mp4")}, data=LOC if data is None else data)


def wait_done(client, upload_id, timeout=60):
    end = time.time() + timeout
    while time.time() < end:
        up = client.get(f"/api/uploads/{upload_id}").json()
        if up["status"] in ("completed", "failed", "cancelled"):
            return up
        time.sleep(0.05)
    raise AssertionError(f"upload stuck: {up}")


def incidents_of(client, upload_id):
    items = client.get("/api/incidents?page_size=100").json()["items"]
    return [i for i in items if i["upload_id"] == upload_id]


class FakeTelegram:
    """A tiny local HTTP server that records every request our code sends."""

    def __init__(self):
        self.requests = []
        outer = self

        class H(BaseHTTPRequestHandler):
            def do_POST(self):
                body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
                outer.requests.append({"path": self.path, "ctype": self.headers.get("Content-Type", ""),
                                       "body": body})
                if "/botBAD" in self.path:
                    payload, code = {"ok": False, "error_code": 401, "description": "Unauthorized"}, 401
                else:
                    payload, code = {"ok": True, "result": {}}, 200
                data = json.dumps(payload).encode()
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def log_message(self, *a):
                pass

        self.server = HTTPServer(("127.0.0.1", 0), H)
        self.url = f"http://127.0.0.1:{self.server.server_port}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def close(self):
        self.server.shutdown()


@pytest.fixture
def tg(monkeypatch):
    fake = FakeTelegram()
    monkeypatch.setenv("TELEGRAM_API_BASE", fake.url)
    yield fake
    fake.close()


# ------------------------------------------------------------------ settings
def test_config_defaults_validation_and_secret_masking(client):
    cfg = client.get("/api/config").json()
    assert cfg["values"]["persistence_frames"] == 8 and cfg["values"]["cooldown_seconds"] == 15
    assert any(s["key"] == "persistence_frames" and s["max"] == 15 for s in cfg["specs"])

    bad = client.put("/api/config", json={"persistence_frames": 99, "cooldown_seconds": 20})
    assert bad.status_code == 422 and "persistence_frames" in bad.json()["detail"]["errors"]
    assert client.get("/api/config").json()["values"]["cooldown_seconds"] == 15   # nothing saved

    ok = client.put("/api/config", json={"persistence_frames": 5, "sensitivity": 1.3,
                                          "telegram_bot_token": "123:SECRET", "telegram_chat_id": "42"})
    v = ok.json()["values"]
    assert v["persistence_frames"] == 5 and v["sensitivity"] == 1.3
    assert v["telegram_bot_token"] == "" and v["telegram_bot_token_is_set"] is True
    assert "SECRET" not in json.dumps(client.get("/api/config").json())


# ------------------------------------------------------------------ upload safety
def test_location_is_required(client):
    r = post_video(client, normal_frames(30), data={})
    assert r.status_code == 422 and "Location is required" in r.json()["detail"]
    r = post_video(client, normal_frames(30), data={"location_lat": "95", "location_lng": "10"})
    assert r.status_code == 422 and "Latitude" in r.json()["detail"]
    assert client.get("/api/uploads").json()["total"] == 0          # nothing was queued


def test_wrong_type_and_fake_video_are_rejected_with_clear_messages(client):
    r = client.post("/api/uploads", files={"file": ("virus.exe", b"MZ" + b"0" * 100, "application/octet-stream")}, data=LOC)
    assert r.status_code == 400 and "Unsupported file type" in r.json()["detail"]
    r = client.post("/api/uploads", files={"file": ("notes.mp4", b"this is just text " * 50, "video/mp4")}, data=LOC)
    assert r.status_code == 400 and "does not look like a video" in r.json()["detail"]
    r = client.post("/api/uploads", files={"file": ("empty.mp4", b"", "video/mp4")}, data=LOC)
    assert r.status_code == 400
    assert client.get("/api/uploads").json()["total"] == 0


def test_oversized_file_rejected_two_ways(client):
    assert client.put("/api/config", json={"max_upload_mb": 1}).status_code == 200
    header = b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 16
    # 1.5 MB: passes the header check, caught while streaming to disk
    r = client.post("/api/uploads", files={"file": ("a.mp4", header + b"0" * 1_500_000, "video/mp4")}, data=LOC)
    assert r.status_code == 413 and "maximum allowed size is 1 MB" in r.json()["detail"]
    # 3 MB: refused from Content-Length alone, before the body is read
    r = client.post("/api/uploads", files={"file": ("b.mp4", header + b"0" * 3_000_000, "video/mp4")}, data=LOC)
    assert r.status_code == 413
    assert client.get("/api/uploads").json()["total"] == 0          # rejected files are not kept


def test_corrupt_and_truncated_videos_fail_with_a_clear_message(client):
    r = client.post("/api/uploads", files={"file": ("junk.mp4", b"\x00\x00\x00\x18ftypmp42" + b"\xde\xad" * 5000, "video/mp4")}, data=LOC)
    assert r.status_code == 202
    up = wait_done(client, r.json()["job_id"])
    assert up["status"] == "failed" and "could not be opened" in up["error_message"] \
        or "no readable frames" in up["error_message"]
    assert [s["status"] for s in up["stages"] if s["key"] == "validation"] == ["failed"]

    good = write_video(client.tmp / "good.mp4", crash_frames(after=60))
    cut = client.tmp / "cut.mp4"
    cut.write_bytes(good.read_bytes()[: good.stat().st_size // 2])      # truncated download
    with open(cut, "rb") as fh:
        r = client.post("/api/uploads", files={"file": ("cut.mp4", fh, "video/mp4")}, data=LOC)
    up = wait_done(client, r.json()["job_id"])
    assert up["status"] == "failed" and up["error_message"]

    retry = client.post(f"/api/uploads/{up['id']}/retry")             # failed with 0 incidents: allowed
    assert retry.status_code == 202
    assert wait_done(client, up["id"])["status"] == "failed"


# ------------------------------------------------------------------ the main flow
def test_crash_video_end_to_end_with_evidence_and_history(client):
    r = post_video(client, crash_frames(lead_in=10, after=150))
    assert r.status_code == 202
    body = r.json()
    assert body["ws_url"] == f"/ws/jobs/{body['job_id']}"
    up = wait_done(client, body["job_id"])

    assert up["status"] == "completed" and up["incidents_found"] == 1
    assert up["frames_total"] == 182 and up["frames_processed"] == 91     # every 2nd frame
    assert up["avg_fps"] and up["avg_fps"] > 0
    assert all(s["status"] == "done" for s in up["stages"])

    (inc,) = incidents_of(client, up["id"])
    assert inc["severity"] == "High" and inc["confidence"] == 95
    assert set(inc["triggered_rules"]) == {"collision_overlap", "sudden_speed_drop", "stopped_after_high_speed"}
    assert inc["short_label"] == "overlap + speed drop + sudden stop"
    assert "touched" in inc["plain_explanation"] and "px" not in inc["plain_explanation"]
    assert inc["signals"]["collision_overlap"]["iou"] > 0
    assert (inc["location_lat"], inc["location_lng"], inc["location_label"]) == (LAT, LNG, LABEL)
    assert inc["source_type"] == "uploaded_video" and inc["is_sample"] is False
    assert inc["status"] == "pending_review" and inc["persistence_frames"] == 8
    assert inc["onset_timestamp_seconds"] < inc["video_timestamp_seconds"] + 1

    snap = client.get(inc["snapshot_url"])                                  # evidence: snapshot
    assert snap.status_code == 200 and snap.content[:2] == b"\xff\xd8"
    img = cv2.imdecode(__import__("numpy").frombuffer(snap.content, "uint8"), 1)
    assert img is not None and img.shape[1] >= 640

    clip = client.get(inc["clip_url"])                                      # evidence: clip
    assert clip.status_code == 200
    clip_file = client.tmp / "clip.mp4"
    clip_file.write_bytes(clip.content)
    cap = cv2.VideoCapture(str(clip_file))
    frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT)); fps = cap.get(cv2.CAP_PROP_FPS)
    assert frames > 60 and 28 <= fps <= 32 and 2.0 < frames / fps <= 10.5   # true speed, <= 10 s
    from app.detection.evidence import ffmpeg_path
    probe = subprocess.run([ffmpeg_path(), "-i", str(clip_file)], capture_output=True, text=True)
    assert "h264" in probe.stderr.lower()                                   # browser-playable

    hist = client.get(f"/api/incidents/{inc['id']}/history").json()
    assert [h["action"] for h in hist] == ["created", "clip_saved"]
    assert all(h["actor"] == "system" for h in hist)


def test_normal_traffic_produces_no_incident(client):
    up = wait_done(client, post_video(client, normal_frames(150), "normal.mp4").json()["job_id"])
    assert up["status"] == "completed" and up["incidents_found"] == 0
    assert incidents_of(client, up["id"]) == []


def test_live_websocket_reports_real_progress_then_done(client):
    r = post_video(client, crash_frames(lead_in=40, after=150), "slow.mp4")
    job = r.json()["job_id"]
    msgs = []
    with client.websocket_connect(f"/ws/jobs/{job}") as ws:
        while True:
            m = ws.receive_json()
            msgs.append(m)
            if m["type"] in ("done", "error"):
                break
    types = [m["type"] for m in msgs]
    assert types[-1] == "done" and "incident" in types and "progress" in types
    progress = [m for m in msgs if m["type"] == "progress"]
    keys = {"phase", "stages", "frames_total", "frames_read", "frames_processed", "detections",
            "incidents", "fps", "percent", "eta_seconds"}
    assert keys <= set(progress[-1])
    pct = [p["percent"] for p in progress if p["percent"] is not None]
    assert pct == sorted(pct) and pct[-1] == 100.0                         # monotonic, ends at 100
    assert progress[-1]["frames_read"] == 212   # 40 lead-in + 22 approach + 150 after
    assert progress[-1]["frames_total"] == 212 and progress[-1]["incidents"] == 1
    det = [m for m in msgs if m["type"] == "detections"]
    if det:   # (live part may already be over if the job finished first; replay has no frames)
        t = det[0]["tracks"][0]
        assert {"id", "class", "confidence", "box", "flagged"} <= set(t) and det[0]["width"] == 640
    inc = next(m for m in msgs if m["type"] == "incident")
    assert inc["severity"] == "High" and inc["explanation"] and inc["snapshot_url"].startswith("/media/snapshots/")
    assert inc["location"]["lat"] == LAT


def test_late_websocket_client_gets_a_full_replay_and_unknown_job_errors(client):
    job = post_video(client, crash_frames(after=100)).json()["job_id"]
    wait_done(client, job)
    with client.websocket_connect(f"/ws/jobs/{job}") as ws:
        got = []
        while True:
            m = ws.receive_json(); got.append(m["type"])
            if m["type"] in ("done", "error"): break
    assert got[0] == "progress" and "incident" in got and got[-1] == "done"
    with client.websocket_connect("/ws/jobs/doesnotexist") as ws:
        assert ws.receive_json()["type"] == "error"


def test_cancel_and_queue_position(client):
    svc.set_detector_factory(lambda: FakeDetector(delay=0.1))               # slow, so we can intervene
    svc._detector = None
    first = post_video(client, crash_frames(after=200), "first.mp4").json()
    second = post_video(client, crash_frames(after=40), "second.mp4").json()
    assert first["upload"]["queue_position"] == 0 and second["upload"]["queue_position"] == 1
    assert client.post(f"/api/uploads/{second['job_id']}/cancel").json()["result"] == "cancelling"
    time.sleep(0.5)
    assert client.post(f"/api/uploads/{first['job_id']}/cancel").json()["result"] == "cancelling"
    assert wait_done(client, first["job_id"])["status"] == "cancelled"
    s = wait_done(client, second["job_id"])
    assert s["status"] == "cancelled"
    assert client.post(f"/api/uploads/{first['job_id']}/cancel").status_code == 409
    svc.set_detector_factory(lambda: FakeDetector(delay=0.01))


def test_interrupted_jobs_are_marked_failed_on_startup(client):
    with sqlite3.connect(DB_PATH) as db:
        db.execute("INSERT INTO uploads (id, original_filename, status, stage, is_sample) "
                   "VALUES ('stuck1','x.mp4','processing','analysing',0)")
    assert svc.mark_interrupted_uploads() == 1
    up = client.get("/api/uploads/stuck1").json()
    assert up["status"] == "failed" and "restarted" in up["error_message"]


# ------------------------------------------------------------------ incidents / review
def test_review_actions_are_logged_and_expiry_never_confirms(client):
    up = wait_done(client, post_video(client, crash_frames(after=100)).json()["job_id"])
    iid = incidents_of(client, up["id"])[0]["id"]

    r = client.post(f"/api/incidents/{iid}/expire")
    assert r.status_code == 200 and r.json()["status"] == "unverified"
    assert client.post(f"/api/incidents/{iid}/expire").status_code == 409        # already expired

    r = client.patch(f"/api/incidents/{iid}/status", json={"status": "confirmed", "note": "saw the clip"})
    assert r.status_code == 200 and r.json()["status"] == "confirmed"
    assert client.post(f"/api/incidents/{iid}/expire").status_code == 409        # a human decided: untouched
    assert client.get(f"/api/incidents/{iid}").json()["status"] == "confirmed"

    hist = client.get(f"/api/incidents/{iid}/history").json()
    assert [(h["action"], h["actor"]) for h in hist] == [
        ("created", "system"), ("clip_saved", "system"),
        ("expired_unverified", "system"), ("confirmed", "operator")]
    assert hist[-1]["note"] == "saw the clip" and hist[-1]["from_status"] == "unverified"
    assert client.patch(f"/api/incidents/{iid}/status", json={"status": "banana"}).status_code == 422


# ------------------------------------------------------------------ cameras
def test_camera_crud_validation_and_protected_delete(client):
    bad = client.post("/api/cameras", json={"name": "x", "latitude": 123, "longitude": 0, "source_type": "webcam"})
    assert bad.status_code == 422
    cam = client.post("/api/cameras", json={"name": "Ashram Road", "latitude": 23.03, "longitude": 72.58,
                                            "source_type": "uploaded_video"}).json()
    assert client.get("/api/cameras").json()[0]["id"] == cam["id"]
    assert client.put(f"/api/cameras/{cam['id']}", json={"name": "Ashram Rd", "latitude": 23.03,
                      "longitude": 72.58, "source_type": "webcam"}).json()["name"] == "Ashram Rd"

    r = post_video(client, crash_frames(after=100), data={"camera_id": cam["id"]})   # location from camera
    up = wait_done(client, r.json()["job_id"])
    inc = incidents_of(client, up["id"])[0]
    assert (inc["location_lat"], inc["location_lng"], inc["camera_id"]) == (23.03, 72.58, cam["id"])
    assert inc["location_label"] == "Ashram Rd"
    assert client.delete(f"/api/cameras/{cam['id']}").status_code == 409
    assert post_video(client, normal_frames(20), data={"camera_id": "nope"}).status_code == 422


# ------------------------------------------------------------------ Telegram
def test_telegram_test_button_really_sends(client, tg):
    assert client.post("/api/telegram/test").status_code == 400                 # nothing configured
    client.put("/api/config", json={"telegram_bot_token": "111:AAA", "telegram_chat_id": "777"})
    r = client.post("/api/telegram/test")
    assert r.status_code == 200 and r.json()["ok"] is True
    (req,) = tg.requests
    assert req["path"] == "/bot111:AAA/sendMessage"
    body = req["body"].decode()
    assert "chat_id=777" in body and "test+message" in body

    r = client.post("/api/telegram/test", json={"bot_token": "BAD", "chat_id": "1"})   # override, unsaved
    assert r.status_code == 502 and "Unauthorized" in r.json()["detail"] and "token is correct" in r.json()["detail"]
    assert "BAD" not in r.json()["detail"]


def test_telegram_unreachable_message_does_not_leak_the_token(client, monkeypatch):
    monkeypatch.setenv("TELEGRAM_API_BASE", "http://127.0.0.1:9")
    r = client.post("/api/telegram/test", json={"bot_token": "999:TOPSECRET", "chat_id": "1"})
    assert r.status_code == 502 and "Could not reach Telegram" in r.json()["detail"]
    assert "TOPSECRET" not in r.json()["detail"]


def test_alert_is_sent_to_telegram_with_snapshot_and_maps_link(client, tg):
    client.put("/api/config", json={"telegram_bot_token": "111:AAA", "telegram_chat_id": "777",
                                    "telegram_enabled": True})
    up = wait_done(client, post_video(client, crash_frames(after=100)).json()["job_id"])
    iid = incidents_of(client, up["id"])[0]["id"]
    deadline = time.time() + 10
    while time.time() < deadline and not any(h["action"].startswith("telegram")
                                             for h in client.get(f"/api/incidents/{iid}/history").json()):
        time.sleep(0.1)
    (req,) = [r for r in tg.requests if r["path"].endswith("/sendPhoto")]
    assert req["path"] == "/bot111:AAA/sendPhoto" and "multipart/form-data" in req["ctype"]
    assert b"\xff\xd8" in req["body"]                                       # the snapshot JPEG
    assert f"https://www.google.com/maps?q={LAT:.6f},{LNG:.6f}".encode() in req["body"]
    assert b"overlap + speed drop + sudden stop" in req["body"] and b"High severity" in req["body"]
    assert [h["action"] for h in client.get(f"/api/incidents/{iid}/history").json()].count("telegram_sent") == 1


def test_no_telegram_traffic_when_disabled(client, tg):
    client.put("/api/config", json={"telegram_bot_token": "111:AAA", "telegram_chat_id": "777"})   # not enabled
    wait_done(client, post_video(client, crash_frames(after=100)).json()["job_id"])
    time.sleep(0.5)
    assert tg.requests == []


# ------------------------------------------------------------------ webcam
def test_webcam_stream_detects_a_crash_and_requires_a_location(client):
    with client.websocket_connect("/ws/webcam") as ws:
        ws.send_json({"type": "start"})
        assert "location is required" in ws.receive_json()["message"].lower()

    events, last = [], None
    with client.websocket_connect("/ws/webcam") as ws:
        ws.send_json({"type": "start", "lat": LAT, "lng": LNG, "label": "Webcam test"})
        assert ws.receive_json()["type"] == "ready"
        for frame in crash_frames(after=60):
            ws.send_bytes(encode_jpeg(frame))
            last = ws.receive_json()                                           # flow control: 1 reply per frame
            assert last["type"] == "result"
            events += last["events"]
        ws.send_json({"type": "stop"})
    inc = [e for e in events if e["type"] == "incident"]
    assert len(inc) == 1 and inc[0]["severity"] == "High" and inc[0]["source_type"] == "webcam"
    assert last["tracks"] and last["width"] == 640 and last["fps"] is not None
    deadline = time.time() + 10
    while time.time() < deadline:                                              # clip finalised on disconnect
        row = client.get(f"/api/incidents/{inc[0]['incident_id']}").json()
        if row["clip_url"]:
            break
        time.sleep(0.1)
    assert row["clip_url"] and row["source_type"] == "webcam" and row["upload_id"] is None
    assert client.get(row["clip_url"]).status_code == 200


# ------------------------------------------------------------------ system + legacy
def test_system_health_is_honest_about_what_it_cannot_measure(client):
    svc.service.last_fps = None          # as right after a server start
    h = client.get("/api/system/health").json()
    assert h["backend"]["ok"] and h["database"]["ok"] and h["cpu"]["available"] in (True, False)
    assert h["processing"]["last_fps"] is None and "Not available" in h["processing"]["last_fps_note"]
    wait_done(client, post_video(client, crash_frames(after=60)).json()["job_id"])
    h = client.get("/api/system/health").json()
    assert h["processing"]["last_fps"] > 0 and h["model"]["loaded"] is True
    assert h["clips_playable_in_browser"]["available"] is True


def test_legacy_endpoints_still_respond(client):
    assert client.get("/api/health").json()["status"] == "ok"
    assert client.get("/api/incidents").status_code == 200
    assert client.get("/api/settings").status_code == 200
    assert client.get("/api/analytics/summary").status_code == 200


# ------------------------------------------------------------------ Phase 3 support
def test_every_timestamp_is_explicit_utc(client):
    """Naive timestamps are read as LOCAL time by browsers (5.5 h wrong in India)."""
    import datetime as dt
    up = wait_done(client, post_video(client, crash_frames(after=100)).json()["job_id"])
    inc = incidents_of(client, up["id"])[0]
    hist = client.get(f"/api/incidents/{inc['id']}/history").json()
    for stamp in (inc["created_at"], up["created_at"], up["completed_at"], hist[0]["created_at"]):
        assert stamp.endswith("Z"), stamp
        age = dt.datetime.now(dt.timezone.utc) - dt.datetime.fromisoformat(stamp.replace("Z", "+00:00"))
        assert dt.timedelta(0) <= age < dt.timedelta(minutes=2)       # i.e. truly "just now", in any timezone


def test_global_search_finds_incidents_by_id_label_severity_and_place(client):
    up = wait_done(client, post_video(client, crash_frames(after=100)).json()["job_id"])
    inc = incidents_of(client, up["id"])[0]

    def found(term):
        items = client.get("/api/incidents", params={"search": term}).json()["items"]
        return [i["id"] for i in items]

    for term in (inc["id"][:6], "speed drop", "High", "junction", "crash.mp4"):
        assert inc["id"] in found(term), term
    assert found("no-such-thing") == []


def test_default_theme_is_dark_first(client):
    assert client.get("/api/config").json()["values"]["theme"] == "dark"
    assert client.put("/api/config", json={"theme": "light"}).json()["values"]["theme"] == "light"
    assert client.put("/api/config", json={"theme": "purple"}).status_code == 422
