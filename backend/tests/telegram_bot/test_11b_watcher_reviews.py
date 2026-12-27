"""11b tests: interactive /menu, Option A read-only IncidentWatcher, and review button callbacks."""

from __future__ import annotations

import datetime as dt

from app.db.models import ActionHistory, Incident
from app.telegram_bot import repository
from app.telegram_bot.watcher import IncidentWatcher


def test_role_based_menu_and_forged_callback_rejected(bot_session, mock_tg, make_poller):
    _db_file, _eng, Session = bot_session
    token = "123456789:" + ("A" * 35)
    with Session() as db:
        repository.upsert_user(db, "4001", role="subscriber", subscribed=True)
        repository.upsert_user(db, "4002", role="reviewer", subscribed=True)

    _poller, dispatcher, outbound = make_poller(Session)
    outbound.start()
    try:
        dispatcher.process_update(
            {"update_id": 1, "message": {"chat": {"id": 4001, "type": "private"}, "from": {"id": 4001, "is_bot": False}, "text": "/menu"}},
            token,
        )
        dispatcher.process_update(
            {"update_id": 2, "message": {"chat": {"id": 4002, "type": "private"}, "from": {"id": 4002, "is_bot": False}, "text": "/menu"}},
            token,
        )
        # Tampered callback payloads
        dispatcher.process_update(
            {"update_id": 3, "callback_query": {"id": "cb-bad1", "from": {"id": 4002, "is_bot": False}, "message": {"chat": {"id": 4002, "type": "private"}, "message_id": 9}, "data": "rev:drop_db:inc1"}},
            token,
        )
        dispatcher.process_update(
            {"update_id": 4, "callback_query": {"id": "cb-bad2", "from": {"id": 4002, "is_bot": False}, "message": {"chat": {"id": 4002, "type": "private"}, "message_id": 9}, "data": "rev:confirm:../etc/passwd"}},
            token,
        )

        calls = mock_tg.wait_calls(4, timeout=3.0)
        assert len(calls) == 4
        sub_menu = calls[0]["payload"]["reply_markup"]["inline_keyboard"]
        rev_menu = calls[1]["payload"]["reply_markup"]["inline_keyboard"]
        assert all("menu:pending" not in str(row) for row in sub_menu)
        assert any("menu:pending" in str(row) for row in rev_menu)

        assert calls[2]["method"] == "answerCallbackQuery"
        assert "Invalid" in calls[2]["payload"]["text"]
        assert "Invalid" in calls[3]["payload"]["text"]
    finally:
        outbound.stop()


def test_watcher_excludes_primary_near_miss_muted_and_respects_roles(bot_session, mock_tg, make_poller, monkeypatch):
    _db_file, _eng, Session = bot_session
    token = "123456789:" + ("A" * 35)
    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", token)
    monkeypatch.setenv("TELEGRAM_CHAT_ID", "9999")  # primary alert chat must NEVER duplicate via watcher

    with Session() as db:
        repository.upsert_user(db, "9999", role="admin", subscribed=True)       # primary -> excluded
        repository.upsert_user(db, "5001", role="subscriber", subscribed=True)  # active subscriber
        repository.upsert_user(db, "5002", role="reviewer", subscribed=True)    # active reviewer
        repository.upsert_user(db, "5003", role="reviewer", subscribed=True)    # muted reviewer
        repository.update_user_fields(db, "5003", muted_until=dt.datetime.utcnow() + dt.timedelta(minutes=30))

        inc_pending = Incident(
            id="watch-pend-1",
            confidence=79.0,
            severity="High",
            triggered_rules='["collision_overlap"]',
            track_ids="[1,2]",
            location_lat=23.03,
            location_lng=72.58,
            status="pending_review",
            is_near_miss=False,
            created_at=dt.datetime.utcnow(),
        )
        inc_conf = Incident(
            id="watch-conf-1",
            confidence=91.0,
            severity="High",
            triggered_rules='["collision_overlap", "sudden_stop"]',
            track_ids="[3,4]",
            status="confirmed",
            is_near_miss=False,
            created_at=dt.datetime.utcnow(),
        )
        inc_nm = Incident(
            id="watch-nm-1",
            confidence=29.0,
            severity="Low",
            triggered_rules='["near_miss_proximity"]',
            track_ids="[5,6]",
            status="pending_review",
            is_near_miss=True,
            created_at=dt.datetime.utcnow(),
        )
        db.add_all([inc_pending, inc_conf, inc_nm])
        db.commit()

    poller, _dispatcher, outbound = make_poller(Session)
    watcher = IncidentWatcher(session_factory=Session, client=poller.client, outbound=outbound)
    outbound.start()
    try:
        sent = watcher.poll_once()
        # 5002 gets pending (1) + confirmed (1); 5001 gets confirmed only (1) => 3 total.
        # Primary 9999, muted 5003, and near-miss watch-nm-1 produce ZERO notifications.
        assert sent == 3
        calls = mock_tg.wait_calls(3, timeout=3.0)
        assert len(calls) == 3

        recipients = [c["payload"]["chat_id"] for c in calls]
        assert "9999" not in recipients
        assert "5003" not in recipients

        for c in calls:
            txt = c["payload"]["text"]
            assert "watch-nm-1" not in txt
            if c["payload"]["chat_id"] == "5002" and "watch-pend-1" in txt:
                kb = str(c["payload"].get("reply_markup", {}))
                assert "rev:confirm:watch-pend-1" in kb
                assert "rev:false_alarm:watch-pend-1" in kb
                assert "google.com/maps" in kb

        # Second poll with no status change must dispatch 0
        assert watcher.poll_once() == 0
    finally:
        outbound.stop()


def test_review_callback_rbac_idempotency_and_message_edit(bot_session, mock_tg, make_poller):
    _db_file, _eng, Session = bot_session
    token = "123456789:" + ("A" * 35)

    with Session() as db:
        repository.upsert_user(db, "6001", role="subscriber", subscribed=True)
        repository.upsert_user(db, "88006002", role="reviewer", subscribed=True)
        inc = Incident(
            id="rev-inc-01",
            confidence=84.0,
            severity="High",
            triggered_rules='["collision_overlap"]',
            track_ids="[1,2]",
            status="pending_review",
            is_near_miss=False,
            created_at=dt.datetime.utcnow(),
        )
        db.add(inc)
        db.commit()

    _poller, dispatcher, outbound = make_poller(Session)
    outbound.start()
    try:
        # 1. Subscriber tries to confirm via forged callback -> DENIED
        dispatcher.process_update(
            {
                "update_id": 1,
                "callback_query": {
                    "id": "cb-sub",
                    "from": {"id": 6001, "is_bot": False},
                    "message": {"chat": {"id": 6001, "type": "private"}, "message_id": 10},
                    "data": "rev:confirm:rev-inc-01",
                },
            },
            token,
        )
        calls1 = mock_tg.wait_calls(1, timeout=3.0)
        assert "Permission denied" in calls1[0]["payload"]["text"]

        with Session() as db:
            assert db.get(Incident, "rev-inc-01").status == "pending_review"

        # 2. Reviewer confirms -> updates incident + edits message + writes audit
        dispatcher.process_update(
            {
                "update_id": 2,
                "callback_query": {
                    "id": "cb-rev1",
                    "from": {"id": 88006002, "is_bot": False},
                    "message": {"chat": {"id": 88006002, "type": "private"}, "message_id": 22},
                    "data": "rev:confirm:rev-inc-01",
                },
            },
            token,
        )
        calls2 = mock_tg.wait_calls(3, timeout=3.0)
        assert calls2[1]["method"] == "answerCallbackQuery"
        assert "Marked confirmed" in calls2[1]["payload"]["text"]
        assert calls2[2]["method"] == "editMessageText"
        assert "CONFIRMED" in calls2[2]["payload"]["text"]
        assert calls2[2]["payload"]["reply_markup"] == {"inline_keyboard": []}

        # 3. Second tap (false_alarm on already confirmed) -> Idempotent, status stays confirmed!
        dispatcher.process_update(
            {
                "update_id": 3,
                "callback_query": {
                    "id": "cb-rev2",
                    "from": {"id": 88006002, "is_bot": False},
                    "message": {"chat": {"id": 88006002, "type": "private"}, "message_id": 22},
                    "data": "rev:false_alarm:rev-inc-01",
                },
            },
            token,
        )
        calls3 = mock_tg.wait_calls(5, timeout=3.0)
        assert "Already reviewed" in calls3[3]["payload"]["text"]

        with Session() as db:
            assert db.get(Incident, "rev-inc-01").status == "confirmed"
            actions = db.query(ActionHistory).filter(ActionHistory.incident_id == "rev-inc-01").all()
            assert len(actions) == 1
            assert actions[0].actor == "telegram:***6002"
            audits = repository.list_audit_logs(db)
            events = {a["event"] for a in audits}
            assert "unauthorized_review_callback" in events
            assert "review_confirmed" in events
    finally:
        outbound.stop()
