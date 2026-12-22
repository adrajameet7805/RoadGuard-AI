"""Settings persistence/validation and the incident audit trail."""
import pytest

from app.db import crud, history, settings_store
from app.db.settings_store import SettingsValidationError


def test_defaults_match_the_spec(db):
    v = settings_store.get_all(db)
    assert v["persistence_frames"] == 8
    assert v["cooldown_seconds"] == 15
    assert v["process_every_nth_frame"] == 2
    assert v["false_alarm_countdown_seconds"] == 10
    assert v["resize_width"] == 640


def test_settings_persist_across_sessions(db, db_path):
    settings_store.update_many(db, {"persistence_frames": 5, "cooldown_seconds": 30})
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    fresh = sessionmaker(bind=create_engine(f"sqlite:///{db_path}"))()
    v = settings_store.get_all(fresh)
    assert v["persistence_frames"] == 5 and v["cooldown_seconds"] == 30.0


@pytest.mark.parametrize("bad", [
    {"persistence_frames": 0}, {"persistence_frames": 99}, {"persistence_frames": 2.5},
    {"persistence_frames": True}, {"theme": "pink"}, {"allowed_extensions": [".exe"]},
    {"nonexistent": 1}, {"max_upload_mb": "big"},
])
def test_invalid_values_are_rejected_with_messages(db, bad):
    with pytest.raises(SettingsValidationError) as err:
        settings_store.update_many(db, bad)
    assert err.value.errors


def test_one_bad_value_blocks_the_whole_update(db):
    with pytest.raises(SettingsValidationError):
        settings_store.update_many(db, {"persistence_frames": 4, "cooldown_seconds": -1})
    assert settings_store.get(db, "persistence_frames") == 8   # nothing was saved


def test_secret_is_never_sent_to_the_browser(db):
    settings_store.update_many(db, {"telegram_bot_token": "123:ABC"})
    pub = settings_store.public_view(settings_store.get_all(db))
    assert pub["telegram_bot_token"] == "" and pub["telegram_bot_token_is_set"] is True


def test_detector_config_built_from_settings(db):
    settings_store.update_many(db, {"persistence_frames": 6, "min_signals": 1})
    crud.update_settings(db, sensitivity=1.4)
    cfg = settings_store.build_detector_config(db)
    assert (cfg.persistence_frames, cfg.min_signals, cfg.sensitivity) == (6, 1, 1.4)


def make_incident(db):
    return crud.create_incident(
        db, id="inc1", confidence=70.0, severity="Medium",
        triggered_rules=["collision_overlap"], track_ids=[1, 2], status="pending_review")


def test_status_change_is_logged(db):
    make_incident(db)
    history.change_status(db, "inc1", "confirmed", actor="operator")
    rows = history.list_actions(db, "inc1")
    assert [(r.action, r.from_status, r.to_status, r.actor) for r in rows] == \
        [("confirmed", "pending_review", "confirmed", "operator")]


def test_countdown_expiry_becomes_unverified_never_confirmed(db):
    make_incident(db)
    inc = history.change_status(db, "inc1", "unverified", actor="system")
    assert inc.status == "unverified"
    assert history.list_actions(db, "inc1")[0].action == "expired_unverified"


def test_unknown_status_and_unknown_incident(db):
    make_incident(db)
    with pytest.raises(ValueError):
        history.change_status(db, "inc1", "banana")
    assert history.change_status(db, "missing", "confirmed") is None
