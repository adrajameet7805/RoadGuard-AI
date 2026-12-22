"""Tests for DBSCAN hotspot clustering (Ph14)."""
import datetime as dt
import json
import sqlite3

import pytest

from app.config import DB_PATH
from app.utils.geo import haversine_m
from app.utils.hotspots import GeoPoint, compute_hotspots, dbscan_haversine
from test_api_phase2 import client  # noqa: F401


def _insert_inc(
    inc_id: str,
    *,
    lat=23.0225,
    lng=72.5714,
    label="Ashram Road",
    is_near_miss: bool = False,
    is_sample: bool = False,
):
    now = dt.datetime(2026, 12, 15, 10, 0, 0).isoformat(sep=" ")
    with sqlite3.connect(DB_PATH) as db:
        db.execute(
            "INSERT INTO incidents (id, created_at, confidence, severity, triggered_rules, track_ids, "
            "status, location_lat, location_lng, location_label, is_near_miss, is_sample) "
            "VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                inc_id,
                now,
                25.0 if is_near_miss else 85.0,
                "Low" if is_near_miss else "High",
                json.dumps(["sudden_speed_drop" if is_near_miss else "collision_overlap"]),
                "[1,2]",
                "unverified" if is_near_miss else "pending_review",
                lat,
                lng,
                label,
                1 if is_near_miss else 0,
                1 if is_sample else 0,
            ),
        )


def test_haversine_distance_and_pure_dbscan_noise_separation():
    # ~111 m between (23.0000, 72.5000) and (23.0010, 72.5000)
    d = haversine_m(23.0000, 72.5000, 23.0010, 72.5000)
    assert 105.0 <= d <= 118.0

    # Cluster of 3 points within ~60 m, plus 1 outlier 5 km away
    pts = [
        GeoPoint(23.0000, 72.5000, "Cluster A", "i1"),
        GeoPoint(23.0003, 72.5000, "Cluster A", "i2"),
        GeoPoint(23.0005, 72.5002, "Cluster A", "i3"),
        GeoPoint(23.0450, 72.5500, "Far Outlier", "i4"),
    ]
    clusters, noise = dbscan_haversine(pts, eps_meters=150.0, min_samples=3)
    assert len(clusters) == 1
    assert clusters[0]["count"] == 3
    assert clusters[0]["label"] == "Cluster A"
    assert len(noise) == 1
    assert noise[0]["incident_id"] == "i4"
    assert noise[0]["label"] == "Far Outlier"

    # Raising min_samples to 4 turns the 3-point cluster into pure noise
    clusters2, noise2 = dbscan_haversine(pts, eps_meters=150.0, min_samples=4)
    assert clusters2 == []
    assert len(noise2) == 4


def test_compute_hotspots_ignores_unlocated_and_falls_back_below_n():
    # Only 3 valid located points + 3 None/unlocated -> valid count = 3 < min_incidents_fallback=5
    pts = [
        GeoPoint(23.0000, 72.5000, "Junction 1", "a1"),
        GeoPoint(23.0002, 72.5001, "Junction 1", "a2"),
        GeoPoint(23.0003, 72.5001, "Junction 1", "a3"),
        GeoPoint(None, None, "Unlocated 1", "u1"),  # type: ignore[arg-type]
        GeoPoint(23.0, None, "Unlocated 2", "u2"),  # type: ignore[arg-type]
    ]
    res = compute_hotspots(
        pts, use_dbscan=True, eps_meters=200.0, min_samples=2, min_incidents_fallback=5
    )
    assert res["method"] == "grid_fallback"
    assert "Fewer than 5 located incidents (3)" in res["fallback_reason"]
    assert res["noise"] == []
    assert len(res["hotspots"]) == 1
    assert res["hotspots"][0]["count"] == 3


def test_flags_off_baseline_keeps_grid_clustering(client, monkeypatch):
    monkeypatch.delenv("ROADGUARD_FLAG_DBSCAN_CLUSTERING", raising=False)
    for idx in range(6):
        _insert_inc(f"base_{idx}", lat=23.0000 + idx * 0.0001, lng=72.5000, label="Ashram Rd")
    m = client.get("/api/incidents/map").json()
    assert m["clustering_method"] == "grid"
    assert m["noise"] == []
    assert m["noise_count"] == 0

    h = client.get("/api/analytics/hotspots").json()
    assert h["clustering_method"] == "grid"
    assert h["noise"] == []


def test_dbscan_api_configurable_settings_and_near_miss_toggle(client, monkeypatch):
    monkeypatch.setenv("ROADGUARD_FLAG_DBSCAN_CLUSTERING", "true")

    # Configure N=4, eps=150m, min_samples=3 via /api/config
    cfg = client.put(
        "/api/config",
        json={"dbscan_eps_meters": 150, "dbscan_min_samples": 3, "dbscan_min_incidents": 4},
    )
    assert cfg.status_code == 200

    # Insert 3 real accidents close together + 1 real outlier + 2 unlocated
    _insert_inc("c1", lat=23.0100, lng=72.5100, label="Main Sq")
    _insert_inc("c2", lat=23.0102, lng=72.5100, label="Main Sq")
    _insert_inc("c3", lat=23.0104, lng=72.5100, label="Main Sq")
    _insert_inc("out1", lat=23.0800, lng=72.5800, label="Highway Mile 9")
    _insert_inc("noloc1", lat=None, lng=None, label="No coords")

    # Also insert 3 near-misses at another junction -> excluded by default!
    _insert_inc("nm1", lat=23.0500, lng=72.5500, label="Near-miss Zone", is_near_miss=True)
    _insert_inc("nm2", lat=23.0502, lng=72.5500, label="Near-miss Zone", is_near_miss=True)
    _insert_inc("nm3", lat=23.0504, lng=72.5500, label="Near-miss Zone", is_near_miss=True)

    # Default: near-misses excluded (1 cluster "Main Sq", 1 noise "Highway Mile 9")
    m = client.get("/api/incidents/map").json()
    assert m["clustering_method"] == "dbscan"
    assert m["eps_meters"] == 150.0
    assert m["min_samples"] == 3
    assert m["unlocated_count"] == 1
    assert len(m["hotspots"]) == 1
    assert m["hotspots"][0]["label"] == "Main Sq"
    assert m["hotspots"][0]["count"] == 3
    assert m["noise_count"] == 1
    assert m["noise"][0]["incident_id"] == "out1"

    h = client.get("/api/analytics/hotspots").json()
    assert h["clustering_method"] == "dbscan"
    assert len(h["locations"]) == 1
    assert h["noise_count"] == 1

    # Toggle include_near_misses=true -> near-miss cluster appears too (2 clusters total)
    m_nm = client.get("/api/incidents/map?include_near_misses=true").json()
    assert len(m_nm["hotspots"]) == 2
    assert {c["label"] for c in m_nm["hotspots"]} == {"Main Sq", "Near-miss Zone"}

    h_nm = client.get("/api/analytics/hotspots?include_near_misses=true").json()
    assert len(h_nm["locations"]) == 2

    # Grid fallback check when N is raised above located count (4) -> 8
    client.put("/api/config", json={"dbscan_min_incidents": 8})
    m_fb = client.get("/api/incidents/map").json()
    assert m_fb["clustering_method"] == "grid_fallback"
    assert "Fewer than 8" in m_fb["fallback_reason"]
    assert m_fb["noise"] == []
