"""Tests for per-camera 2-point & 4-point homography speed calibration (Ph13)."""
import math

import pytest

from app.detection.analyzer import StreamAnalyzer
from app.detection.calibration import (
    SPEED_CALIBRATION_NOTE,
    CalibrationValidationError,
    estimate_track_speed_kmh,
    validate_calibration,
)
from app.detection.evidence import EvidenceRecorder
from app.detection.signals import DetectorConfig
from app.detection.tracker import Track, TrackPoint
from app.services.alerts import AlertSink, SourceContext
from helpers import FakeDetector, crash_frames
from test_api_phase2 import client  # noqa: F401


def _make_track(tid: int, step_px: float = 10.0, dt: float = 0.1, steps: int = 6) -> Track:
    tr = Track(track_id=tid, class_name="car")
    for k in range(steps):
        cx = 100.0 + k * step_px
        cy = 200.0
        tr.history.append(
            TrackPoint(
                frame_index=k * 3,
                timestamp=k * dt,
                centroid=(cx, cy),
                bbox=(cx - 20, cy - 10, cx + 20, cy + 10),
                speed_px_per_frame=step_px,
                heading_degrees=0.0,
            )
        )
    return tr


def test_two_point_and_homography_speed_estimates_and_uncertainty():
    # 2-point: 100 px = 10 m => 0.1 m/px. Moving 10 px in 0.1 s = 1 m / 0.1s = 10 m/s = 36.0 km/h.
    cal2 = validate_calibration(
        {"mode": "two_point", "points": [[0, 200], [100, 200]], "distance_m": 10.0, "reference_width_px": 640}
    )
    tr = _make_track(1, step_px=10.0, dt=0.1)
    est = estimate_track_speed_kmh(cal2, {1: tr}, [1], frame_width=640)
    assert est is not None
    speed_kmh, err_kmh, note = est
    assert abs(speed_kmh - 36.0) < 0.2
    assert err_kmh == 5.4  # 15% of 36.0
    assert note == SPEED_CALIBRATION_NOTE

    # 4-point homography: 200x100 px quad mapped to 20.0m x 10.0m (linear 0.1 m/px)
    cal4 = validate_calibration(
        {
            "mode": "homography",
            "points": [[100, 150], [300, 150], [300, 250], [100, 250]],
            "width_m": 20.0,
            "length_m": 10.0,
            "reference_width_px": 640,
        }
    )
    est4 = estimate_track_speed_kmh(cal4, {1: tr}, [1], frame_width=640)
    assert est4 is not None
    assert abs(est4[0] - 36.0) < 0.5
    assert est4[1] == 4.3  # 12% of 36.0
    assert est4[2] == SPEED_CALIBRATION_NOTE


@pytest.mark.parametrize(
    "bad_payload",
    [
        {"mode": "unknown", "points": [[0, 0], [10, 10]], "distance_m": 5},
        {"mode": "two_point", "points": [[50, 50], [50, 50]], "distance_m": 10},       # zero span
        {"mode": "two_point", "points": [[0, 0], [100, 0]], "distance_m": -5},        # negative distance
        {"mode": "two_point", "points": [[0, 0]], "distance_m": 10},                  # wrong point count
        {"mode": "homography", "points": [[0, 0], [100, 0], [200, 0], [300, 0]], "width_m": 10, "length_m": 20},  # collinear
        {"mode": "homography", "points": [[0, 0], [100, 0], [100, 100], [0, 100]], "width_m": 0, "length_m": 20},  # zero width
    ],
)
def test_bad_calibration_rejected(client, bad_payload):
    with pytest.raises(CalibrationValidationError):
        validate_calibration(bad_payload)

    cam = client.post(
        "/api/cameras",
        json={"name": "Bad Test Cam", "latitude": 23.0, "longitude": 72.5, "source_type": "webcam"},
    ).json()
    res = client.put(f"/api/cameras/{cam['id']}/calibration", json=bad_payload)
    assert res.status_code == 422


def test_camera_calibration_api_flags_off_uncalibrated_and_pipeline_integration(client, tmp_path):
    cam = client.post(
        "/api/cameras",
        json={"name": "SG Junction", "latitude": 23.05, "longitude": 72.55, "source_type": "webcam"},
    ).json()
    assert cam["calibrated"] is False
    assert cam["calibration"] is None

    # Save valid 2-point calibration
    cal_res = client.put(
        f"/api/cameras/{cam['id']}/calibration",
        json={"mode": "two_point", "points": [[100, 200], [300, 200]], "distance_m": 20.0},
    )
    assert cal_res.status_code == 200
    assert cal_res.json()["calibrated"] is True
    assert cal_res.json()["calibration"]["distance_m"] == 20.0

    frames = crash_frames(after=30)

    def _run(sub: str, flag_on: bool, cal_dict):
        ev = []
        d = tmp_path / sub
        (d / "snaps").mkdir(parents=True, exist_ok=True)
        (d / "clips").mkdir(parents=True, exist_ok=True)
        cfg = DetectorConfig(
            persistence_frames=8, cooldown_seconds=15.0, min_signals=2, speed_calibration=flag_on
        )
        sink = AlertSink(SourceContext(source_type="webcam", camera_id=cam["id"], lat=23.05, lng=72.55), ev.append)
        rec = EvidenceRecorder(snapshots_dir=d / "snaps", clips_dir=d / "clips")
        an = StreamAnalyzer(
            FakeDetector(delay=0.0),
            {"resize_width": 640, "process_every_nth_frame": 1},
            cfg,
            rec,
            sink,
            camera_calibration=cal_dict,
        )
        for i, fr in enumerate(frames):
            an.feed(fr, i, i / 30.0)
        rec.flush()
        return [e for e in ev if e.get("type") == "incident"][0]

    # Flag OFF: calibration ignored, speed fields remain None/absent
    ev_off = _run("off", False, cal_res.json()["calibration"])
    assert ev_off.get("estimated_speed_kmh") is None
    row_off = client.get(f"/api/incidents/{ev_off['incident_id']}").json()
    assert row_off["estimated_speed_kmh"] is None
    assert row_off["speed_note"] is None

    # Flag ON + Uncalibrated camera -> unchanged (speed fields None)
    ev_uncal = _run("uncal", True, None)
    assert ev_uncal.get("estimated_speed_kmh") is None

    # Flag ON + Calibrated camera -> speed, error, and mandatory note stored & exposed
    ev_on = _run("on", True, cal_res.json()["calibration"])
    assert ev_on["estimated_speed_kmh"] > 0.0
    assert ev_on["speed_error_kmh"] >= 2.0
    assert ev_on["speed_note"] == SPEED_CALIBRATION_NOTE
    row_on = client.get(f"/api/incidents/{ev_on['incident_id']}").json()
    assert row_on["estimated_speed_kmh"] == ev_on["estimated_speed_kmh"]
    assert row_on["speed_error_kmh"] == ev_on["speed_error_kmh"]
    assert row_on["speed_note"] == SPEED_CALIBRATION_NOTE

    # Clearing calibration restores uncalibrated state
    clr = client.delete(f"/api/cameras/{cam['id']}/calibration")
    assert clr.status_code == 200
    assert clr.json()["calibrated"] is False
    assert clr.json()["calibration"] is None
