"""Tests for Phase 10 authentication, Argon2id hashing, brute-force lockout, RBAC, WS/media protection, and audit logs."""

import datetime as dt
import io
import logging
import subprocess
import sys
from pathlib import Path

import pytest
from starlette.websockets import WebSocketDisconnect

from app.auth import security, service
from app.db.database import SessionLocal
from app.db.models import AuthAuditLog, Incident, LoginAttempt, User
from app.main import on_startup, parse_cors_origins
from test_api_phase2 import client  # noqa: F401


STRONG_SECRET = "test-only-roadguard-secret-key-at-least-48-characters-long"


def _clear_auth_tables():
    with SessionLocal() as db:
        db.query(AuthAuditLog).delete()
        db.query(LoginAttempt).delete()
        db.query(User).delete()
        db.commit()


@pytest.fixture
def auth_on(monkeypatch):
    _clear_auth_tables()
    monkeypatch.setenv("ROADGUARD_FLAG_AUTH", "true")
    monkeypatch.setenv("ROADGUARD_AUTH_SECRET", STRONG_SECRET)
    monkeypatch.setenv("ROADGUARD_LOGIN_MAX_ATTEMPTS", "5")
    monkeypatch.setenv("ROADGUARD_LOGIN_LOCKOUT_SECONDS", "900")
    yield
    _clear_auth_tables()


def _seed_users():
    with SessionLocal() as db:
        service.create_user(db, username="admin1", password="AdminPassword!1", role="admin")
        service.create_user(db, username="oper1", password="OperPassword!1", role="operator")
        service.create_user(db, username="view1", password="ViewPassword!1", role="viewer")


def _login(client, username: str, password: str, remember_me: bool = False):
    return client.post(
        "/api/auth/login",
        json={"username": username, "password": password, "remember_me": remember_me},
    )


def test_flag_off_keeps_existing_behavior_and_hides_auth_endpoints(client, monkeypatch):
    monkeypatch.delenv("ROADGUARD_FLAG_AUTH", raising=False)
    monkeypatch.delenv("ROADGUARD_AUTH_SECRET", raising=False)

    assert client.get("/api/overview").status_code == 200
    assert client.get("/api/incidents").status_code == 200
    assert client.get("/api/auth/status").json() == {"auth_enabled": False}
    assert client.post("/api/auth/login", json={"username": "a", "password": "b"}).status_code == 404
    assert parse_cors_origins("") == ["*"]


def test_missing_or_weak_secret_refuses_auth_and_startup(client, monkeypatch):
    monkeypatch.setenv("ROADGUARD_FLAG_AUTH", "true")
    monkeypatch.delenv("ROADGUARD_AUTH_SECRET", raising=False)

    with pytest.raises(security.AuthConfigError):
        on_startup()
    r = client.get("/api/overview")
    assert r.status_code == 503
    assert "ROADGUARD_AUTH_SECRET" in r.json()["detail"]

    monkeypatch.setenv("ROADGUARD_AUTH_SECRET", "too-short")
    with pytest.raises(security.AuthConfigError):
        on_startup()
    assert client.get("/api/overview").status_code == 503


def test_password_hashing_and_secret_never_leaks(client, auth_on):
    _seed_users()
    with SessionLocal() as db:
        u = db.query(User).filter(User.username == "admin1").first()
        assert u.password_hash.startswith("$argon2id$")
        assert "AdminPassword!1" not in u.password_hash
        assert security.verify_password(u.password_hash, "AdminPassword!1") is True
        assert security.verify_password(u.password_hash, "WrongPass!1") is False

    log_buf = io.StringIO()
    handler = logging.StreamHandler(log_buf)
    logging.getLogger().addHandler(handler)
    try:
        res = _login(client, "admin1", "AdminPassword!1")
        assert res.status_code == 200
        tok = res.json()["access_token"]
        users_res = client.get("/api/auth/users", headers={"Authorization": f"Bearer {tok}"})
        assert users_res.status_code == 200
        body_text = users_res.text + res.text
        assert "AdminPassword!1" not in users_res.text
        assert "$argon2id$" not in users_res.text
        assert STRONG_SECRET not in body_text

        bad = _login(client, "admin1", "WrongLoginPass!99")
        assert bad.status_code == 401
        logs = log_buf.getvalue()
        assert "AdminPassword!1" not in logs
        assert "WrongLoginPass!99" not in logs
        assert STRONG_SECRET not in logs
    finally:
        logging.getLogger().removeHandler(handler)


def test_login_generic_errors_lockout_and_retry_after(client, auth_on):
    _seed_users()

    # Unknown user and wrong password must produce identical generic error (across distinct IPs)
    r_unknown = client.post(
        "/api/auth/login",
        json={"username": "no_such_user", "password": "SomePass!123"},
        headers={"X-Forwarded-For": "10.0.0.1"},
    )
    r_wrong = client.post(
        "/api/auth/login",
        json={"username": "oper1", "password": "WrongPass!123"},
        headers={"X-Forwarded-For": "10.0.0.2"},
    )
    assert r_unknown.status_code == 401
    assert r_wrong.status_code == 401
    assert r_unknown.json()["detail"] == "Invalid username or password"
    assert r_wrong.json()["detail"] == "Invalid username or password"

    # Trigger per-username lockout on 5th failed attempt for oper1 across varying IPs
    for i in range(3):
        r = client.post(
            "/api/auth/login",
            json={"username": "oper1", "password": "WrongPass!123"},
            headers={"X-Forwarded-For": f"10.0.0.{i + 3}"},
        )
        assert r.status_code == 401
    r5 = client.post(
        "/api/auth/login",
        json={"username": "oper1", "password": "WrongPass!123"},
        headers={"X-Forwarded-For": "10.0.0.99"},
    )
    assert r5.status_code == 429
    assert int(r5.headers["Retry-After"]) > 0

    # Even right password is blocked while locked out
    r_blocked = client.post(
        "/api/auth/login",
        json={"username": "oper1", "password": "OperPassword!1"},
        headers={"X-Forwarded-For": "10.0.0.100"},
    )
    assert r_blocked.status_code == 429
    assert int(r_blocked.headers["Retry-After"]) > 0


def test_protected_routes_rbac_tokens_and_anpr_unmask(client, auth_on, monkeypatch):
    _seed_users()
    # Public routes stay accessible
    assert client.get("/api/health").status_code == 200
    assert client.get("/api/flags").status_code == 200
    assert client.get("/api/auth/status").json() == {"auth_enabled": True}
    assert client.get("/docs").status_code == 404

    # Protected routes reject unauthenticated calls
    assert client.get("/api/incidents").status_code == 401
    assert client.get("/api/overview").status_code == 401

    adm_tok = _login(client, "admin1", "AdminPassword!1").json()["access_token"]
    op_tok = _login(client, "oper1", "OperPassword!1").json()["access_token"]
    vw_tok = _login(client, "view1", "ViewPassword!1").json()["access_token"]

    # Viewer can read but cannot mutate incidents or settings
    assert client.get("/api/incidents", headers={"Authorization": f"Bearer {vw_tok}"}).status_code == 200
    assert client.post("/api/incidents/x/expire", headers={"Authorization": f"Bearer {vw_tok}"}).status_code == 403
    assert client.put("/api/config", json={"sensitivity": 1.0}, headers={"Authorization": f"Bearer {vw_tok}"}).status_code == 403

    # Operator can update incident status/demo, but cannot manage users or config or purge ANPR
    assert client.get("/api/auth/users", headers={"Authorization": f"Bearer {op_tok}"}).status_code == 403
    assert client.put("/api/config", json={"sensitivity": 1.0}, headers={"Authorization": f"Bearer {op_tok}"}).status_code == 403
    assert client.post("/api/anpr/purge", headers={"Authorization": f"Bearer {op_tok}"}).status_code == 403

    # Seed an incident with a plate to verify ANPR unmask RBAC + masking in list
    monkeypatch.setenv("ROADGUARD_FLAG_ANPR_PRIVACY", "true")
    with SessionLocal() as db:
        db.add(
            Incident(
                id="inc_anpr_1",
                confidence=80.0,
                severity="High",
                triggered_rules='["collision_overlap"]',
                explanation="test",
                track_ids="[1, 2]",
                class_names='["car", "car"]',
                status="confirmed",
                plate_number="GJ01AB1234",
                plate_confidence=0.91,
                plate_status="detected",
            )
        )
        db.commit()

    inc_json = client.get("/api/incidents/inc_anpr_1", headers={"Authorization": f"Bearer {op_tok}"}).json()
    assert inc_json["plate_number"] is None
    assert inc_json["plate_masked"] == "GJ01****34"

    assert client.get("/api/anpr/inc_anpr_1/unmask", headers={"Authorization": f"Bearer {op_tok}"}).status_code == 403
    unmasked = client.get("/api/anpr/inc_anpr_1/unmask", headers={"Authorization": f"Bearer {adm_tok}"})
    assert unmasked.status_code == 200
    assert unmasked.json()["plate_number"] == "GJ01AB1234"

    # Tampered & expired tokens are rejected
    assert client.get("/api/incidents", headers={"Authorization": f"Bearer {vw_tok}tampered"}).status_code == 401
    with SessionLocal() as db:
        u = db.query(User).filter(User.username == "view1").first()
        u.token_version += 1
        db.commit()
    assert client.get("/api/incidents", headers={"Authorization": f"Bearer {vw_tok}"}).status_code == 401

    # Logout invalidates token
    assert client.post("/api/auth/logout", headers={"Authorization": f"Bearer {op_tok}"}).status_code == 200
    assert client.get("/api/incidents", headers={"Authorization": f"Bearer {op_tok}"}).status_code == 401


def test_websocket_and_media_ticket_enforcement(client, auth_on, tmp_path, monkeypatch):
    _seed_users()
    vw_tok = _login(client, "view1", "ViewPassword!1").json()["access_token"]
    op_tok = _login(client, "oper1", "OperPassword!1").json()["access_token"]

    # Unauthenticated WebSocket rejected
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/ws/jobs/healthcheck"):
            pass

    # Viewer gets scoped ws ticket -> /ws/jobs/healthcheck connects cleanly, /ws/webcam rejected
    t_vw = client.post("/api/auth/ticket", json={"scope": "ws"}, headers={"Authorization": f"Bearer {vw_tok}"}).json()["ticket"]
    with client.websocket_connect(f"/ws/jobs/healthcheck?ticket={t_vw}") as ws:
        msg = ws.receive_json()
        assert msg["type"] == "error"

    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect(f"/ws/webcam?ticket={t_vw}"):
            pass

    # Operator ws ticket allowed on /ws/webcam
    t_op = client.post("/api/auth/ticket", json={"scope": "ws"}, headers={"Authorization": f"Bearer {op_tok}"}).json()["ticket"]
    with client.websocket_connect(f"/ws/webcam?ticket={t_op}") as ws:
        ws.send_json({"type": "start"})
        assert "location is required" in ws.receive_json()["message"].lower()

    # Media endpoint requires auth or media ticket
    from app.config import SNAPSHOTS_DIR
    snap = SNAPSHOTS_DIR / "auth_media_test.jpg"
    snap.write_bytes(b"\xff\xd8\xff\xe0demo")
    try:
        assert client.get("/media/snapshots/auth_media_test.jpg").status_code == 401
        assert client.get(f"/media/snapshots/auth_media_test.jpg?ticket={t_vw}").status_code == 401  # wrong scope!
        t_media = client.post("/api/auth/ticket", json={"scope": "media"}, headers={"Authorization": f"Bearer {vw_tok}"}).json()["ticket"]
        assert client.get(f"/media/snapshots/auth_media_test.jpg?ticket={t_media}").status_code == 200
    finally:
        snap.unlink(missing_ok=True)


def test_admin_user_lifecycle_audit_log_and_cors(client, auth_on, monkeypatch):
    _seed_users()
    assert parse_cors_origins("", auth_enabled=True) == ["http://localhost:5173", "http://127.0.0.1:5173"]
    assert parse_cors_origins("*,https://app.vercel.app/", auth_enabled=True) == ["https://app.vercel.app"]

    adm_tok = _login(client, "admin1", "AdminPassword!1").json()["access_token"]
    hdr = {"Authorization": f"Bearer {adm_tok}"}

    created = client.post("/api/auth/users", json={"username": "newop", "password": "NewOpPassword!1", "role": "operator"}, headers=hdr)
    assert created.status_code == 201
    uid = created.json()["user"]["id"]

    # Admin resets password -> forces re-login on new password
    assert client.post(f"/api/auth/users/{uid}/reset-password", json={"new_password": "ResetPassword!2"}, headers=hdr).status_code == 200
    assert _login(client, "newop", "NewOpPassword!1").status_code == 401
    assert _login(client, "newop", "ResetPassword!2").status_code == 200

    # Admin cannot disable last active admin
    users = client.get("/api/auth/users", headers=hdr).json()["items"]
    adm_id = next(u["id"] for u in users if u["username"] == "admin1")
    assert client.patch(f"/api/auth/users/{adm_id}", json={"is_active": False}, headers=hdr).status_code == 422

    # Audit log contains recorded events without any passwords
    audit = client.get("/api/auth/audit", headers=hdr)
    assert audit.status_code == 200
    events = {e["event"] for e in audit.json()["items"]}
    assert {"login_success", "user_created", "password_reset"} <= events
    assert "AdminPassword!1" not in audit.text
    assert "ResetPassword!2" not in audit.text


def test_bootstrap_admin_from_env_and_cli_script_help(monkeypatch, db):
    monkeypatch.setenv("ROADGUARD_BOOTSTRAP_ADMIN_USER", "bootadmin")
    monkeypatch.setenv("ROADGUARD_BOOTSTRAP_ADMIN_PASSWORD", "BootAdminPass!1")
    assert service.bootstrap_admin_from_env(db) is True
    # Ignored once an admin already exists
    monkeypatch.setenv("ROADGUARD_BOOTSTRAP_ADMIN_USER", "bootadmin2")
    assert service.bootstrap_admin_from_env(db) is False

    repo_root = Path(__file__).resolve().parents[2]
    res = subprocess.run([sys.executable, str(repo_root / "scripts" / "create_admin.py"), "--help"], capture_output=True, text=True)
    assert res.returncode == 0
