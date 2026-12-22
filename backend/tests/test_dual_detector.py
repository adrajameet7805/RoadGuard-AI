"""Tests for Dual-Detector optional secondary model (Ph11)."""
from pathlib import Path
from unittest.mock import patch

import numpy as np
import pytest

import evaluate
from app.detection.analyzer import StreamAnalyzer
from app.detection.dual import blend_confidences, load_secondary_detector
from app.detection.evidence import EvidenceRecorder
from app.detection.signals import DetectorConfig
from app.detection.types import Detection
from app.services import analysis_service as svc
from app.services.alerts import AlertSink, SourceContext
from helpers import FakeDetector, crash_frames, normal_frames, write_video
from test_api_phase2 import client  # noqa: F401


def test_missing_empty_and_corrupt_weights_fall_back_without_downloading(tmp_path):
    missing = tmp_path / "does_not_exist.pt"
    det, err = load_secondary_detector(model_path=missing)
    assert det is None
    assert "not found" in err.lower()

    empty = tmp_path / "empty.pt"
    empty.write_bytes(b"")
    det2, err2 = load_secondary_detector(model_path=empty)
    assert det2 is None
    assert "empty" in err2.lower()

    corrupt = tmp_path / "corrupt.pt"
    corrupt.write_bytes(b"not-a-valid-pytorch-file")
    with patch("app.detection.dual.SecondaryAccidentDetector", side_effect=RuntimeError("corrupt checkpoint")):
        det3, err3 = load_secondary_detector(model_path=corrupt)
    assert det3 is None
    assert "could not be loaded" in err3.lower()


def test_blend_confidences_handles_dual_and_fallback():
    assert blend_confidences(95.0, None, 0.4) == 95.0
    assert blend_confidences(80.0, 90.0, 0.5) == 85.0
    assert blend_confidences(90.0, 60.0, 0.4) == 78.0


def _drive_crash_through_analyzer(tmp_path, *, dual: bool, secondary=None):
    frames = crash_frames(after=30)
    detector = FakeDetector(delay=0.0)
    cfg = DetectorConfig(
        persistence_frames=8,
        cooldown_seconds=15.0,
        min_signals=2,
        sensitivity=1.0,
        dual_detector=dual,
        dual_detector_weight=0.4,
    )
    events = []
    sink = AlertSink(SourceContext(source_type="simulated_demo", label="Demo"), events.append)
    evidence = EvidenceRecorder(snapshots_dir=tmp_path / "snaps", clips_dir=tmp_path / "clips")
    (tmp_path / "snaps").mkdir(parents=True, exist_ok=True)
    (tmp_path / "clips").mkdir(parents=True, exist_ok=True)
    analyzer = StreamAnalyzer(
        detector,
        {"resize_width": 640, "process_every_nth_frame": 1},
        cfg,
        evidence,
        sink,
        secondary_detector=secondary,
    )
    results = []
    for idx, frame in enumerate(frames):
        results.append(analyzer.feed(frame, idx, idx / 30.0, preview=False))
    evidence.flush()
    return [e for e in events if e.get("type") == "incident"]


def test_flags_off_and_corrupt_secondary_runtime_fallback(client, tmp_path):
    class _SpySecondary:
        called = 0

        def detect_accident_confidence(self, frame):
            self.called += 1
            return 88.0

    spy = _SpySecondary()
    # Flag OFF (dual=False) -> secondary NEVER called, baseline untouched
    events_off = _drive_crash_through_analyzer(tmp_path / "off", dual=False, secondary=spy)
    assert len(events_off) == 1
    assert spy.called == 0
    assert events_off[0].get("detector_mode") is None
    assert events_off[0].get("model_confidence") is None

    # Dual ON, secondary raises at runtime -> clean fallback to single-model rules
    class _BrokenSecondary:
        def detect_accident_confidence(self, _frame):
            raise ValueError("corrupt tensor weight")

    events_fb = _drive_crash_through_analyzer(tmp_path / "fb", dual=True, secondary=_BrokenSecondary())
    assert len(events_fb) == 1
    ev_fb = events_fb[0]
    assert ev_fb["detector_mode"] == "single_fallback"
    assert ev_fb["rule_confidence"] == 95.0
    assert ev_fb["model_confidence"] is None
    assert ev_fb["confidence"] == 95.0


def test_dual_detector_persists_both_confidences_and_health_status(client, tmp_path, monkeypatch):
    class _FixedSecondary:
        def detect_accident_confidence(self, _frame):
            return 75.0

    monkeypatch.setenv("ROADGUARD_FLAG_DUAL_DETECTOR", "true")
    svc.set_secondary_detector_factory(lambda: _FixedSecondary())
    try:
        r_cfg = client.put("/api/config", json={"dual_detector_enabled": True, "dual_detector_weight": 0.4})
        assert r_cfg.status_code == 200
        assert r_cfg.json()["values"]["dual_detector_enabled"] is True

        events = _drive_crash_through_analyzer(tmp_path / "on", dual=True, secondary=_FixedSecondary())
        assert len(events) == 1
        ev = events[0]
        assert ev["detector_mode"] == "dual"
        assert ev["rule_confidence"] == 95.0
        assert ev["model_confidence"] == 75.0
        # 0.6 * 95 + 0.4 * 75 = 57 + 30 = 87.0
        assert ev["confidence"] == 87.0

        row = client.get(f"/api/incidents/{ev['incident_id']}").json()
        assert row["rule_confidence"] == 95.0
        assert row["model_confidence"] == 75.0
        assert row["detector_mode"] == "dual"

        sec_det, _ = svc.get_secondary_detector()
        assert sec_det is not None
        health = client.get("/api/system/health").json()
        assert health["secondary_model"]["flag_enabled"] is True
        assert health["secondary_model"]["loaded"] is True
    finally:
        svc.set_secondary_detector_factory(None)


def test_evaluate_handles_missing_finetuned_weights_gracefully(tmp_path):
    ds = tmp_path / "ds"
    (ds / "accident").mkdir(parents=True)
    (ds / "normal").mkdir(parents=True)
    write_video(ds / "accident" / "c1.mp4", crash_frames(after=40), fps=30.0)
    write_video(ds / "normal" / "n1.mp4", normal_frames(40), fps=30.0)

    out = tmp_path / "latest.json"
    res = evaluate.evaluate_dataset(
        ds,
        output_path=out,
        detector_factory=lambda: FakeDetector(delay=0.0),
        fine_tuned_model_path=tmp_path / "missing_best.pt",
        every_nth=2,
    )
    ft = res["comparison"]["rules_plus_finetuned"]
    assert ft["available"] is False
    assert ft["status"] == "Not available"
    assert "not found" in ft["reason"].lower()
