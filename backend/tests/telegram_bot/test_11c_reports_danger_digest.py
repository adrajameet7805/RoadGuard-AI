"""11c tests: /report multi-step wizard, danger-zone DBSCAN check, and /digest scheduler."""

from __future__ import annotations

import datetime as dt

import cv2
import numpy as np
from sqlalchemy import text

from app.db.models import Incident
from app.telegram_bot import repository, state
from app.telegram_bot.digest import DigestScheduler


def _jpeg_bytes(seed: int = 10) -> bytes:
    img = np.full((64, 64, 3), seed, dtype=np.uint8)
    ok, buf = cv2.imencode(".jpg", img)
    assert ok
    return buf.tobytes()


def test_report_flow_validation_duplicate_rate_limit_cancel_and_expiry(bot_session, mock_tg, make_poller):
    _db_file, _eng, Session = bot_session
    token = "123456789:" + ("A" * 35)
    chat = 7100001

    with Session() as db:
        repository.upsert_user(db, str(chat), role="subscriber", subscribed=True)

    valid_jpg1 = _jpeg_bytes(20)
    mock_tg.files["photos/bad.jpg"] = b"MZ\x90\x00NOT_AN_IMAGE"
    mock_tg.file_meta["f-bad"] = {"file_id": "f-bad", "file_size": len(b"MZ\x90\x00NOT_AN_IMAGE"), "file_path": "photos/bad.jpg"}
    mock_tg.file_meta["f-huge"] = {"file_id": "f-huge", "file_size": 25 * 1024 * 1024, "file_path": "photos/huge.jpg"}
    mock_tg.files["photos/ok1.jpg"] = valid_jpg1
    mock_tg.file_meta["f-ok1"] = {"file_id": "f-ok1", "file_size": len(valid_jpg1), "file_path": "photos/ok1.jpg"}

    _poller, dispatcher, outbound = make_poller(Session)
    outbound.start()
    try:
        # Start /report flow -> step 1 media
        dispatcher.process_update(
            {"update_id": 1, "message": {"chat": {"id": chat, "type": "private"}, "from": {"id": chat, "is_bot": False}, "text": "/report"}},
            token,
        )
        # /status mid-flow still works cleanly without wiping state!
        dispatcher.process_update(
            {"update_id": 2, "message": {"chat": {"id": chat, "type": "private"}, "from": {"id": chat, "is_bot": False}, "text": "/status"}},
            token,
        )
        # Invalid bytes rejected
        dispatcher.process_update(
            {"update_id": 3, "message": {"chat": {"id": chat, "type": "private"}, "from": {"id": chat, "is_bot": False}, "photo": [{"file_id": "f-bad", "file_size": 100}]}},
            token,
        )
        # Oversize rejected
        dispatcher.process_update(
            {"update_id": 4, "message": {"chat": {"id": chat, "type": "private"}, "from": {"id": chat, "is_bot": False}, "photo": [{"file_id": "f-huge", "file_size": 25 * 1024 * 1024}]}},
            token,
        )
        # Valid image advances to location -> then share location -> then summary
        dispatcher.process_update(
            {"update_id": 5, "message": {"chat": {"id": chat, "type": "private"}, "from": {"id": chat, "is_bot": False}, "photo": [{"file_id": "f-ok1", "file_size": len(valid_jpg1)}]}},
            token,
        )
        dispatcher.process_update(
            {"update_id": 6, "message": {"chat": {"id": chat, "type": "private"}, "from": {"id": chat, "is_bot": False}, "location": {"latitude": 23.0225, "longitude": 72.5714}}},
            token,
        )
        dispatcher.process_update(
            {"update_id": 7, "message": {"chat": {"id": chat, "type": "private"}, "from": {"id": chat, "is_bot": False}, "text": "Two bikes skidded near junction"}},
            token,
        )

        calls = mock_tg.wait_calls(7, timeout=4.0)
        assert len(calls) == 7
        assert "Step 1/3" in calls[0]["payload"]["text"]
        assert "Online" in calls[1]["payload"]["text"]
        assert "Unsupported image format" in calls[2]["payload"]["text"]
        assert "20 MB" in calls[3]["payload"]["text"]
        assert "Step 2/3" in calls[4]["payload"]["text"]
        assert "Step 3/3" in calls[5]["payload"]["text"]
        assert "Received. This is unverified and will be reviewed." in calls[6]["payload"]["text"]

        with Session() as db:
            # Saved strictly in telegram_reports, ZERO incidents created
            assert db.query(Incident).count() == 0
            reps = repository.list_reports(db)
            assert len(reps) == 1
            assert reps[0]["status"] == "Unverified, user-submitted"
            assert reps[0]["location_lat"] == 23.0225

        # Duplicate media MUST be rejected
        dispatcher.process_update(
            {"update_id": 8, "message": {"chat": {"id": chat, "type": "private"}, "from": {"id": chat, "is_bot": False}, "text": "/report"}},
            token,
        )
        dispatcher.process_update(
            {"update_id": 9, "message": {"chat": {"id": chat, "type": "private"}, "from": {"id": chat, "is_bot": False}, "photo": [{"file_id": "f-ok1", "file_size": len(valid_jpg1)}]}},
            token,
        )
        calls2 = mock_tg.wait_calls(9, timeout=3.0)
        assert "Duplicate media" in calls2[8]["payload"]["text"]

        # /cancel clears active state
        dispatcher.process_update(
            {"update_id": 10, "message": {"chat": {"id": chat, "type": "private"}, "from": {"id": chat, "is_bot": False}, "text": "/cancel"}},
            token,
        )
        mock_tg.wait_calls(10, timeout=3.0)
        with Session() as db:
            assert state.get_chat_state(db, str(chat)) is None

        # State TTL expiry clears expired flows automatically
        with Session() as db:
            state.set_chat_state(db, str(chat), flow="report", step="media", data={}, ttl_minutes=1)
            db.execute(
                text("UPDATE telegram_chat_state SET expires_at = :past WHERE chat_id = :cid"),
                {"past": dt.datetime.utcnow() - dt.timedelta(minutes=5), "cid": str(chat)},
            )
            db.commit()
            assert state.get_chat_state(db, str(chat)) is None

        # Rate limit (3/hr): seed 2 more reports -> 4th /report blocked
        with Session() as db:
            from app.telegram_bot import reports as tg_reports
            for idx in range(2):
                tg_reports.save_user_report(
                    db, chat_id=str(chat), media_type="photo", media_path="",
                    file_sha256=f"sha-{idx}", lat=None, lng=None, summary="test"
                )
        dispatcher.process_update(
            {"update_id": 11, "message": {"chat": {"id": chat, "type": "private"}, "from": {"id": chat, "is_bot": False}, "text": "/report"}},
            token,
        )
        calls3 = mock_tg.wait_calls(11, timeout=3.0)
        assert "rate limit" in calls3[10]["payload"]["text"].lower()
    finally:
        outbound.stop()


def test_danger_zone_check_flag_off_vs_on_and_daily_digest(bot_session, mock_tg, make_poller, monkeypatch):
    _db_file, _eng, Session = bot_session
    token = "123456789:" + ("A" * 35)
    chat_sub = 7200001
    chat_muted = 7200002
    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", token)

    with Session() as db:
        repository.upsert_user(db, str(chat_sub), role="subscriber", subscribed=True, digest=False)
        repository.upsert_user(db, str(chat_muted), role="subscriber", subscribed=True, digest=True)
        repository.update_user_fields(db, str(chat_muted), muted_until=dt.datetime.utcnow() + dt.timedelta(hours=2))

        # Seed 5 clustered confirmed incidents (meets default dbscan_min_incidents=5 & min_samples=3)
        for i in range(5):
            db.add(Incident(
                id=f"dz-{i}",
                confidence=86.0,
                severity="High",
                triggered_rules='["collision_overlap"]',
                track_ids="[1,2]",
                location_lat=23.0225 + (i * 0.0001),
                location_lng=72.5714 + (i * 0.0001),
                location_label="SG Highway Cluster",
                status="confirmed",
                is_near_miss=False,
                created_at=dt.datetime.utcnow(),
            ))
        # Seed 1 near-miss in another city -> MUST NOT count as confirmed
        db.add(Incident(
            id="dz-nm",
            confidence=30.0,
            severity="Low",
            triggered_rules='["near_miss_proximity"]',
            track_ids="[9]",
            location_lat=19.0760,
            location_lng=72.8777,
            status="pending_review",
            is_near_miss=True,
            created_at=dt.datetime.utcnow(),
        ))
        db.commit()

    poller, dispatcher, outbound = make_poller(Session)
    digest_sched = DigestScheduler(session_factory=Session, client=poller.client, outbound=outbound)
    outbound.start()
    try:
        # Flag OFF -> Danger Zone Check says Not available
        monkeypatch.delenv("ROADGUARD_FLAG_DBSCAN_CLUSTERING", raising=False)
        dispatcher.process_update(
            {"update_id": 1, "message": {"chat": {"id": chat_sub, "type": "private"}, "from": {"id": chat_sub, "is_bot": False}, "location": {"latitude": 23.0230, "longitude": 72.5720}}},
            token,
        )
        calls1 = mock_tg.wait_calls(1, timeout=3.0)
        assert "Not available" in calls1[0]["payload"]["text"]

        # Flag ON -> returns cluster distance + statistical caveat
        monkeypatch.setenv("ROADGUARD_FLAG_DBSCAN_CLUSTERING", "true")
        dispatcher.process_update(
            {"update_id": 2, "message": {"chat": {"id": chat_sub, "type": "private"}, "from": {"id": chat_sub, "is_bot": False}, "location": {"latitude": 23.0230, "longitude": 72.5720}}},
            token,
        )
        # /digest on updates preference
        dispatcher.process_update(
            {"update_id": 3, "message": {"chat": {"id": chat_sub, "type": "private"}, "from": {"id": chat_sub, "is_bot": False}, "text": "/digest on"}},
            token,
        )
        calls2 = mock_tg.wait_calls(3, timeout=3.0)
        dz_text = calls2[1]["payload"]["text"]
        assert "SG Highway Cluster" in dz_text
        assert "statistical grouping of recorded incidents, not a confirmed dangerous location" in dz_text
        assert "Daily digest alerts enabled" in calls2[2]["payload"]["text"]

        # Digest runs once for active unmuted chat_sub, skips muted chat_muted
        sent = digest_sched.maybe_send_due(force=True)
        assert sent == 1
        calls3 = mock_tg.wait_calls(4, timeout=3.0)
        digest_msg = calls3[3]["payload"]["text"]
        assert calls3[3]["payload"]["chat_id"] == str(chat_sub)
        assert "Confirmed accidents: <b>5</b>" in digest_msg
        assert "Near-misses (separate from confirmed totals): <b>1</b>" in digest_msg

        # Re-running same calendar day skips cleanly (0)
        assert digest_sched.maybe_send_due(force=True) == 0
    finally:
        outbound.stop()
