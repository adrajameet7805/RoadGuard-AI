"""Phase 6 backend tests: Incident Map endpoint + Analytics endpoints."""

import datetime as dt
import json
import sqlite3

import pytest

from app.config import DB_PATH
from app.services import evaluation_store
from test_api_phase2 import client  # noqa: F401  (fixture: app + clean database)


def _insert_incident(
    inc_id: str,
    *,
    created_at: dt.datetime,
    confidence: float = 75.0,
    severity: str = "Medium",
    status: str = "pending_review",
    lat=23.0225,
    lng=72.5714,
    label="Ashram Road",
    camera_id=None,
    is_sample: bool = False,
    class_names=None,
    reviewed_at=None,
    video_source="cam.mp4",
):
    with sqlite3.connect(DB_PATH) as db:
        db.execute(
            "INSERT INTO incidents (id, created_at, confidence, severity, triggered_rules, track_ids, "
            "class_names, video_source, location_lat, location_lng, location_label, status, reviewed_at, "
            "camera_id, is_sample) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                inc_id,
                created_at.isoformat(sep=" "),
                confidence,
                severity,
                json.dumps(["collision_overlap"]),
                "[1,2]",
                json.dumps(class_names) if class_names is not None else None,
                video_source,
                lat,
                lng,
                label,
                status,
                reviewed_at.isoformat(sep=" ") if reviewed_at else None,
                camera_id,
                1 if is_sample else 0,
            ),
        )


# ------------------------------------------------------------------ /api/incidents/map
def test_map_separates_located_and_unlocated_and_never_guesses(client):
    now = dt.datetime(2026, 12, 15, 10, 0, 0)
    _insert_incident("loc1", created_at=now, severity="High", confidence=92, lat=23.0225, lng=72.5714, label="Ashram Rd")
    _insert_incident("loc2", created_at=now, severity="Low", confidence=45, lat=23.0226, lng=72.5712, label="Ashram Rd")
    _insert_incident("noloc1", created_at=now, severity="Medium", confidence=65, lat=None, lng=None, label=None)
    _insert_incident("noloc2", created_at=now, severity="High", confidence=88, lat=23.0, lng=None, label="Partial")

    r = client.get("/api/incidents/map")
    assert r.status_code == 200
    body = r.json()
    assert body["total_count"] == 4
    assert body["located_count"] == 2
    assert body["unlocated_count"] == 2
    assert {i["id"] for i in body["located"]} == {"loc1", "loc2"}
    assert {i["id"] for i in body["unlocated"]} == {"noloc1", "noloc2"}
    assert len(body["hotspots"]) == 1
    assert body["hotspots"][0]["count"] == 2


def test_map_filters_by_severity_status_camera_date_and_sample(client):
    cam = client.post(
        "/api/cameras",
        json={"name": "Highway Cam", "latitude": 23.1, "longitude": 72.6, "source_type": "webcam"},
    ).json()

    _insert_incident(
        "m1",
        created_at=dt.datetime(2026, 12, 10, 18, 45, 0),  # Dec 11 00:15 IST
        severity="High",
        status="unverified",
        camera_id=cam["id"],
        label="Highway Gate",
    )
    _insert_incident(
        "m2",
        created_at=dt.datetime(2026, 12, 10, 12, 0, 0),  # Dec 10 17:30 IST
        severity="Low",
        status="confirmed",
        is_sample=True,
        label="Demo Ring Road",
    )

    assert [i["id"] for i in client.get("/api/incidents/map", params={"status": "unverified"}).json()["located"]] == ["m1"]
    assert [i["id"] for i in client.get("/api/incidents/map", params={"camera_id": cam["id"]}).json()["located"]] == ["m1"]
    assert [i["id"] for i in client.get("/api/incidents/map", params={"include_sample": "false"}).json()["located"]] == ["m1"]
    assert [i["id"] for i in client.get("/api/incidents/map", params={"location": "Ring"}).json()["located"]] == ["m2"]

    # Local IST day Dec 10 = 2026-12-09T18:30Z .. 2026-12-10T18:29:59Z
    ist_dec10 = client.get(
        "/api/incidents/map",
        params={"date_from": "2026-12-09T18:30:00Z", "date_to": "2026-12-10T18:29:59Z"},
    ).json()
    assert [i["id"] for i in ist_dec10["located"]] == ["m2"]


# ------------------------------------------------------------------ /api/analytics/*
def test_empty_analytics_never_invents_metrics_and_includes_unverified(client):
    s = client.get("/api/analytics/summary").json()
    assert s["total_incidents"] == 0
    assert s["average_confidence"] is None
    assert s["average_response_time_seconds"] is None
    assert s["by_status"] == {"pending_review": 0, "confirmed": 0, "false_alarm": 0, "unverified": 0}

    ts = client.get("/api/analytics/timeseries", params={"days": 7}).json()
    assert len(ts["days"]) == 7 and all(d["count"] == 0 for d in ts["days"])

    ph = client.get("/api/analytics/peak-hours").json()
    assert len(ph["hours"]) == 24 and all(h["count"] == 0 for h in ph["hours"])
    assert "DETECTED" in ph["basis"]

    dist = client.get("/api/analytics/distributions").json()
    assert dist["vehicle_classes"] == []
    assert [b["range"] for b in dist["confidence_buckets"]] == ["0-19", "20-39", "40-59", "60-79", "80-100"]
    assert all(b["count"] == 0 for b in dist["confidence_buckets"])


def test_analytics_counts_unverified_sample_toggle_distributions_and_timezone(client):
    # 19:00 UTC today -> in UTC it's hour 19 today; in +05:30 (330m) it's hour 00 tomorrow!
    base = dt.datetime.utcnow().replace(hour=19, minute=0, second=0, microsecond=0)
    _insert_incident(
        "a1",
        created_at=base,
        confidence=95,
        severity="High",
        status="unverified",
        class_names=["car", "car", "truck"],
        reviewed_at=base + dt.timedelta(seconds=12),
    )
    _insert_incident(
        "a2",
        created_at=base,
        confidence=42,
        severity="Low",
        status="confirmed",
        is_sample=True,
        lat=None,
        lng=None,
        class_names=["motorcycle"],
    )

    both = client.get("/api/analytics/summary").json()
    assert both["total_incidents"] == 2
    assert both["by_status"]["unverified"] == 1
    assert both["by_status"]["confirmed"] == 1
    assert both["sample_incidents"] == 1
    assert both["average_confidence"] == round((95 + 42) / 2, 1)
    assert both["average_response_time_seconds"] == 12.0

    real_only = client.get("/api/analytics/summary", params={"include_sample": "false"}).json()
    assert real_only["total_incidents"] == 1
    assert real_only["sample_incidents"] == 1
    assert real_only["average_confidence"] == 95.0

    dist = client.get("/api/analytics/distributions").json()
    assert dist["vehicle_classes"] == [
        {"name": "car", "count": 1},
        {"name": "motorcycle", "count": 1},
        {"name": "truck", "count": 1},
    ]
    buckets = {b["range"]: b["count"] for b in dist["confidence_buckets"]}
    assert buckets == {"0-19": 0, "20-39": 0, "40-59": 1, "60-79": 0, "80-100": 1}

    hs = client.get("/api/analytics/hotspots").json()
    assert hs["unlocated_count"] == 1 and len(hs["locations"]) == 1

    utc_hours = client.get("/api/analytics/peak-hours", params={"tz_offset_minutes": 0}).json()["hours"]
    ist_hours = client.get("/api/analytics/peak-hours", params={"tz_offset_minutes": 330}).json()["hours"]
    assert utc_hours[19]["count"] == 2
    assert ist_hours[0]["count"] == 2


def test_analytics_evaluation_ignores_synthetic_docs_and_reads_latest_json(client, tmp_path, monkeypatch):
    missing = tmp_path / "missing_eval.json"
    monkeypatch.setattr(evaluation_store, "EVALUATION_FILE", missing)

    r1 = client.get("/api/analytics/evaluation").json()
    assert r1["available"] is False
    assert "evaluate.py" in r1["reason"]

    latest = tmp_path / "latest.json"
    latest.write_text(
        json.dumps(
            {
                "dataset_name": "CADP-mini",
                "run_date": "2026-12-20T10:00:00Z",
                "accuracy": 88.0,
                "precision": 85.0,
                "recall": 90.0,
                "f1_score": 87.4,
                "sample_size": 25,
                "confusion_matrix": {"tp": 9, "fp": 2, "fn": 1, "tn": 13},
            }
        ),
        encoding="utf-8",
    )
    monkeypatch.setattr(evaluation_store, "EVALUATION_FILE", latest)
    r2 = client.get("/api/analytics/evaluation").json()
    assert r2["available"] is True
    assert r2["dataset_name"] == "CADP-mini"
    assert r2["precision"] == 85.0
    assert r2["confusion_matrix"]["tp"] == 9
