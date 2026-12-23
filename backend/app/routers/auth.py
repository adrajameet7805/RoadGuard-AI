"""auth.py — login, refresh, logout, self-service password, ticket minting, and admin user management."""

from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app import flags
from app.auth import service
from app.auth.policy import client_ip_from_request
from app.auth.security import (
    InvalidTokenError,
    create_access_token,
    create_refresh_token,
    create_scoped_ticket,
    decode_token,
)
from app.db.database import get_db
from app.db.models import AuthAuditLog, User

router = APIRouter(prefix="/api/auth", tags=["auth"])


def _require_flag():
    if not flags.is_enabled("auth"):
        raise HTTPException(404, "Authentication is disabled (ROADGUARD_FLAG_AUTH=false).")


def _user_out(u: User) -> dict:
    return {
        "id": u.id,
        "username": u.username,
        "role": u.role,
        "is_active": bool(u.is_active),
        "created_at": u.created_at.isoformat() + "Z" if u.created_at else None,
        "last_login_at": u.last_login_at.isoformat() + "Z" if u.last_login_at else None,
    }


def _current_user(request: Request, db: Session) -> User:
    u = getattr(request.state, "user", None)
    if u is None:
        raise HTTPException(401, "Authentication required.")
    db_user = db.get(User, u.id)
    if db_user is None or not db_user.is_active:
        raise HTTPException(401, "Authentication required.")
    return db_user


class LoginIn(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=256)
    remember_me: bool = False


class RefreshIn(BaseModel):
    refresh_token: str = Field(min_length=1)


class TicketIn(BaseModel):
    scope: Literal["ws", "media", "download"]


class ChangePasswordIn(BaseModel):
    current_password: str = Field(min_length=1, max_length=256)
    new_password: str = Field(min_length=8, max_length=256)


class CreateUserIn(BaseModel):
    username: str = Field(min_length=3, max_length=64)
    password: str = Field(min_length=8, max_length=256)
    role: Literal["admin", "operator", "viewer"] = "viewer"


class UpdateUserIn(BaseModel):
    role: Optional[Literal["admin", "operator", "viewer"]] = None
    is_active: Optional[bool] = None


class ResetPasswordIn(BaseModel):
    new_password: str = Field(min_length=8, max_length=256)


@router.get("/status")
def auth_status():
    return {"auth_enabled": flags.is_enabled("auth")}


@router.post("/login")
def login(payload: LoginIn, request: Request, db: Session = Depends(get_db)):
    _require_flag()
    ip = client_ip_from_request(request)
    try:
        user, access_token, expires_in, refresh_token = service.authenticate_user(
            db,
            username=payload.username,
            password=payload.password,
            ip_address=ip,
            remember_me=payload.remember_me,
        )
    except service.RateLimitError as exc:
        raise HTTPException(
            status_code=429,
            detail=str(exc),
            headers={"Retry-After": str(exc.retry_after)},
        ) from exc
    except service.InvalidCredentialsError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc

    return {
        "access_token": access_token,
        "refresh_token": refresh_token,
        "token_type": "bearer",
        "expires_in": expires_in,
        "user": _user_out(user),
    }


@router.post("/refresh")
def refresh(payload: RefreshIn, db: Session = Depends(get_db)):
    _require_flag()
    try:
        claims = decode_token(payload.refresh_token, expected_type="refresh")
    except InvalidTokenError as exc:
        raise HTTPException(status_code=401, detail="Invalid or expired refresh token.") from exc

    user = db.get(User, claims.get("sub"))
    if user is None or not user.is_active or int(user.token_version or 1) != int(claims.get("tv", -1)):
        raise HTTPException(status_code=401, detail="Session is no longer valid.")

    access_token, expires_in = create_access_token(user)
    new_refresh = create_refresh_token(user, remember_me=bool(claims.get("rm")))
    return {
        "access_token": access_token,
        "refresh_token": new_refresh,
        "token_type": "bearer",
        "expires_in": expires_in,
        "user": _user_out(user),
    }


@router.post("/logout")
def logout(request: Request, db: Session = Depends(get_db)):
    _require_flag()
    auth_hdr = request.headers.get("authorization", "")
    if auth_hdr.lower().startswith("bearer "):
        tok = auth_hdr[7:].strip()
        try:
            claims = decode_token(tok, expected_type="access")
            user = db.get(User, claims.get("sub"))
            if user and int(user.token_version or 1) == int(claims.get("tv", -1)):
                user.token_version += 1
                db.commit()
                service.record_audit(
                    db,
                    "logout",
                    actor_username=user.username,
                    target_username=user.username,
                    ip_address=client_ip_from_request(request),
                )
        except InvalidTokenError:
            pass
    return {"ok": True}


@router.get("/me")
def me(request: Request, db: Session = Depends(get_db)):
    _require_flag()
    return {"user": _user_out(_current_user(request, db))}


@router.post("/ticket")
def issue_ticket(payload: TicketIn, request: Request, db: Session = Depends(get_db)):
    _require_flag()
    user = _current_user(request, db)
    ticket, ttl = create_scoped_ticket(user, payload.scope)
    return {"ticket": ticket, "scope": payload.scope, "expires_in": ttl}


@router.post("/change-password")
def change_password(payload: ChangePasswordIn, request: Request, db: Session = Depends(get_db)):
    _require_flag()
    user = _current_user(request, db)
    try:
        updated = service.change_own_password(
            db,
            user,
            payload.current_password,
            payload.new_password,
            ip_address=client_ip_from_request(request),
        )
    except service.AuthServiceError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    access_token, expires_in = create_access_token(updated)
    return {"ok": True, "access_token": access_token, "expires_in": expires_in}


@router.get("/users")
def list_users(request: Request, db: Session = Depends(get_db)):
    _require_flag()
    actor = _current_user(request, db)
    if actor.role != "admin":
        raise HTTPException(403, "Requires 'admin' role.")
    rows = db.query(User).order_by(User.created_at.asc(), User.username.asc()).all()
    return {"items": [_user_out(u) for u in rows]}


@router.post("/users", status_code=201)
def admin_create_user(payload: CreateUserIn, request: Request, db: Session = Depends(get_db)):
    _require_flag()
    actor = _current_user(request, db)
    if actor.role != "admin":
        raise HTTPException(403, "Requires 'admin' role.")
    try:
        created = service.create_user(
            db,
            username=payload.username,
            password=payload.password,
            role=payload.role,
            actor_username=actor.username,
            ip_address=client_ip_from_request(request),
        )
    except service.AuthServiceError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return {"user": _user_out(created)}


@router.patch("/users/{user_id}")
def admin_update_user(user_id: str, payload: UpdateUserIn, request: Request, db: Session = Depends(get_db)):
    _require_flag()
    actor = _current_user(request, db)
    if actor.role != "admin":
        raise HTTPException(403, "Requires 'admin' role.")
    try:
        updated = service.update_user(
            db,
            user_id,
            role=payload.role,
            is_active=payload.is_active,
            actor_username=actor.username,
            ip_address=client_ip_from_request(request),
        )
    except service.AuthServiceError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    if updated is None:
        raise HTTPException(404, "User not found")
    return {"user": _user_out(updated)}


@router.post("/users/{user_id}/reset-password")
def admin_reset_password(
    user_id: str, payload: ResetPasswordIn, request: Request, db: Session = Depends(get_db)
):
    _require_flag()
    actor = _current_user(request, db)
    if actor.role != "admin":
        raise HTTPException(403, "Requires 'admin' role.")
    try:
        updated = service.reset_user_password(
            db,
            user_id,
            payload.new_password,
            actor_username=actor.username,
            ip_address=client_ip_from_request(request),
        )
    except service.AuthServiceError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    if updated is None:
        raise HTTPException(404, "User not found")
    return {"ok": True, "user": _user_out(updated)}


@router.get("/audit")
def list_audit_logs(request: Request, limit: int = 50, db: Session = Depends(get_db)):
    _require_flag()
    actor = _current_user(request, db)
    if actor.role != "admin":
        raise HTTPException(403, "Requires 'admin' role.")
    cap = min(max(1, limit), 200)
    rows = db.query(AuthAuditLog).order_by(AuthAuditLog.created_at.desc(), AuthAuditLog.id.desc()).limit(cap).all()
    return {
        "items": [
            {
                "id": r.id,
                "event": r.event,
                "actor_username": r.actor_username,
                "target_username": r.target_username,
                "ip_address": r.ip_address,
                "detail": r.detail,
                "created_at": r.created_at.isoformat() + "Z" if r.created_at else None,
            }
            for r in rows
        ]
    }
