"""11d tests: /lang en|hi|gu isolation, /faq & keyword matching, crash isolation, reload simulation, admin API & purge."""

from __future__ import annotations

import json
import tempfile
from pathlib import Path

from fastapi.testclient import TestClient

from app.detection.signals import DetectorConfig, MultiSignalDetector
from app.main import app
from app.telegram_bot import repository
from app.telegram_bot.i18n import t
from app.telegram_bot.poller import TelegramBotPoller
from app.telegram_bot.reports import save_user_report


def test_lang_per_chat_isolation_fallback_and_faq(bot_session, mock_tg, make_poller):
    _db_file, _eng, Session = bot_session
    token = "123456789:" + ("A" * 35)
    chat_hi = 8100001
    chat_gu = 8100002

    with Session() as db:
        repository.upsert_user(db, str(chat_hi), role="subscriber", lang="en")
        repository.upsert_user(db, str(chat_gu), role="subscriber", lang="en")

    # Missing translation key in hi/gu safely falls back to English
    assert "confirmed" in t("hi", "faq_privacy").lower() or "anpr" in t("hi", "faq_privacy").lower()

    _poller, dispatcher, outbound = make_poller(Session)
    outbound.start()
    try:
        dispatcher.process_update(
            {"update_id": 1, "message": {"chat": {"id": chat_hi, "type": "private"}, "from": {"id": chat_hi, "is_bot": False}, "text": "/lang hi"}},
            token,
        )
        dispatcher.process_update(
            {"update_id": 2, "message": {"chat": {"id": chat_gu, "type": "private"}, "from": {"id": chat_gu, "is_bot": False}, "text": "/lang gu"}},
            token,
        )
        dispatcher.process_update(
            {"update_id": 3, "message": {"chat": {"id": chat_hi, "type": "private"}, "from": {"id": chat_hi, "is_bot": False}, "text": "/faq"}},
            token,
        )
        dispatcher.process_update(
            {"update_id": 4, "message": {"chat": {"id": chat_gu, "type": "private"}, "from": {"id": chat_gu, "is_bot": False}, "text": "/faq"}},
            token,
        )
        dispatcher.process_update(
            {"update_id": 5, "message": {"chat": {"id": chat_hi, "type": "private"}, "from": {"id": chat_hi, "is_bot": False}, "text": "tell me about privacy and plates"}},
            token,
        )
        dispatcher.process_update(
            {"update_id": 6, "message": {"chat": {"id": chat_hi, "type": "private"}, "from": {"id": chat_hi, "is_bot": False}, "text": "random unrecognized question"}},
            token,
        )
        dispatcher.process_update(
            {"update_id": 7, "message": {"chat": {"id": chat_gu, "type": "private"}, "from": {"id": chat_gu, "is_bot": False}, "text": "/lang zz"}},
            token,
        )

        calls = mock_tg.wait_calls(7, timeout=4.0)
        assert len(calls) == 7
        assert "हिंदी" in calls[0]["payload"]["text"]
        assert "ગુજરાતી" in calls[1]["payload"]["text"]
        assert "AI चैट नहीं" in calls[2]["payload"]["text"]
        assert "AI ચેટ નથી" in calls[3]["payload"]["text"]
        assert "Privacy FAQ" in calls[4]["payload"]["text"]
        assert "AI चैट नहीं" in calls[5]["payload"]["text"]
        assert "/lang en" in calls[6]["payload"]["text"]
    finally:
        outbound.stop()


def test_forced_crash_isolation_and_reload_single_poller(bot_session, mock_tg, make_poller, monkeypatch):
    _db_file, _eng, Session = bot_session
    token = "123456789:" + ("A" * 35)
    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", token)

    poller1, dispatcher1, outbound1 = make_poller(Session)
    poller2, _dispatcher2, _outbound2 = make_poller(Session)

    # Simulate reload: poller1 holds lease; poller2 MUST NOT call getUpdates concurrently
    mock_tg.updates_queue.append(
        {"update_id": 200, "message": {"chat": {"id": 9100001, "type": "private"}, "from": {"id": 9100001, "is_bot": False}, "text": "/start"}}
    )

    def crashing_process(_upd, _tok):
        raise RuntimeError("Simulated unexpected bot bug")

    dispatcher1.process_update = crashing_process  # type: ignore[method-assign]

    outbound1.start()
    try:
        # 1. Forced handler crash stays isolated inside _safe_dispatch (never kills caller/detection)
        ok, count = poller1.poll_once()
        assert ok is True and count == 1
        poller1._safe_dispatch({"update_id": 201}, token)

        # 2. Second worker under --reload skips cleanly instead of colliding with poller1
        ok2, count2 = poller2.poll_once()
        assert ok2 is False and count2 == 0
        assert "lease" in (poller2._last_error or "").lower()

        # 3. Clean stop releases lease so worker 2 can seamlessly take over
        poller1.stop()
        ok3, _ = poller2.poll_once()
        assert ok3 is True
        poller2.stop()

        # 4. Core detector continues functioning normally
        det = MultiSignalDetector(DetectorConfig(inspect=False))
        assert det.update({}, 0, 0.0) == []
    finally:
        outbound1.stop()


def test_admin_api_masks_secrets_and_purges_personal_data(monkeypatch, tmp_path):
    token = "123456789:" + ("A" * 35)
    raw_chat = "987654321"
    monkeypatch.setenv("ROADGUARD_FLAG_TELEGRAM_BOT", "true")
    monkeypatch.setenv("ROADGUARD_FLAG_AUTH", "false")
    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", token)

    with TestClient(app) as client:
        # Upsert user -> masked chat_id in response, zero token leakage
        r_add = client.post(
            "/api/telegram-bot/users",
            json={"chat_id": raw_chat, "role": "reviewer", "display_label": "Traffic Lead", "subscribed": True},
        )
        assert r_add.status_code == 200
        assert raw_chat not in r_add.text
        assert r_add.json()["user"]["chat_id_masked"] == "***4321"

        for ep in ("/api/telegram-bot/status", "/api/telegram-bot/users", "/api/telegram-bot/audit"):
            res = client.get(ep)
            assert res.status_code == 200
            body_text = json.dumps(res.json())
            assert token not in body_text
            assert raw_chat not in body_text

        # Seed a user report with personal chat_id & media inside BOT_MEDIA_DIR, then purge
        repository.BOT_MEDIA_DIR.mkdir(parents=True, exist_ok=True)
        media_file = repository.BOT_MEDIA_DIR / "purge_me_test.jpg"
        media_file.write_bytes(b"\xff\xd8\xff\xe0PURGETEST")

        from app.db.database import SessionLocal
        with SessionLocal() as db:
            save_user_report(
                db,
                chat_id=raw_chat,
                media_type="photo",
                media_path=str(media_file),
                file_sha256="purge-sha-001",
                lat=None,
                lng=None,
                summary="Purge test",
            )

        r_purge = client.post("/api/telegram-bot/purge", json={})
        assert r_purge.status_code == 200
        assert r_purge.json()["media_deleted"] >= 1
        assert not media_file.exists()

        # Clean up test user
        assert client.delete(f"/api/telegram-bot/users/{raw_chat}").status_code == 200
