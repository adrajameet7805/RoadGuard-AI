"""Phase 7 backend tests: Reports (preview, CSV/PDF generate, history, download) and System maintenance."""

import datetime as dt
import json
import sqlite3
from pathlib import Path

from app.config import DATA_DIR, DB_PATH, SNAPSHOTS_DIR, UPLOADS_DIR
from test_api_phase2 import client  # noqa: F401  (fixture: app + clean database)


def _seed_incidents():
    now = dt.datetime(2026, 12, 20, 10, 0, 0)
    with sqlite3.connect(DB_PATH) as db:
        db.execute(
            "INSERT INTO incidents (id, created_at, confidence, severity, triggered_rules, track_ids, "
            "class_names, video_source, location_lat, location_lng, location_label, status, short_label, "
            "plain_explanation, is_sample) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                "real1",
                now.isoformat(sep=" "),
                90.0,
                "High",
                json.dumps(["collision_overlap", "sudden_stop"]),
                "[1,2]",
                json.dumps(["car", "truck"]),
                "real.mp4",
                23.0225,
                72.5714,
                "Ashram Road",
                "confirmed",
                "overlap + sudden stop",
                "Two vehicles collided.",
                0,
            ),
        )
        db.execute(
            "INSERT INTO incidents (id, created_at, confidence, severity, triggered_rules, track_ids, "
            "class_names, video_source, location_lat, location_lng, location_label, status, short_label, "
            "is_sample) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                "samp1",
                (now - dt.timedelta(hours=1)).isoformat(sep=" "),
                65.0,
                "Medium",
                json.dumps(["sudden_speed_drop"]),
                "[3]",
                json.dumps(["car"]),
                "demo.mp4",
                23.03,
                72.58,
                "Demo Junction",
                "unverified",
                "speed drop",
                1,
            ),
        )
        db.execute(
            "INSERT INTO action_history (incident_id, action, from_status, to_status, actor, note, created_at) "
            "VALUES (?,?,?,?,?,?,?)",
            ("real1", "confirmed", "pending_review", "confirmed", "operator", "Verified in clip", now.isoformat(sep=" ")),
        )


def test_report_preview_types_filters_and_sample_honesty(client):
    _seed_incidents()

    p1 = client.post("/api/reports/preview", json={"report_type": "incident_summary", "include_sample": True})
    assert p1.status_code == 200
    b1 = p1.json()
    assert b1["row_count"] == 2 and b1["includes_sample"] is True and b1["sample_count"] == 1
    assert "Sample data" in b1["data_source"]

    p2 = client.post(
        "/api/reports/preview",
        json={"report_type": "incident_summary", "include_sample": False, "severity": "High"},
    ).json()
    assert p2["row_count"] == 1 and p2["includes_sample"] is False and p2["sample_count"] == 0
    assert [i["id"] for i in p2["items"]] == ["real1"]

    assert client.post("/api/reports/preview", json={"report_type": "single_incident"}).status_code == 422
    assert client.post("/api/reports/preview", json={"report_type": "single_incident", "incident_id": "nope"}).status_code == 404

    p3 = client.post(
        "/api/reports/preview",
        json={"report_type": "single_incident", "incident_id": "real1"},
    ).json()
    assert p3["incident"]["id"] == "real1"
    assert len(p3["history"]) == 1 and p3["history"][0]["action"] == "confirmed"

    p4 = client.post("/api/reports/preview", json={"report_type": "analytics_summary"}).json()
    assert p4["summary"]["by_status"]["unverified"] == 1
    assert p4["evaluation"]["available"] is False


def test_report_generate_pdf_csv_history_and_redownload(client):
    _seed_incidents()

    csv_rep = client.post(
        "/api/reports/generate",
        json={"report_type": "incident_summary", "format": "csv", "include_sample": True},
    )
    assert csv_rep.status_code == 201
    csv_meta = csv_rep.json()
    assert csv_meta["format"] == "csv" and csv_meta["includes_sample"] is True

    csv_dl = client.get(csv_meta["download_url"])
    assert csv_dl.status_code == 200
    text = csv_dl.content.decode("utf-8")
    assert "Sample data" in text and "real1" in text and "samp1" in text

    pdf_rep = client.post(
        "/api/reports/generate",
        json={"report_type": "analytics_summary", "format": "pdf", "include_sample": False},
    )
    assert pdf_rep.status_code == 201
    pdf_meta = pdf_rep.json()
    assert pdf_meta["includes_sample"] is False
    pdf_dl = client.get(pdf_meta["download_url"])
    assert pdf_dl.status_code == 200 and pdf_dl.content.startswith(b"%PDF-")

    hist = client.get("/api/reports").json()["items"]
    assert len(hist) == 2 and {h["id"] for h in hist} == {csv_meta["id"], pdf_meta["id"]}
    assert client.get("/api/reports/nonexistent/download").status_code == 404


def test_clear_demo_data_requires_confirm_and_preserves_real_rows_and_files(client):
    real_snap = SNAPSHOTS_DIR / "real_snap.jpg"
    sample_snap = SNAPSHOTS_DIR / "sample_snap.jpg"
    sample_up_file = UPLOADS_DIR / "sample_demo.mp4"
    real_snap.write_bytes(b"realjpg")
    sample_snap.write_bytes(b"samplejpg")
    sample_up_file.write_bytes(b"samplemp4")

    now = dt.datetime.utcnow().isoformat(sep=" ")
    with sqlite3.connect(DB_PATH) as db:
        db.execute(
            "INSERT INTO incidents (id, created_at, confidence, severity, triggered_rules, track_ids, "
            "snapshot_path, status, is_sample) VALUES (?,?,?,?,?,?,?,?,?)",
            ("real_inc", now, 90.0, "High", '["collision_overlap"]', "[1]", str(real_snap), "confirmed", 0),
        )
        db.execute(
            "INSERT INTO incidents (id, created_at, confidence, severity, triggered_rules, track_ids, "
            "snapshot_path, status, is_sample) VALUES (?,?,?,?,?,?,?,?,?)",
            ("samp_inc", now, 65.0, "Medium", '["sudden_stop"]', "[2]", str(sample_snap), "pending_review", 1),
        )
        db.execute(
            "INSERT INTO uploads (id, original_filename, stored_path, status, is_sample, created_at) "
            "VALUES (?,?,?,?,?,?)",
            ("samp_up", "demo.mp4", str(sample_up_file), "completed", 1, now),
        )
        db.execute(
            "INSERT INTO cameras (id, name, latitude, longitude, source_type, is_sample, created_at) "
            "VALUES (?,?,?,?,?,?,?)",
            ("samp_cam", "Demo Cam", 23.0, 72.5, "simulated_demo", 1, now),
        )

    # Without explicit confirmation, refuse and touch nothing
    assert client.post("/api/system/clear-demo-data", json={"confirm": False}).status_code == 422
    assert sample_snap.exists()

    res = client.post("/api/system/clear-demo-data", json={"confirm": True})
    assert res.status_code == 200
    counts = res.json()
    assert counts["deleted_incidents"] == 1
    assert counts["deleted_uploads"] == 1
    assert counts["deleted_cameras"] == 1
    assert counts["deleted_files"] >= 2

    assert not sample_snap.exists()
    assert not sample_up_file.exists()
    assert real_snap.exists()
    assert [i["id"] for i in client.get("/api/incidents").json()["items"]] == ["real_inc"]


def test_export_database_returns_valid_sqlite_snapshot(client):
    _seed_incidents()
    r = client.get("/api/system/export-db")
    assert r.status_code == 200
    assert r.content.startswith(b"SQLite format 3\x00")
    assert "roadguard-backup.db" in r.headers.get("content-disposition", "")
