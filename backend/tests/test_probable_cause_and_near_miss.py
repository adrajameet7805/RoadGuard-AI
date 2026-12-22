"""Tests for Probable Cause (Ph12a) and Near-Miss (Ph12b)."""
import datetime as dt
import json
import sqlite3
from pathlib import Path
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

from app.config import DB_PATH
from app.db.migrate import run_migrations
from app.detection.causes import FALLBACK_CAUSE, classify_causes
from app.detection.signals import DetectorConfig, MultiSignalDetector
from app.services.alerts import AlertSink, SourceContext
from test_signals import Sim
from test_api_phase2 import client  # noqa: F401


# ----------------------------------------------------------------- Ph12a: probable cause
def test_classify_causes_deterministic_multi_and_fallback():
    # Single rule -> no multi-signal cause matches -> Undetermined fallback
    assert classify_causes(["collision_overlap"]) == [FALLBACK_CAUSE]
    assert classify_causes([]) == [FALLBACK_CAUSE]

    # Multi-cause: overlap + sudden_speed_drop + stopped_after_high_speed triggers multiple causes
    causes = classify_causes(
        ["stopped_after_high_speed", "collision_overlap", "sudden_speed_drop"]
    )
    assert len(causes) >= 2
    assert "Rear-end / sudden-deceleration impact" in causes
    assert "High-speed collision to full stop" in causes
    assert FALLBACK_CAUSE not in causes


def test_flags_off_baseline_omits_probable_cause_and_near_miss():
    sim = Sim(DetectorConfig(probable_cause=False, near_miss=False))
    sim.crash(1, 2)
    assert len(sim.alerts) == 1
    assert sim.alerts[0].probable_causes is None
    assert sim.alerts[0].is_near_miss is False

    # Lone moderate speed drop (9 -> 1 px/frame, only 1 rule: sudden_speed_drop=25)
    # must NOT emit any alert or near-miss when near_miss=False.
    sim_nm_off = Sim(DetectorConfig(near_miss=False))
    x = 50.0
    for _ in range(8):
        x += 9.0
        sim_nm_off.tick({10: (x, 100.0)})
    for _ in range(10):
        x += 1.0
        sim_nm_off.tick({10: (x, 100.0)})
    assert sim_nm_off.alerts == []


def test_probable_cause_flag_on_attaches_and_persists(client):
    sim = Sim(DetectorConfig(probable_cause=True, near_miss=False))
    sim.crash(1, 2)
    assert len(sim.alerts) == 1
    alert = sim.alerts[0]
    assert alert.probable_causes is not None
    assert "Rear-end / sudden-deceleration impact" in alert.probable_causes

    events = []
    sink = AlertSink(SourceContext(source_type="simulated_demo", label="Demo"), events.append)
    sink.on_alert(alert, "cause_inc_01", "")

    r = client.get("/api/incidents/cause_inc_01")
    assert r.status_code == 200
    body = r.json()
    assert body["is_near_miss"] is False
    assert set(body["probable_causes"]) == set(alert.probable_causes)


# ----------------------------------------------------------------- Ph12b: near-miss
def _drive_hard_brake(sim: Sim, track_id: int = 10, y: float = 100.0, brake_frames: int = 6):
    """Drive at 9 px/frame (< HIGH_SPEED_PX=10) then drop to 1 px/frame -> only sudden_speed_drop (score 25)."""
    x = 50.0
    for _ in range(8):
        x += 9.0
        sim.tick({track_id: (x, y)})
    for _ in range(brake_frames):
        x += 1.0
        sim.tick({track_id: (x, y)})


def test_near_miss_score_band_and_cooldown():
    # Score of lone sudden_speed_drop = 25 -> inside [15, 44]
    sim = Sim(DetectorConfig(near_miss=True, near_miss_min_score=15, near_miss_max_score=44,
                             near_miss_persistence_frames=3, cooldown_seconds=30.0))
    _drive_hard_brake(sim, track_id=10, y=100.0, brake_frames=8)
    nm = [a for a in sim.alerts if a.is_near_miss]
    assert len(nm) == 1
    assert nm[0].confidence == 25.0
    assert nm[0].severity == "Low"

    # Second hard brake at same spot within cooldown must be suppressed (deduped)
    _drive_hard_brake(sim, track_id=11, y=100.0, brake_frames=8)
    assert len([a for a in sim.alerts if a.is_near_miss]) == 1

    # Narrow score band [30, 44] excludes score=25 near-miss
    sim_band = Sim(DetectorConfig(near_miss=True, near_miss_min_score=30, near_miss_max_score=44,
                                  near_miss_persistence_frames=3))
    _drive_hard_brake(sim_band, track_id=12, y=100.0, brake_frames=8)
    assert sim_band.alerts == []


def test_near_miss_never_sends_telegram_or_incident_ws_and_excluded_from_totals(client):
    sim = Sim(DetectorConfig(probable_cause=True, near_miss=True,
                             near_miss_min_score=15, near_miss_max_score=44,
                             near_miss_persistence_frames=3))
    _drive_hard_brake(sim, track_id=20, y=120.0, brake_frames=8)
    nm_alerts = [a for a in sim.alerts if a.is_near_miss]
    assert len(nm_alerts) == 1

    # Also create one real accident so totals have 1 accident and 1 near-miss
    sim2 = Sim(DetectorConfig(probable_cause=True, near_miss=True))
    sim2.crash(30, 31)
    acc_alerts = [a for a in sim2.alerts if not a.is_near_miss]
    assert len(acc_alerts) == 1

    events = []
    with patch("app.services.alerts.telegram.send_photo") as mock_tg, \
         patch("app.services.alerts._notifier.submit") as mock_submit:
        sink = AlertSink(
            SourceContext(source_type="webcam", label="Cam 1", lat=23.0, lng=72.5),
            events.append,
            telegram_enabled=True,
            token="fake-token",
            chat_id="12345",
        )
        sink.on_alert(nm_alerts[0], "nm_01", "")
        # Near-miss MUST NOT trigger Telegram or live "incident" popup event
        mock_submit.assert_not_called()
        mock_tg.assert_not_called()
        assert [e["type"] for e in events] == ["near_miss"]

        # Real accident DOES trigger "incident" WS event and Telegram submit
        sink.on_alert(acc_alerts[0], "acc_01", "")
        assert any(e["type"] == "incident" for e in events)
        assert mock_submit.call_count == 1

    # Confirming a near-miss MUST be rejected (HTTP 409)
    bad = client.patch("/api/incidents/nm_01/status", json={"status": "confirmed"})
    assert bad.status_code == 409

    # Default /api/incidents excludes near-misses; near_miss=only & include show them
    default_ids = [i["id"] for i in client.get("/api/incidents").json()["items"]]
    assert default_ids == ["acc_01"]

    only_ids = [i["id"] for i in client.get("/api/incidents?near_miss=only").json()["items"]]
    assert only_ids == ["nm_01"]

    all_ids = {i["id"] for i in client.get("/api/incidents?near_miss=include").json()["items"]}
    assert all_ids == {"acc_01", "nm_01"}

    # Overview and Analytics totals MUST exclude near-misses
    ov = client.get("/api/overview").json()
    assert ov["kpis"]["total_incidents"] == 1
    assert ov["status"]["confirmed"] == 0
    assert ov["status"]["unverified"] == 0
    assert sum(ov["status"].values()) == 1

    an = client.get("/api/analytics/summary").json()
    assert an["total_incidents"] == 1
    assert an["by_status"]["confirmed"] == 0
    assert an["by_status"]["unverified"] == 0

    # Near-miss CAN be dismissed as false_alarm (just not confirmed)
    ok_dismiss = client.patch("/api/incidents/nm_01/status", json={"status": "false_alarm"})
    assert ok_dismiss.status_code == 200
