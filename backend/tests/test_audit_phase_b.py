"""Regression tests for Phase B security, export, concurrency, and robustness fixes."""

import io
import json
import sqlite3
from types import SimpleNamespace

from starlette.requests import Request

from app.auth.policy import client_ip_from_request
from app.config import DB_PATH
from app.db import crud
from app.main import parse_cors_origins
from app.utils import discord, export, telegram
from test_api_phase2 import client  # noqa: F401


def test_sec03_legacy_upload_rejects_spoofed_magic_bytes(client):
    fake_mp4 = io.BytesIO(b"not a real video container payload")
    res = client.post("/api/upload", files={"file": ("spoof.mp4", fake_mp4, "video/mp4")})
    assert res.status_code in (400, 415, 422)


def test_sec04_xff_ignored_unless_trusted_proxy(monkeypatch):
    def _make_req(peer_ip: str, xff: str) -> Request:
        scope = {
            "type": "http",
            "method": "POST",
            "path": "/api/auth/login",
            "headers": [(b"x-forwarded-for", xff.encode("latin-1"))],
            "client": (peer_ip, 12345),
        }
        return Request(scope)

    monkeypatch.delenv("ROADGUARD_TRUSTED_PROXY_IPS", raising=False)
    assert client_ip_from_request(_make_req("203.0.113.9", "198.51.100.5")) == "203.0.113.9"
    assert client_ip_from_request(_make_req("127.0.0.1", "198.51.100.5")) == "198.51.100.5"

    monkeypatch.setenv("ROADGUARD_TRUSTED_PROXY_IPS", "10.0.0.99")
    assert client_ip_from_request(_make_req("10.0.0.99", "198.51.100.5")) == "198.51.100.5"
    assert client_ip_from_request(_make_req("127.0.0.1", "198.51.100.5")) == "127.0.0.1"
    assert client_ip_from_request(_make_req("10.0.0.50", "198.51.100.5")) == "10.0.0.50"


def test_sec05_cors_credentials_disabled_for_wildcard(monkeypatch):
    from app import main as app_main

    assert app_main.parse_cors_origins("", auth_enabled=False) == ["*"]
    cors_mw = next(m for m in app_main.app.user_middleware if "CORSMiddleware" in str(m.cls))
    if cors_mw.kwargs.get("allow_origins") == ["*"]:
        assert cors_mw.kwargs.get("allow_credentials") is False


def test_sec06_and_bug02_export_csv_pdf_sanitizes_formulas_and_excludes_near_miss(client):
    with sqlite3.connect(DB_PATH) as db:
        db.execute(
            "INSERT INTO incidents (id, created_at, confidence, severity, triggered_rules, track_ids, "
            "location_label, video_source, status, is_near_miss, is_sample) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            ("exp_real", "2026-12-24 10:00:00", 85.0, "High", '["collision_overlap"]', "[1,2]",
             "=CMD('calc')", "+malicious.mp4", "confirmed", 0, 0),
        )
        db.execute(
            "INSERT INTO incidents (id, created_at, confidence, severity, triggered_rules, track_ids, "
            "location_label, video_source, status, is_near_miss, is_sample) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            ("exp_nm", "2026-12-24 10:01:00", 30.0, "Low", '["sudden_speed_drop"]', "[3]",
             "NearMiss Spot", "nm.mp4", "unverified", 1, 0),
        )

    assert export.csv_safe_cell(-23.02) == -23.02
    assert export.csv_safe_cell("=SUM(A1:A2)") == "'=SUM(A1:A2)"

    csv_res = client.get("/api/incidents/export/csv")
    assert csv_res.status_code == 200
    csv_body = csv_res.content.decode("utf-8")
    assert "exp_real" in csv_body
    assert "exp_nm" not in csv_body
    assert "'=CMD('calc')" in csv_body
    assert "'+malicious.mp4" in csv_body

    pdf_res = client.get("/api/incidents/export/pdf")
    assert pdf_res.status_code == 200
    assert pdf_res.content.startswith(b"%PDF-")


def test_bug04_missing_media_404_and_telegram_none_photo(client, monkeypatch):
    with sqlite3.connect(DB_PATH) as db:
        db.execute(
            "INSERT INTO incidents (id, created_at, confidence, severity, triggered_rules, track_ids, "
            "snapshot_path, clip_path, status) VALUES (?,?,?,?,?,?,?,?,?)",
            ("med_miss", "2026-12-24 10:00:00", 70.0, "Medium", '["collision_overlap"]', "[1]",
             "Z:/nonexistent_snap_12345.jpg", "Z:/nonexistent_clip_12345.mp4", "pending_review"),
        )
    assert client.get("/api/incidents/med_miss/snapshot").status_code == 404
    assert client.get("/api/incidents/med_miss/clip").status_code == 404

    called = []
    monkeypatch.setattr(
        telegram,
        "send_message",
        lambda t, c, txt: (called.append((t, c, txt)), telegram.TelegramResult(True))[1],
    )
    res = telegram.send_photo("tok", "chat", None, "hello")
    assert res.ok is True and len(called) == 1


def test_bug05_sqlite_busy_timeout_and_auth_actor_recorded(client, monkeypatch):
    with sqlite3.connect(DB_PATH) as db:
        db.execute(
            "INSERT INTO incidents (id, created_at, confidence, severity, triggered_rules, track_ids, status) "
            "VALUES (?,?,?,?,?,?,?)",
            ("act_1", "2026-12-24 10:00:00", 75.0, "High", '["collision_overlap"]', "[1,2]", "pending_review"),
        )

    from app.db.database import engine

    with engine.connect() as conn:
        timeout = conn.exec_driver_sql("PRAGMA busy_timeout").scalar()
        assert int(timeout) >= 5000

    # Actor attribution when request.state.user is populated
    res = client.patch("/api/incidents/act_1/status", json={"status": "false_alarm", "note": "clear"})
    assert res.status_code == 200
    hist = client.get("/api/incidents/act_1/history").json()
    assert hist[-1]["actor"] == "operator"


def test_test01_discord_429_retry_and_sanitization(monkeypatch):
    sleeps = []
    responses = [
        SimpleNamespace(ok=False, status_code=429, headers={"Retry-After": "1.5"}, text="rate limited"),
        SimpleNamespace(ok=True, status_code=204, headers={}, text=""),
    ]

    def _fake_post(*args, **kwargs):
        return responses.pop(0)

    monkeypatch.setattr(discord.requests, "post", _fake_post)
    res = discord.send_alert(
        "https://example.invalid/webhook/123456/DUMMY_TEST",
        {"content": "test"},
        max_retries=2,
        sleep_fn=sleeps.append,
    )
    assert res.ok is True
    assert res.attempts == 2
    assert sleeps == [1.5]
