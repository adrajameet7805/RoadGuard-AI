"""Flags-OFF baseline check: confirms all 8 flags default OFF and baseline endpoints/pipeline stay unchanged."""

from app import flags
from app.services.track_store import inspect_path
from helpers import crash_frames, normal_frames
from scripts.benchmark import run_benchmark
from test_api_phase2 import client, incidents_of, post_video, wait_done  # noqa: F401  (fixtures)


def test_baseline_all_eight_flags_off_and_core_pipeline_unchanged(client, monkeypatch):
    for spec in flags.FLAG_SPECS.values():
        monkeypatch.delenv(spec.env_var, raising=False)

    flag_map = client.get("/api/flags").json()["flags"]
    assert len(flag_map) == 9
    assert all(info["enabled"] is False and info["default"] is False for info in flag_map.values())

    # Normal driving produces 0 incidents and no inspection file
    norm_up = wait_done(client, post_video(client, normal_frames(60), name="normal.mp4").json()["job_id"])
    assert norm_up["status"] == "completed" and norm_up["incidents_found"] == 0
    assert not inspect_path(norm_up["id"]).exists()

    # Crash video produces 1 High incident with baseline rule score & explanation
    crash_up = wait_done(client, post_video(client, crash_frames(after=80), name="crash.mp4").json()["job_id"])
    assert crash_up["status"] == "completed" and crash_up["incidents_found"] == 1
    assert not inspect_path(crash_up["id"]).exists()

    inc = incidents_of(client, crash_up["id"])
    assert len(inc) == 1
    assert inc[0]["severity"] == "High" and inc[0]["status"] == "pending_review"
    assert inc[0]["snapshot_url"] and client.get(inc[0]["snapshot_url"]).status_code == 200
    assert inc[0]["clip_url"] and client.get(inc[0]["clip_url"]).status_code == 200

    # Baseline map, overview, analytics, and inspect-disabled check all stay clean
    assert client.get("/api/incidents/map").json()["located_count"] == 1
    assert client.get("/api/overview").json()["kpis"]["total_incidents"] == 1
    assert client.get("/api/analytics/evaluation").json()["available"] is False
    assert client.get(f"/api/uploads/{crash_up['id']}/inspect").json()["enabled"] is False


def test_benchmark_script_runs_cleanly():
    res = run_benchmark(repeats=2, frames_per_run=90)
    assert res["baseline_flags_off"]["frames"] == 180
    assert res["baseline_flags_off"]["throughput_fps"] > 0
    assert res["baseline_flags_off"]["alerts_total"] == res["inspect_mode_on"]["alerts_total"]
