"""RBAC route policy table and WebSocket / HTTP authentication helpers."""

import os
import re
from typing import Optional

from fastapi import Request, WebSocket

from app import flags
from app.auth.security import ROLE_RANK, InvalidTokenError, decode_token
from app.db.database import SessionLocal
from app.db.models import User

TRUSTED_PROXY_ENV = "ROADGUARD_TRUSTED_PROXY_IPS"
_DEFAULT_TRUSTED_PROXIES = frozenset({"127.0.0.1", "::1", "testclient"})

PUBLIC_ROUTES = frozenset(
    {
        ("GET", "/api/health"),
        ("GET", "/api/flags"),
        ("GET", "/api/auth/status"),
        ("POST", "/api/auth/login"),
        ("POST", "/api/auth/refresh"),
        ("POST", "/api/auth/logout"),
    }
)

# Routes where GET ?ticket=<download_ticket> is allowed for browser <a>/window.open downloads & <video src>
DOWNLOAD_TICKET_PATTERNS = (
    re.compile(r"^/api/reports/[^/]+/download$"),
    re.compile(r"^/api/incidents/export/(csv|pdf)$"),
    re.compile(r"^/api/system/export-db$"),
    re.compile(r"^/api/uploads/[^/]+/video$"),
)


def allow_download_ticket(method: str, path: str) -> bool:
    return method == "GET" and any(p.match(path) for p in DOWNLOAD_TICKET_PATTERNS)


def required_role_for_request(method: str, path: str) -> Optional[str]:
    """Return None if public, or minimum role ('viewer' | 'operator' | 'admin') for `/api/*`."""
    m = method.upper()
    if (m, path) in PUBLIC_ROUTES:
        return None

    # Auth self-service & ticket endpoints
    if (m, path) in {
        ("GET", "/api/auth/me"),
        ("POST", "/api/auth/change-password"),
        ("POST", "/api/auth/ticket"),
    }:
        return "viewer"

    # Admin-only user & security audit endpoints
    if path.startswith("/api/auth/users") or path == "/api/auth/audit":
        return "admin"

    # Admin-only settings, cameras CRUD, alert tests, system danger ops, ANPR privacy/unmask
    if path.startswith("/api/anpr"):
        return "admin"
    if path.startswith("/api/system"):
        return "viewer" if (m == "GET" and path == "/api/system/health") else "admin"
    if path.startswith("/api/ops"):
        return "viewer" if m == "GET" else "admin"
    if path.startswith(("/api/config", "/api/settings")):
        return "viewer" if m == "GET" else "admin"
    if path.startswith(("/api/telegram", "/api/discord")):
        return "viewer" if m == "GET" else "admin"
    if path.startswith("/api/cameras"):
        return "viewer" if m == "GET" else "admin"

    # Operator actions + incident/report/upload mutations
    if path.startswith("/api/incidents"):
        if m == "DELETE":
            return "admin"
        if m in ("PATCH", "POST") or path.startswith("/api/incidents/export"):
            return "operator"
        return "viewer"
    if path.startswith("/api/uploads"):
        return "viewer" if m == "GET" else "operator"
    if path == "/api/upload":
        return "operator"
    if path.startswith("/api/demo"):
        return "operator"
    if path.startswith("/api/reports"):
        if path == "/api/reports/generate":
            return "operator"
        return "viewer"
    if path.startswith(("/api/analytics", "/api/overview")):
        return "viewer" if m in ("GET", "POST") else "admin"

    # Default-deny: any unmapped endpoint requires admin
    return "admin"


def role_satisfies(actual_role: str, required_role: str) -> bool:
    return ROLE_RANK.get(actual_role, 0) >= ROLE_RANK.get(required_role, 99)


def client_ip_from_request(request: Request) -> str:
    peer = request.client.host if request.client else "unknown"
    raw_trusted = os.getenv(TRUSTED_PROXY_ENV)
    if raw_trusted is None:
        trusted = _DEFAULT_TRUSTED_PROXIES
    else:
        trusted = {p.strip() for p in raw_trusted.split(",") if p.strip()}
    if "*" in trusted or peer in trusted:
        forwarded = request.headers.get("x-forwarded-for", "").split(",")[0].strip()
        if forwarded:
            return forwarded
    return peer


def load_active_user_from_payload(payload: dict) -> Optional[User]:
    with SessionLocal() as db:
        user = db.get(User, payload.get("sub"))
        if user is None or not user.is_active:
            return None
        if int(user.token_version or 1) != int(payload.get("tv", -1)):
            return None
        db.expunge(user)
        return user


async def verify_websocket_access(
    websocket: WebSocket,
    *,
    min_role: str = "viewer",
) -> tuple[bool, Optional[str], Optional[User]]:
    """Verify WebSocket connection before accept() when ROADGUARD_FLAG_AUTH is enabled.

    Returns (allowed, accepted_subprotocol, user).
    """
    if not flags.is_enabled("auth"):
        return True, None, None

    accepted_subprotocol: Optional[str] = None
    token: Optional[str] = None
    is_ticket = False

    proto_header = websocket.headers.get("sec-websocket-protocol", "")
    for part in [p.strip() for p in proto_header.split(",") if p.strip()]:
        if part.startswith("ticket."):
            token = part[len("ticket.") :]
            accepted_subprotocol = part
            is_ticket = True
            break
        if part.startswith("bearer."):
            token = part[len("bearer.") :]
            accepted_subprotocol = part
            break

    if not token:
        q_ticket = websocket.query_params.get("ticket", "").strip()
        if q_ticket:
            token = q_ticket
            is_ticket = True

    if not token:
        return False, None, None

    try:
        payload = decode_token(
            token,
            expected_type="ticket" if is_ticket else "access",
            expected_scope="ws" if is_ticket else None,
        )
    except InvalidTokenError:
        return False, None, None

    user = load_active_user_from_payload(payload)
    if user is None or not role_satisfies(user.role, min_role):
        return False, None, None
    return True, accepted_subprotocol, user
