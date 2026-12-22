"""Incident list: server-side sorting, date filters, status filters, stable pagination (Phase 5)."""
import datetime as dt
import json
import sqlite3

import pytest

from app.config import DB_PATH
from test_api_phase2 import client  # noqa: F401  (fixture: app + clean database)

BASE = dt.datetime(2026, 12, 10, 12, 0, 0)
SEV = ["Low", "High", "Medium", "High", "Low", "Medium"]


def add(i, severity="Low", conf=50.0, status="pending_review", place=None, minutes=0, short="overlap", sample=0):
    created = (BASE + dt.timedelta(minutes=minutes)).isoformat(sep=" ")
    with sqlite3.connect(DB_PATH) as db:
        db.execute(
            "INSERT INTO incidents (id, created_at, confidence, severity, triggered_rules, track_ids, status, location_label, short_label, is_sample) "
            "VALUES (?,?,?,?,?,?,?,?,?,?)",
            (f"inc{i:02d}", created, conf, severity, json.dumps(["collision_overlap"]), "[1,2]", status, place, short, sample))


def seed(n=6):
    for i in range(n):
        add(i, severity=SEV[i % 6], conf=[30, 95, 65, 90, 45, 70][i % 6], place=["Zeta Rd", "Alpha St", None, "Mid Ave", "Beta Rd", "Omega Ln"][i % 6],
            status=["pending_review", "confirmed", "false_alarm", "unverified", "pending_review", "confirmed"][i % 6], minutes=i * 10)


def ids(client, **params):
    return [i["id"] for i in client.get("/api/incidents", params={"page_size": 100, **params}).json()["items"]]


def test_default_order_is_newest_first(client):
    seed()
    assert ids(client) == ["inc05", "inc04", "inc03", "inc02", "inc01", "inc00"]


@pytest.mark.parametrize("sort_by,direction,expected", [
    ("created_at", "asc", ["inc00", "inc01", "inc02", "inc03", "inc04", "inc05"]),
    ("confidence", "desc", ["inc01", "inc03", "inc05", "inc02", "inc04", "inc00"]),
    ("confidence", "asc", ["inc00", "inc04", "inc02", "inc05", "inc03", "inc01"]),
])
def test_sorting_by_time_and_confidence(client, sort_by, direction, expected):
    seed()
    assert ids(client, sort_by=sort_by, sort_dir=direction) == expected


def test_severity_sorts_by_meaning_not_alphabet(client):
    seed()      # SEV = Low, High, Medium, High, Low, Medium
    desc = [client.get("/api/incidents", params={"sort_by": "severity", "sort_dir": "desc", "page_size": 100}).json()["items"][k]["severity"] for k in range(6)]
    assert desc == ["High", "High", "Medium", "Medium", "Low", "Low"]          # alphabetical would give Medium, Medium, Low, Low, High, High
    asc = [i["severity"] for i in client.get("/api/incidents", params={"sort_by": "severity", "sort_dir": "asc", "page_size": 100}).json()["items"]]
    assert asc == ["Low", "Low", "Medium", "Medium", "High", "High"]


def test_sorting_by_location_and_status(client):
    seed()
    places = [i["location_label"] for i in client.get("/api/incidents", params={"sort_by": "location", "sort_dir": "asc", "page_size": 100}).json()["items"]]
    assert [p for p in places if p] == sorted(p for p in places if p)
    statuses = [i["status"] for i in client.get("/api/incidents", params={"sort_by": "status", "sort_dir": "asc", "page_size": 100}).json()["items"]]
    assert statuses == sorted(statuses)


def test_ties_never_make_pagination_repeat_or_skip_rows(client):
    for i in range(23):
        add(i, severity="High", conf=80.0, minutes=i % 3)                       # many identical sort keys
    seen = []
    for page in range(1, 6):
        seen += ids(client, sort_by="severity", sort_dir="desc", page=page, page_size=5)
    assert len(seen) == 23 and len(set(seen)) == 23
    assert seen == ids(client, sort_by="severity", sort_dir="desc")             # same order as one big page


def test_unknown_sort_column_is_rejected_not_injected(client):
    for bad in ("id; DROP TABLE incidents", "password", ""):
        assert client.get("/api/incidents", params={"sort_by": bad}).status_code == 422
    assert client.get("/api/incidents", params={"sort_dir": "sideways"}).status_code == 422
    seed(); assert client.get("/api/incidents").json()["total"] == 6            # table untouched


def test_status_filter_includes_unverified_and_filters_combine(client):
    seed()
    assert ids(client, status="unverified") == ["inc03"]
    assert set(ids(client, status="pending_review", severity="Low")) == {"inc00", "inc04"}
    assert ids(client, status="pending_review", severity="High") == []


def test_date_range_uses_utc_and_accepts_zone_suffixes(client):
    seed()      # incidents at 12:00, 12:10 ... 12:50 UTC on 2026-12-10
    naive = ids(client, date_from="2026-12-10T12:15:00", date_to="2026-12-10T12:45:00")
    assert naive == ["inc04", "inc03", "inc02"]
    zulu = ids(client, date_from="2026-12-10T12:15:00Z", date_to="2026-12-10T12:45:00Z")
    assert zulu == naive
    india = ids(client, date_from="2026-12-10T17:45:00+05:30", date_to="2026-12-10T18:15:00+05:30")    # = 12:15 .. 12:45 UTC
    assert india == naive
    assert ids(client, date_from="2026-12-11T00:00:00") == []


def test_local_day_boundaries_for_a_user_in_india(client):
    """A user in IST asks for 'Dec 10' = 2026-12-09T18:30Z .. 2026-12-10T18:29:59Z. An 18:45 UTC incident is Dec 11 for them."""
    add(1, minutes=-330)           # 06:30 UTC  = 12:00 IST Dec 10  -> inside
    add(2, minutes=405)            # 18:45 UTC  = 00:15 IST Dec 11  -> outside
    got = ids(client, date_from="2026-12-09T18:30:00Z", date_to="2026-12-10T18:29:59Z")
    assert got == ["inc01"]


def test_search_and_sort_and_paging_work_together(client):
    seed()
    r = client.get("/api/incidents", params={"search": "Rd", "sort_by": "location", "sort_dir": "asc", "page_size": 1, "page": 2}).json()
    assert r["total"] == 2 and [i["location_label"] for i in r["items"]] == ["Zeta Rd"]
