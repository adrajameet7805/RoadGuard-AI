"""Tests for Discord webhook alerts alongside Telegram (Ph15)."""
import datetime as dt
import json
import logging
import sqlite3
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import cv2
import numpy as np
import pytest

from app.config import DB_PATH
from app.db import crud, settings_store
from app.db.database import SessionLocal
from app.services.alerts import AlertSink, SourceContext, _discord_notifier, discord_enabled
from app.utils import discord
from test_api_phase2 import client  # noqa: F401


def _dummy_snapshot(tmp_path: Path) -> str:
    p = tmp_path / "snap.jpg"
    img = np.zeros((40, 60, 3), dtype=np.uint8)
    cv2.imwrite(str(p), img)
    return str(p)


def test_payload_parity_and_secret_masking():
    url = "https://discord.com/api/webhooks/1234567890/superSecretWebhookToken9999"
    masked = discord.mask_webhook(url)
    assert "superSecretWebhookToken" not in masked
    assert masked.endswith("9999")
    assert "Error hitting " + masked == discord.sanitize_text(f"Error hitting {url}", url)

    payload = discord.build_discord_payload(
        severity="High",
        confidence=95.0,
        short_label="collision + speed drop",
        explanation="Two cars collided.",
        when="2026-12-22 10:00 UTC",
        location_label="Ashram Rd",
        lat=23.0225,
        lng=72.5714,
        incident_id="inc999",
        is_sample=True,
        probable_causes=["Rear-end impact"],
    )
    assert "SAMPLE DATA" in payload["content"]
    embed = payload["embeds"][0]
    assert "95%" in embed["title"]
    joined = json.dumps(embed)
    assert "Ashram Rd" in joined
    assert "https://www.google.com/maps?q=23.022500,72.571400" in joined
    assert "Rear-end impact" in joined
    assert "inc999" in joined


def test_discord_http_429_retry_timeout_and_no_secret_in_logs(tmp_path, caplog):
    requests_seen = []
    status_sequence = [429, 204]

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            length = int(self.headers.get("Content-Length", "0"))
            body = self.rfile.read(length)
            requests_seen.append((self.path, self.headers.get("Content-Type", ""), body))
            code = status_sequence.pop(0) if status_sequence else 204
            self.send_response(code)
            if code == 429:
                self.send_header("Retry-After", "0.2")
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"retry_after": 0.2}')
            else:
                self.end_headers()

        def log_message(self, *_args):
            pass

    srv = HTTPServer(("127.0.0.1", 0), Handler)
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    try:
        secret = "SecretTokenAbcd1234"
        webhook_url = f"http://127.0.0.1:{srv.server_port}/api/webhooks/999/{secret}"
        snap = _dummy_snapshot(tmp_path)
        sleeps = []
        with caplog.at_level(logging.WARNING, logger="roadguard.discord"):
            res = discord.send_alert(
                webhook_url,
                {"content": "Test incident"},
                snapshot_path=snap,
                timeout=3.0,
                max_retries=2,
                sleep_fn=sleeps.append,
            )
        assert res.ok is True
        assert res.attempts == 2
        assert sleeps == [0.2]
        assert len(requests_seen) == 2
        # Snapshot bytes attached cleanly via multipart
        assert "multipart/form-data" in requests_seen[0][1]
        assert b"Test incident" in requests_seen[0][2]
        # Secret token MUST NEVER appear in logs
        assert secret not in caplog.text

        # Timeout test -> fails safely and never leaks secret
        with patch("app.utils.discord.requests.post", side_effect=discord.requests.exceptions.Timeout(webhook_url)):
            r_timeout = discord.send_alert(
                webhook_url, {"content": "x"}, timeout=0.5, max_retries=1, sleep_fn=lambda _s: None
            )
        assert r_timeout.ok is False
        assert r_timeout.attempts == 2
        assert secret not in (r_timeout.error or "")
    finally:
        srv.shutdown()
        srv.server_close()


def test_discord_flag_off_vs_on_independent_toggles_and_near_miss(client, tmp_path, monkeypatch):
    # Fake Discord HTTP endpoint
    received = []

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            length = int(self.headers.get("Content-Length", "0"))
            received.append(self.rfile.read(length))
            self.send_response(204)
            self.end_headers()

        def log_message(self, *_args):
            pass

    srv = HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()

    try:
        secret = "VeryPrivateDiscordSecretXYZ"
        url = f"http://127.0.0.1:{srv.server_port}/api/webhooks/777/{secret}"
        monkeypatch.setenv("DISCORD_WEBHOOK_URL", url)

        # Flag OFF: test endpoint blocked, status masks URL & reports flag_enabled=False
        monkeypatch.delenv("ROADGUARD_FLAG_DISCORD_ALERTS", raising=False)
        st_off = client.get("/api/discord/status").json()
        assert st_off["flag_enabled"] is False
        assert st_off["enabled"] is False
        assert secret not in json.dumps(st_off)
        assert client.post("/api/discord/test").status_code == 400

        # Flag ON: status masks secret, real test endpoint sends real HTTP POST
        monkeypatch.setenv("ROADGUARD_FLAG_DISCORD_ALERTS", "true")
        st_on = client.get("/api/discord/status").json()
        assert st_on["flag_enabled"] is True
        assert st_on["configured"] is True
        assert secret not in st_on["masked_webhook"]

        res_test = client.post("/api/discord/test")
        assert res_test.status_code == 200
        assert len(received) == 1

        # Independent toggle in /api/config (Discord ON, Telegram OFF)
        cfg = client.put("/api/config", json={"discord_enabled": True, "telegram_enabled": False})
        assert cfg.status_code == 200
        assert cfg.json()["values"]["discord_enabled"] is True
        assert cfg.json()["values"]["telegram_enabled"] is False
        with SessionLocal() as db:
            assert discord_enabled(db) is True

        # AlertSink: real accident sends to Discord ONLY (Telegram is OFF) and logs discord_sent;
        # near-miss sends to NEITHER.
        snap = _dummy_snapshot(tmp_path)
        events = []
        sink = AlertSink(
            SourceContext(source_type="webcam", label="Gate 1", lat=23.02, lng=72.57),
            events.append,
            telegram_enabled=False,
            discord_enabled=True,
            discord_webhook_url=url,
        )
        fake_nm = SimpleNamespace(
            confidence=25.0, severity="Low", rules=["sudden_speed_drop"],
            rule_details={"sudden_speed_drop": {"baseline_speed": 9.0, "speed_after": 1.0}},
            track_ids=[1], class_names=["car"], onset_frame=5, onset_timestamp=0.2,
            timestamp=0.4, persistence_frames=4, plain_explanation="Braked hard",
            short_label="speed drop", probable_causes=["Undetermined"], is_near_miss=True,
        )
        fake_acc = SimpleNamespace(
            confidence=90.0, severity="High", rules=["collision_overlap", "sudden_speed_drop"],
            rule_details={"collision_overlap": {"iou": 0.4}, "sudden_speed_drop": {"baseline_speed": 15.0, "speed_after": 1.0}},
            track_ids=[2, 3], class_names=["car", "truck"], onset_frame=10, onset_timestamp=0.5,
            timestamp=0.8, persistence_frames=8, plain_explanation="Collision occurred",
            short_label="collision + speed drop", probable_causes=["Rear-end / sudden-deceleration impact"], is_near_miss=False,
        )
        with patch("app.services.alerts.telegram.send_photo") as mock_tg:
            sink.on_alert(fake_nm, "nm_disc_01", snap)
            sink.on_alert(fake_acc, "acc_disc_01", snap)
            # Wait briefly for background queue worker
            deadline = time.time() + 5
            while time.time() < deadline and len(received) < 2:
                time.sleep(0.05)
            mock_tg.assert_not_called()

        assert len(received) == 2  # 1 from /test + 1 from acc_disc_01 (NOT nm_disc_01)
        assert b"Collision occurred" in received[1]
        assert b"Rear-end / sudden-deceleration impact" in received[1]

        with sqlite3.connect(DB_PATH) as db:
            rows = db.execute(
                "SELECT action, note FROM action_history WHERE incident_id='acc_disc_01'"
            ).fetchall()
        assert any(a == "discord_sent" for a, _ in rows)
        assert all(secret not in (n or "") for _, n in rows)
    finally:
        srv.shutdown()
        srv.server_close()
