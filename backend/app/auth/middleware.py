"""FastAPI auth enforcement middleware (completely transparent when ROADGUARD_FLAG_AUTH=false)."""

import os

from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request

from app import flags
from app.auth.policy import (
    allow_download_ticket,
    load_active_user_from_payload,
    required_role_for_request,
    role_satisfies,
)
from app.auth.security import AuthConfigError, InvalidTokenError, decode_token, get_auth_secret

_TRUTHY = {"1", "true", "yes", "on"}


def _public_docs_enabled() -> bool:
    return os.getenv("ROADGUARD_PUBLIC_DOCS", "").strip().lower() in _TRUTHY


class AuthEnforcementMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        if not flags.is_enabled("auth"):
            return await call_next(request)

        # Fail closed when auth is enabled without a strong secret
        try:
            get_auth_secret()
        except AuthConfigError as exc:
            return JSONResponse(status_code=503, content={"detail": str(exc)})

        method = request.method.upper()
        path = request.url.path

        # Let CORS preflight requests reach CORSMiddleware
        if method == "OPTIONS":
            return await call_next(request)

        # Gate Swagger / OpenAPI unless explicitly opted in
        if path in ("/docs", "/redoc", "/openapi.json") or path.startswith("/docs/"):
            if _public_docs_enabled():
                return await call_next(request)
            return JSONResponse(status_code=404, content={"detail": "Not found"})

        # Protect static media snapshots & clips
        if path.startswith("/media/"):
            user = _authenticate_request(request, allow_ticket_scope="media")
            if user is None:
                return JSONResponse(
                    status_code=401,
                    content={"detail": "Authentication required."},
                    headers={"WWW-Authenticate": "Bearer"},
                )
            request.state.user = user
            return await call_next(request)

        if not path.startswith("/api/"):
            return await call_next(request)

        needed_role = required_role_for_request(method, path)
        if needed_role is None:
            return await call_next(request)

        ticket_scope = "download" if allow_download_ticket(method, path) else None
        user = _authenticate_request(request, allow_ticket_scope=ticket_scope)
        if user is None:
            return JSONResponse(
                status_code=401,
                content={"detail": "Authentication required."},
                headers={"WWW-Authenticate": "Bearer"},
            )

        if not role_satisfies(user.role, needed_role):
            return JSONResponse(
                status_code=403,
                content={"detail": f"Requires '{needed_role}' role."},
            )

        request.state.user = user
        return await call_next(request)


def _authenticate_request(request: Request, *, allow_ticket_scope: str | None = None):
    auth_hdr = request.headers.get("authorization", "")
    token = None
    is_ticket = False
    if auth_hdr.lower().startswith("bearer "):
        token = auth_hdr[7:].strip()
    elif allow_ticket_scope:
        q = request.query_params.get("ticket", "").strip()
        if q:
            token = q
            is_ticket = True

    if not token:
        return None
    try:
        payload = decode_token(
            token,
            expected_type="ticket" if is_ticket else "access",
            expected_scope=allow_ticket_scope if is_ticket else None,
        )
    except InvalidTokenError:
        return None
    return load_active_user_from_payload(payload)
