"""Tests for read-only ops_api router (telemetry, alert delivery history, and masked audit log)."""

from __future__ import annotations

import datetime as dt

from app.db.database import SessionLocal
from app.db.models import ActionHistory
from test_api_phase2 import client  # noqa: F401


def test_ops_telemetry_and_scrubbed_feeds(client, monkeypatch):
    monkeypatch.setenv("ROADGUARD_FLAG_AUTH", "false")
    fake_tok = "123456789:" + ("A" * 35)
    with SessionLocal() as db:
        db.add_all([
            ActionHistory(
                incident_id="inc-ops-1",
                action="telegram_sent",
                actor="system",
                note=f"Sent alert with leaked token {fake_tok}",
                created_at=dt.datetime.utcnow(),
            ),
            ActionHistory(
                incident_id="inc-ops-2",
                action="discord_failed",
                actor="system",
                note="Failed https://discord.com/api/webhooks/" + "11111/secret_part",
                created_at=dt.datetime.utcnow(),
            ),
            ActionHistory(
                incident_id="inc-ops-3",
                action="anpr_detected",
                actor="system",
                note="Detected plate GJ01AB1234",
                created_at=dt.datetime.utcnow(),
            ),
        ])
        db.commit()

    tel = client.get("/api/ops/telemetry")
    assert tel.status_code == 200
    body = tel.json()
    assert {"cpu", "memory", "disk", "queues"} <= set(body.keys())

    alerts = client.get("/api/ops/alerts-history")
    assert alerts.status_code == 200
    items = alerts.json()["items"]
    assert len(items) == 2
    assert all("[REDACTED]" in (it["note"] or "") for it in items)
    assert ("A" * 35) not in alerts.text
    assert "secret_part" not in alerts.text

    audit = client.get("/api/ops/audit-log", params={"action": "anpr_detected"})
    assert audit.status_code == 200
    aitems = audit.json()["items"]
    assert len(aitems) == 1
    assert "GJ01AB1234" not in audit.text
    assert "[MASKED_PLATE]" in aitems[0]["note"]


def test_ops_requires_auth_when_flag_on(client, monkeypatch):
    monkeypatch.setenv("ROADGUARD_FLAG_AUTH", "true")
    monkeypatch.setenv("ROADGUARD_AUTH_SECRET", "test-only-roadguard-secret-key-at-least-48-characters-long")
    assert client.get("/api/ops/telemetry").status_code == 401
