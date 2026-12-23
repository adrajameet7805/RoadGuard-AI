"""P1 (Ph10) tests: default-OFF feature flags and inspection trace."""

import pytest

from app import flags
from app.detection.signals import DetectorConfig, MultiSignalDetector
from app.services.track_store import inspect_path
from helpers import crash_frames
from test_api_phase2 import client, post_video, wait_done  # noqa: F401  (fixtures)


def test_all_flags_are_off_by_default(client, monkeypatch):
    for spec in flags.FLAG_SPECS.values():
        monkeypatch.delenv(spec.env_var, raising=False)

    r = client.get("/api/flags")
    assert r.status_code == 200
    body = r.json()["flags"]
    assert set(body.keys()) == {
        "inspect_mode",
        "probable_cause",
        "near_miss",
        "dbscan_clustering",
        "discord_alerts",
        "dual_detector",
        "speed_calibration",
        "anpr_privacy",
        "auth",
    }
    for key, info in body.items():
        assert info["enabled"] is False, key
        assert info["default"] is False
        assert info["source"] == "default"
        assert flags.is_enabled(key) is False

    with pytest.raises(KeyError):
        flags.is_enabled("does_not_exist")


def test_flag_env_override_and_invalid_value_fallback(client, monkeypatch):
    monkeypatch.setenv("ROADGUARD_FLAG_INSPECT_MODE", "true")
    monkeypatch.setenv("ROADGUARD_FLAG_DBSCAN_CLUSTERING", "invalid_bool")
    assert flags.is_enabled("inspect_mode") is True
    assert flags.is_enabled("dbscan_clustering") is False

    info = client.get("/api/flags").json()["flags"]
    assert info["inspect_mode"]["enabled"] is True
    assert info["inspect_mode"]["source"] == "env"
    assert info["dbscan_clustering"]["enabled"] is False


def test_flags_off_baseline_writes_no_inspect_trace_and_reports_disabled(client, monkeypatch):
    monkeypatch.delenv("ROADGUARD_FLAG_INSPECT_MODE", raising=False)
    up = wait_done(client, post_video(client, crash_frames(after=80)).json()["job_id"])
    assert up["status"] == "completed" and up["incidents_found"] == 1
    assert not inspect_path(up["id"]).exists()

    r = client.get(f"/api/uploads/{up['id']}/inspect")
    assert r.status_code == 200
    body = r.json()
    assert body["enabled"] is False
    assert "Not available" in body["reason"]
    assert body["frames"] == []


def test_inspect_mode_on_records_and_serves_diagnostic_trace(client, monkeypatch):
    monkeypatch.setenv("ROADGUARD_FLAG_INSPECT_MODE", "true")
    up = wait_done(client, post_video(client, crash_frames(after=80)).json()["job_id"])
    assert up["status"] == "completed" and up["incidents_found"] == 1
    assert inspect_path(up["id"]).exists()

    r = client.get(f"/api/uploads/{up['id']}/inspect", params={"start": 0, "end": 30})
    assert r.status_code == 200
    body = r.json()
    assert body["enabled"] is True
    assert body["reason"] is None
    assert len(body["frames"]) > 0
    sample_frame = body["frames"][0]
    assert {"t", "f", "tracks", "overlaps", "candidates", "episodes", "cooldown_blocked", "alerts_emitted"} <= set(sample_frame.keys())
    assert any(f["alerts_emitted"] == 1 for f in body["frames"])
    assert any(len(f["overlaps"]) > 0 for f in body["frames"])

    assert client.get("/api/uploads/missing_id/inspect").status_code == 404


def test_signal_detector_inspect_off_keeps_last_inspection_none():
    det = MultiSignalDetector(DetectorConfig(inspect=False))
    assert det.update({}, 0, 0.0) == []
    assert det.last_inspection is None

    det_on = MultiSignalDetector(DetectorConfig(inspect=True))
    assert det_on.update({}, 0, 0.0) == []
    assert det_on.last_inspection is not None and det_on.last_inspection["alerts_emitted"] == 0
