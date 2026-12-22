"""Tests for backend/evaluate.py: labelled dataset evaluation, metrics, comparison, and latest.json."""

import json

import pytest

import evaluate
from app.detection.signals import DetectorConfig
from app.services import evaluation_store
from helpers import FakeDetector, crash_frames, normal_frames, write_video
from test_api_phase2 import client  # noqa: F401  (fixture: app + clean DB)


def _build_dataset(root):
    acc_dir = root / "accident"
    norm_dir = root / "normal"
    acc_dir.mkdir(parents=True)
    norm_dir.mkdir(parents=True)

    write_video(acc_dir / "crash_1.mp4", crash_frames(after=80), fps=30.0)
    write_video(norm_dir / "normal_1.mp4", normal_frames(90), fps=30.0)
    write_video(norm_dir / "normal_2.mp4", normal_frames(90), fps=30.0)
    return root


def test_evaluate_runs_on_labelled_folders_saves_latest_json_and_feeds_api(client, tmp_path, monkeypatch):
    dataset = _build_dataset(tmp_path / "mini_set")
    out_file = tmp_path / "evaluation" / "latest.json"
    monkeypatch.setattr(evaluation_store, "EVALUATION_FILE", out_file)

    res = evaluate.evaluate_dataset(
        dataset,
        dataset_name="Mini-Synth-Set",
        output_path=out_file,
        detector_factory=lambda: FakeDetector(delay=0.0),
        config=DetectorConfig(persistence_frames=8, cooldown_seconds=15.0, min_signals=2, sensitivity=1.0),
        every_nth=2,
    )

    assert res["dataset_name"] == "Mini-Synth-Set"
    assert res["run_date"].endswith("Z")
    assert res["sample_size"] == 3
    assert res["confusion_matrix"] == {"tp": 1, "fp": 0, "fn": 0, "tn": 2}
    assert res["accuracy"] == 100.0
    assert res["precision"] == 100.0
    assert res["recall"] == 100.0
    assert res["f1_score"] == 100.0
    assert res["false_alarms_per_hour"] == 0.0
    assert res["errors"] == []

    # Without a fine-tuned model, comparison must say Not available + Roboflow/Kaggle guidance
    ft = res["comparison"]["rules_plus_finetuned"]
    assert ft["available"] is False
    assert ft["status"] == "Not available"
    assert "Roboflow Universe" in ft["how_to_train"]
    assert "Kaggle" in ft["how_to_train"]

    # Overview & Analytics APIs read the exact saved file
    saved = json.loads(out_file.read_text(encoding="utf-8"))
    assert saved["dataset_name"] == "Mini-Synth-Set"
    assert client.get("/api/analytics/evaluation").json()["available"] is True
    assert client.get("/api/analytics/evaluation").json()["dataset_name"] == "Mini-Synth-Set"
    assert client.get("/api/overview").json()["performance"]["accuracy"]["available"] is True


def test_evaluate_supports_finetuned_comparison_and_handles_missing_dataset(tmp_path):
    dataset = _build_dataset(tmp_path / "cmp_set")
    out_file = tmp_path / "latest.json"

    res = evaluate.evaluate_dataset(
        dataset,
        output_path=out_file,
        detector_factory=lambda: FakeDetector(delay=0.0),
        fine_tuned_detector_factory=lambda: FakeDetector(delay=0.0),
        every_nth=2,
    )
    assert res["comparison"]["rules_plus_finetuned"]["available"] is True
    assert res["comparison"]["rules_plus_finetuned"]["precision"] == 100.0

    with pytest.raises(FileNotFoundError):
        evaluate.evaluate_dataset(tmp_path / "does_not_exist", detector_factory=lambda: FakeDetector())


def test_download_script_verify_clip_checks_valid_and_invalid_files(tmp_path):
    from scripts import download_test_clips as dl

    valid = write_video(tmp_path / "ok.mp4", normal_frames(20), fps=25.0)
    res_ok = dl.verify_clip(valid)
    assert res_ok["ok"] is True
    assert res_ok["width"] == 640 and res_ok["height"] == 360
    assert res_ok["fps"] == 25.0 and res_ok["frames"] == 20

    empty = tmp_path / "empty.mp4"
    empty.write_bytes(b"")
    assert dl.verify_clip(empty)["ok"] is False
    assert dl.verify_clip(tmp_path / "missing.mp4")["ok"] is False
