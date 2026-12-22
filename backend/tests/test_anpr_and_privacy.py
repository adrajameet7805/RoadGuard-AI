"""Tests for post-confirmation ANPR pipeline (16a) and privacy controls (16b)."""
import datetime as dt
import json
import sqlite3
from pathlib import Path

import cv2
import numpy as np
import pytest

from app.config import DB_PATH, SNAPSHOTS_DIR
from app.db.database import SessionLocal
from app.detection import anpr
from test_api_phase2 import client  # noqa: F401


def _make_snapshot(path: Path) -> str:
    img = np.zeros((120, 200, 3), dtype=np.uint8)
    cv2.rectangle(img, (20, 20), (180, 100), (200, 200, 200), -1)
    path.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(path), img)
    return str(path)


def _seed_incident(inc_id: str, *, status: str = "pending_review", snap: str = "", near_miss: bool = False):
    now = dt.datetime.utcnow().isoformat(sep=" ")
    with sqlite3.connect(DB_PATH) as db:
        db.execute(
            "INSERT INTO incidents (id, created_at, confidence, severity, triggered_rules, track_ids, "
            "snapshot_path, status, is_near_miss) VALUES (?,?,?,?,?,?,?,?,?)",
            (
                inc_id,
                now,
                90.0 if not near_miss else 25.0,
                "High" if not near_miss else "Low",
                json.dumps(["collision_overlap"]),
                "[1,2]",
                snap,
                status,
                1 if near_miss else 0,
            ),
        )


def test_indian_plate_validation_and_masking():
    assert anpr.is_valid_indian_plate("GJ 01 AB 1234") is True
    assert anpr.is_valid_indian_plate("mh12de1433") is True
    assert anpr.is_valid_indian_plate("22BH1234AA") is True
    assert anpr.is_valid_indian_plate("SPEED60") is False
    assert anpr.is_valid_indian_plate("STOP") is False
    assert anpr.is_valid_indian_plate("123456") is False
    assert anpr.mask_plate("GJ01AB1234") == "GJ01****34"


def test_anpr_confirmed_only_disable_toggle_and_not_available_fallback(client, tmp_path, monkeypatch):
    snap = _make_snapshot(SNAPSHOTS_DIR / "anpr_test.jpg")
    _seed_incident("inc_pend", status="pending_review", snap=snap)
    _seed_incident("inc_fa", status="pending_review", snap=snap)
    _seed_incident("inc_nm", status="unverified", snap=snap, near_miss=True)
    _seed_incident("inc_lowconf", status="pending_review", snap=snap)

    spy_calls = []

    def fake_ocr(_crop):
        spy_calls.append(1)
        return [("GJ-01-AB-1234", 0.91), ("BADTEXT", 0.99)]

    anpr.set_ocr_reader_factory(lambda: fake_ocr)
    try:
        # Flag OFF: confirming NEVER triggers ANPR
        monkeypatch.delenv("ROADGUARD_FLAG_ANPR_PRIVACY", raising=False)
        client.patch("/api/incidents/inc_pend/status", json={"status": "confirmed"})
        assert spy_calls == []
        assert client.get("/api/incidents/inc_pend").json()["plate_number"] is None

        # Flag ON, but Settings anpr_enabled=False (disabled) -> NEVER runs
        monkeypatch.setenv("ROADGUARD_FLAG_ANPR_PRIVACY", "true")
        client.put("/api/config", json={"anpr_enabled": False})
        client.patch("/api/incidents/inc_fa/status", json={"status": "false_alarm"})
        assert spy_calls == []

        # Enable ANPR in Settings (anpr_include_in_alerts stays False by default)
        cfg = client.put("/api/config", json={"anpr_enabled": True, "anpr_confidence_threshold": 0.60}).json()
        assert cfg["values"]["anpr_include_in_alerts"] is False

        # Near-miss cannot be confirmed (409) and never triggers ANPR
        assert client.patch("/api/incidents/inc_nm/status", json={"status": "confirmed"}).status_code == 409
        assert spy_calls == []

        # Confirming a real accident runs full-crop fallback OCR & stores validated plate + masked audit
        _seed_incident("inc_real", status="pending_review", snap=snap)
        r_conf = client.patch("/api/incidents/inc_real/status", json={"status": "confirmed"})
        assert r_conf.status_code == 200
        body = r_conf.json()
        assert len(spy_calls) == 1
        assert body["plate_number"] == "GJ01AB1234"
        assert body["plate_masked"] == "GJ01****34"
        assert body["plate_status"] == "detected"
        assert body["plate_detector_used"] == "full_crop_fallback"

        hist = client.get("/api/incidents/inc_real/history").json()
        anpr_logs = [h for h in hist if h["action"] == "anpr_detected"]
        assert len(anpr_logs) == 1
        assert "GJ01AB1234" not in (anpr_logs[0]["note"] or "")
        assert "GJ01****34" in (anpr_logs[0]["note"] or "")

        # Below confidence threshold -> "Not available" fallback
        anpr.set_ocr_reader_factory(lambda: (lambda _c: [("MH12AB1234", 0.35)]))
        r_low = client.patch("/api/incidents/inc_lowconf/status", json={"status": "confirmed"})
        assert r_low.status_code == 200
        b_low = r_low.json()
        assert b_low["plate_number"] is None
        assert b_low["plate_status"] == "not_available"
        assert "Not available" in b_low["plate_note"]
    finally:
        anpr.set_ocr_reader_factory(None)


def test_privacy_masked_exports_purge_and_retention_auto_purge(client, monkeypatch):
    monkeypatch.setenv("ROADGUARD_FLAG_ANPR_PRIVACY", "true")
    snap = _make_snapshot(SNAPSHOTS_DIR / "anpr_priv.jpg")
    _seed_incident("inc_exp", status="pending_review", snap=snap)
    anpr.set_ocr_reader_factory(lambda: (lambda _c: [("KA05MN9988", 0.88)]))
    try:
        client.put("/api/config", json={"anpr_enabled": True, "anpr_retention_days": 30})
        r = client.patch("/api/incidents/inc_exp/status", json={"status": "confirmed"})
        assert r.json()["plate_number"] == "KA05MN9988"

        # 1. Masked CSV & report exports MUST NOT leak unmasked KA05MN9988
        csv_text = client.get("/api/incidents/export/csv").content.decode("utf-8")
        assert "KA05MN9988" not in csv_text
        assert "KA05****88" in csv_text

        rep_csv = client.post("/api/reports/generate", json={"report_type": "incident_summary", "format": "csv"}).json()
        rep_text = client.get(rep_csv["download_url"]).content.decode("utf-8")
        assert "KA05MN9988" not in rep_text
        assert "KA05****88" in rep_text

        # 2. Retention auto-purge clears old plates and leaves newer plates alone
        old_ts = (dt.datetime.utcnow() - dt.timedelta(days=45)).isoformat(sep=" ")
        with sqlite3.connect(DB_PATH) as db:
            db.execute("UPDATE incidents SET plate_detected_at=? WHERE id='inc_exp'", (old_ts,))
        purge_res = client.post("/api/anpr/purge-expired").json()
        assert purge_res["purged_count"] == 1
        assert client.get("/api/incidents/inc_exp").json()["plate_number"] is None
        assert client.get("/api/incidents/inc_exp").json()["plate_status"] == "purged"
        hist = client.get("/api/incidents/inc_exp/history").json()
        assert any(h["action"] == "anpr_retention_purged" for h in hist)

        # 3. Manual purge endpoint clears all stored plates + records audit log
        _seed_incident("inc_man", status="pending_review", snap=snap)
        client.patch("/api/incidents/inc_man/status", json={"status": "confirmed"})
        assert client.get("/api/incidents/inc_man").json()["plate_number"] == "KA05MN9988"
        del_res = client.delete("/api/incidents/inc_man/plate")
        assert del_res.status_code == 200
        assert del_res.json()["plate_number"] is None
        hist_m = client.get("/api/incidents/inc_man/history").json()
        assert any(h["action"] == "anpr_purged" for h in hist_m)

        # Bulk purge
        _seed_incident("inc_bulk", status="pending_review", snap=snap)
        client.patch("/api/incidents/inc_bulk/status", json={"status": "confirmed"})
        bulk_res = client.post("/api/anpr/purge").json()
        assert bulk_res["purged_count"] == 1
        assert client.get("/api/incidents/inc_bulk").json()["plate_number"] is None
    finally:
        anpr.set_ocr_reader_factory(None)
