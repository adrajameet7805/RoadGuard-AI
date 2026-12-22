"""Tests for Part 9: evaluate.py held-out split + per-mode metrics and deployment configs."""

import json
from pathlib import Path

import pytest

import evaluate
from app.db.database import resolve_database_url
from app.detection.signals import DetectorConfig
from app.main import parse_cors_origins
from helpers import FakeDetector, crash_frames, normal_frames, write_video
from test_api_phase2 import client  # noqa: F401


REPO_ROOT = Path(__file__).resolve().parents[2]


def test_evaluate_held_out_split_and_per_mode_metrics(tmp_path):
    dataset = tmp_path / "split_dataset"
    acc_dir = dataset / "test" / "accident"
    norm_dir = dataset / "test" / "normal"
    acc_dir.mkdir(parents=True)
    norm_dir.mkdir(parents=True)

    write_video(acc_dir / "crash_1.mp4", crash_frames(after=80), fps=30.0)
    write_video(norm_dir / "normal_1.mp4", normal_frames(90), fps=30.0)

    out_file = tmp_path / "latest_split.json"
    res = evaluate.evaluate_dataset(
        dataset,
        split="test",
        dataset_name="HeldOut-Set",
        output_path=out_file,
        detector_factory=lambda: FakeDetector(delay=0.0),
        config=DetectorConfig(persistence_frames=8, cooldown_seconds=15.0, min_signals=2, sensitivity=1.0),
        every_nth=2,
    )

    assert res["split"] == "test"
    assert res["sample_size"] == 2
    assert "by_mode" in res
    assert set(res["by_mode"].keys()) >= {"rules_only", "rules_plus_near_miss", "rules_plus_finetuned"}
    assert res["by_mode"]["rules_only"]["precision"] == 100.0
    assert res["by_mode"]["rules_only"]["recall"] == 100.0
    assert res["by_mode"]["rules_plus_near_miss"]["available"] is True
    assert "near_miss_events" in res["by_mode"]["rules_plus_near_miss"]
    assert res["by_mode"]["rules_plus_finetuned"]["status"] == "Not available"


def test_evaluate_auto_detects_test_split(tmp_path):
    dataset = tmp_path / "auto_split"
    (dataset / "test" / "accident").mkdir(parents=True)
    (dataset / "test" / "normal").mkdir(parents=True)
    write_video(dataset / "test" / "accident" / "c1.mp4", crash_frames(after=80), fps=30.0)
    write_video(dataset / "test" / "normal" / "n1.mp4", normal_frames(90), fps=30.0)

    res = evaluate.evaluate_dataset(
        dataset,
        output_path=tmp_path / "out.json",
        detector_factory=lambda: FakeDetector(delay=0.0),
        every_nth=2,
    )
    assert res["split"] == "test"
    assert res["sample_size"] == 2

    with pytest.raises(FileNotFoundError):
        evaluate.evaluate_dataset(dataset, split="missing", detector_factory=lambda: FakeDetector())


def test_database_url_and_cors_resolution(tmp_path):
    default_db = tmp_path / "roadguard.db"
    url, mig_path = resolve_database_url("", default_db)
    assert url == f"sqlite:///{default_db}"
    assert mig_path == default_db

    pg_url, pg_mig = resolve_database_url("postgres://user:pw@db.example.com:5432/rg", default_db)
    assert pg_url == "postgresql://user:pw@db.example.com:5432/rg"
    assert pg_mig is None

    assert parse_cors_origins("") == ["*"]
    assert parse_cors_origins(" https://app.vercel.app/ , http://localhost:5173 ") == [
        "https://app.vercel.app",
        "http://localhost:5173",
    ]


def test_health_and_deployment_files_present(client):
    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.json()["status"] == "ok"

    vercel_cfg = json.loads((REPO_ROOT / "frontend" / "vercel.json").read_text(encoding="utf-8"))
    assert vercel_cfg["framework"] == "vite"
    assert any(rw["destination"] == "/index.html" for rw in vercel_cfg["rewrites"])

    dockerfile = (REPO_ROOT / "backend" / "Dockerfile").read_text(encoding="utf-8")
    assert "EXPOSE 7860" in dockerfile
    assert "/api/health" in dockerfile
    assert "app.main:app" in dockerfile

    env_example = (REPO_ROOT / ".env.example").read_text(encoding="utf-8")
    assert "VITE_API_BASE_URL=" in env_example
    assert "CORS_ORIGINS=" in env_example
    assert "DATABASE_URL=" in env_example
