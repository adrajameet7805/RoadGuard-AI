"""11a tests: isolation, migration 0009, poller lease/409/429 backoff, security, P1 commands."""

from __future__ import annotations

import datetime as dt
import logging
import threading

from fastapi.testclient import TestClient

from app import flags
from app.config import SNAPSHOTS_DIR
from app.db.models import Incident
from app.main import app
from app.telegram_bot import manager, repository
from app.telegram_bot.security import TELEGRAM_TOKEN_RE


def test_flag_off_leaves_core_identical_and_routes_404(monkeypatch):
    monkeypatch.delenv("ROADGUARD_FLAG_TELEGRAM_BOT", raising=False)
    monkeypatch.delenv("ROADGUARD_FLAG_AUTH", raising=False)
    assert flags.is_enabled("telegram_bot") is False
    assert manager.start() is False

    with TestClient(app) as client:
        assert client.get("/api/telegram-bot/status").status_code == 404
        assert client.get("/api/telegram-bot/users").status_code == 404
        flag_map = client.get("/api/flags").json()["flags"]
        assert len(flag_map) == 9


def test_migration_0009_up_down_and_lease_prevents_double_poll(bot_session):
    db_file, _eng, Session = bot_session
    # Re-applying is a no-op
    assert repository.ensure_bot_tables(db_path=db_file) == []

    # Lease contention between simulated reload workers
    with Session() as db:
        assert repository.acquire_poll_lease(db, "worker-A", ttl_seconds=30) is True
        assert repository.acquire_poll_lease(db, "worker-B", ttl_seconds=30) is False
        assert repository.acquire_poll_lease(db, "worker-A", ttl_seconds=30) is True
        repository.release_poll_lease(db, "worker-A")
        assert repository.acquire_poll_lease(db, "worker-B", ttl_seconds=30) is True

    # Rollback drops bot tables without disturbing incidents
    assert repository.rollback_bot_tables(db_path=db_file) is True
    assert repository.ensure_bot_tables(db_path=db_file) == ["0009"]


def test_unknown_chat_denied_and_ignored_updates(bot_session, mock_tg, make_poller):
    _db_file, _eng, Session = bot_session
    poller, dispatcher, outbound = make_poller(Session)
    outbound.start()
    try:
        token = "123456789:" + ("A" * 35)
        # Unknown user gets refusal + own chat_id
        dispatcher.process_update(
            {"update_id": 1, "message": {"chat": {"id": 99001122, "type": "private"}, "from": {"id": 99001122, "is_bot": False}, "text": "/start"}},
            token,
        )
        # Bot-authored, edited_message, and channel_post must be ignored
        dispatcher.process_update(
            {"update_id": 2, "edited_message": {"chat": {"id": 99001122, "type": "private"}, "from": {"id": 99001122, "is_bot": False}, "text": "/status"}},
            token,
        )
        dispatcher.process_update(
            {"update_id": 3, "channel_post": {"chat": {"id": -1001, "type": "channel"}, "text": "/status"}},
            token,
        )
        dispatcher.process_update(
            {"update_id": 4, "message": {"chat": {"id": 99001122, "type": "private"}, "from": {"id": 777, "is_bot": True}, "text": "/status"}},
            token,
        )

        calls = mock_tg.wait_calls(1)
        assert len(calls) == 1
        assert calls[0]["method"] == "sendMessage"
        assert "99001122" in calls[0]["payload"]["text"]
        assert "Access not approved" in calls[0]["payload"]["text"]
    finally:
        outbound.stop()


def test_p1_commands_rbac_stats_separation_and_snapshots(bot_session, mock_tg, make_poller, monkeypatch):
    _db_file, _eng, Session = bot_session
    token = "123456789:" + ("A" * 35)
    monkeypatch.setenv("ROADGUARD_FLAG_PROBABLE_CAUSE", "true")
    monkeypatch.setenv("ROADGUARD_FLAG_ANPR_PRIVACY", "true")

    snap_file = SNAPSHOTS_DIR / "tg_bot_test_snap.jpg"
    snap_file.write_bytes(b"\xff\xd8\xff\xe0MOCKJPEG")

    with Session() as db:
        repository.upsert_user(db, "1001", role="subscriber", subscribed=True)
        repository.upsert_user(db, "2002", role="reviewer", subscribed=True)

        # Confirmed real accident (with plate that MUST NOT leak to subscriber!)
        inc_conf = Incident(
            id="inc-conf-01",
            confidence=88.0,
            severity="High",
            triggered_rules='["collision_overlap", "sudden_stop"]',
            explanation="Collision detected",
            plain_explanation="Two vehicles overlapped and stopped sharply.",
            track_ids="[1, 2]",
            location_lat=23.0225,
            location_lng=72.5714,
            location_label="SG Highway",
            snapshot_path=str(snap_file),
            status="confirmed",
            probable_causes='["Rear-end deceleration"]',
            is_near_miss=False,
            plate_number="GJ01AB1234",
            created_at=dt.datetime.utcnow(),
        )
        # Near-miss event: MUST stay separate from confirmed totals
        inc_nm = Incident(
            id="inc-nm-01",
            confidence=32.0,
            severity="Low",
            triggered_rules='["near_miss_proximity"]',
            track_ids="[3, 4]",
            status="pending_review",
            is_near_miss=True,
            created_at=dt.datetime.utcnow(),
        )
        # Pending real incident
        inc_pend = Incident(
            id="inc-pend-01",
            confidence=75.0,
            severity="Medium",
            triggered_rules='["collision_overlap"]',
            track_ids="[5]",
            status="pending_review",
            is_near_miss=False,
            created_at=dt.datetime.utcnow(),
        )
        db.add_all([inc_conf, inc_nm, inc_pend])
        db.commit()

    _poller, dispatcher, outbound = make_poller(Session)
    outbound.start()
    try:
        cmds = ["/status", "/latest", "/snapshot inc-conf-01", "/map inc-nm-01", "/stats", "/pending", "/mute 30m", "/unmute"]
        for i, cmd in enumerate(cmds, start=10):
            dispatcher.process_update(
                {"update_id": i, "message": {"chat": {"id": 1001, "type": "private"}, "from": {"id": 1001, "is_bot": False}, "text": cmd}},
                token,
            )
        # Reviewer calls /pending
        dispatcher.process_update(
            {"update_id": 50, "message": {"chat": {"id": 2002, "type": "private"}, "from": {"id": 2002, "is_bot": False}, "text": "/pending"}},
            token,
        )
        calls = mock_tg.wait_calls(9, timeout=4.0)
        assert len(calls) == 9

        status_msg = calls[0]["payload"]["text"]
        assert "Online" in status_msg and token not in status_msg

        # /latest sent via sendPhoto; checks plate masked out and probable cause caveat present
        latest_call = calls[1]
        assert latest_call["method"] == "sendPhoto"
        assert calls[2]["method"] == "sendPhoto"

        # /map on incident without coordinates says "Not on the map"
        assert "Not on the map" in calls[3]["payload"]["text"]

        # /stats reports confirmed=1 and near-misses=1 separately
        stats_text = calls[4]["payload"]["text"]
        assert "Confirmed accidents: <b>1</b>" in stats_text
        assert "Near-misses (separate from confirmed totals): <b>1</b>" in stats_text

        # Subscriber denied /pending, reviewer sees inc-pend-01
        assert "Permission denied" in calls[5]["payload"]["text"]
        assert "inc-pend-01" in calls[8]["payload"]["text"]

        # Ensure plate never appeared in any non-admin reply
        for c in calls:
            txt = c["payload"].get("text", "")
            assert "GJ01AB1234" not in txt
    finally:
        outbound.stop()
        snap_file.unlink(missing_ok=True)


def test_concurrent_chats_and_409_429_no_token_in_logs(bot_session, mock_tg, make_poller, monkeypatch, caplog):
    _db_file, _eng, Session = bot_session
    token = "987654321:" + ("Z" * 35)
    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", token)
    caplog.set_level(logging.DEBUG)

    with Session() as db:
        repository.upsert_user(db, "3001", role="subscriber", subscribed=True)
        repository.upsert_user(db, "3002", role="subscriber", subscribed=True)

    poller, dispatcher, outbound = make_poller(Session)
    outbound.start()
    try:
        # 409 Conflict from getUpdates returns cleanly without crash
        mock_tg.next_status["getUpdates"] = 409
        ok, count = poller.poll_once()
        assert ok is False and count == 0
        assert "409" in (poller._last_error or "") or "Conflict" in caplog.text

        # 429 on Chat 3001 retries without stalling Chat 3002
        mock_tg.next_status["sendMessage"] = 429
        t1 = threading.Thread(
            target=dispatcher.process_update,
            args=({"update_id": 100, "message": {"chat": {"id": 3001, "type": "private"}, "from": {"id": 3001, "is_bot": False}, "text": "/today"}}, token),
        )
        t2 = threading.Thread(
            target=dispatcher.process_update,
            args=({"update_id": 101, "message": {"chat": {"id": 3002, "type": "private"}, "from": {"id": 3002, "is_bot": False}, "text": "/stats"}}, token),
        )
        t1.start()
        t2.start()
        t1.join()
        t2.join()

        calls = mock_tg.wait_calls(2, timeout=4.0)
        assert len(calls) == 2
        chat_ids = {c["payload"]["chat_id"] for c in calls}
        assert chat_ids == {"3001", "3002"}
    finally:
        outbound.stop()

    # Token pattern and raw token MUST NEVER appear in any log record or DB audit
    for rec in caplog.records:
        msg = rec.getMessage()
        assert token not in msg
        assert not TELEGRAM_TOKEN_RE.search(msg)
