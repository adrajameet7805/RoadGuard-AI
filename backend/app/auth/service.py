"""User management, brute-force lockout, audit logging, and bootstrap service."""

import datetime as dt
import logging
import os
import re
import time
import uuid
from typing import List, Optional, Tuple

from sqlalchemy.orm import Session

from app.auth.security import (
    VALID_ROLES,
    create_access_token,
    create_refresh_token,
    hash_password,
    validate_password_strength,
    verify_password,
)
from app.db.models import AuthAuditLog, LoginAttempt, User

logger = logging.getLogger("roadguard.auth")

_USERNAME_RE = re.compile(r"^[a-z0-9._@-]{3,64}$")


class AuthServiceError(ValueError):
    """Base domain error for user management."""


class InvalidCredentialsError(AuthServiceError):
    """Raised on bad username/password or disabled account (always generic text)."""


class RateLimitError(AuthServiceError):
    """Raised when IP or username is temporarily locked out after repeated failures."""

    def __init__(self, retry_after: int):
        self.retry_after = max(1, int(retry_after))
        super().__init__("Too many failed login attempts. Try again later.")


def _int_env(name: str, default: int, minimum: int = 1) -> int:
    raw = os.getenv(name, "").strip()
    if not raw:
        return default
    try:
        return max(minimum, int(raw))
    except ValueError:
        return default


def max_login_attempts() -> int:
    return _int_env("ROADGUARD_LOGIN_MAX_ATTEMPTS", 5, minimum=1)


def lockout_seconds() -> int:
    return _int_env("ROADGUARD_LOGIN_LOCKOUT_SECONDS", 900, minimum=10)


def normalize_username(username: str) -> str:
    return (username or "").strip().lower()


def validate_username(username: str) -> Optional[str]:
    u = normalize_username(username)
    if not _USERNAME_RE.match(u):
        return "Username must be 3–64 characters (letters, digits, ., _, @, -)."
    return None


def record_audit(
    db: Session,
    event: str,
    *,
    actor_username: Optional[str] = None,
    target_username: Optional[str] = None,
    ip_address: Optional[str] = None,
    detail: Optional[str] = None,
) -> None:
    db.add(
        AuthAuditLog(
            event=event,
            actor_username=actor_username,
            target_username=target_username,
            ip_address=ip_address,
            detail=detail,
            created_at=dt.datetime.utcnow(),
        )
    )
    db.commit()


def _bucket_keys(ip_address: str, username: str) -> List[Tuple[str, str]]:
    ip = (ip_address or "unknown").strip()[:64] or "unknown"
    uname = normalize_username(username) or "__empty__"
    return [(ip, "__ip__"), ("__user__", uname)]


def _active_lock_remaining(db: Session, ip_address: str, username: str, now: dt.datetime) -> int:
    remaining = 0
    for ip_key, user_key in _bucket_keys(ip_address, username):
        row = (
            db.query(LoginAttempt)
            .filter(LoginAttempt.ip_address == ip_key, LoginAttempt.username == user_key)
            .first()
        )
        if row and row.locked_until and row.locked_until > now:
            secs = int((row.locked_until - now).total_seconds()) + 1
            remaining = max(remaining, secs)
    return remaining


def _increment_failure(db: Session, ip_address: str, username: str, now: dt.datetime) -> int:
    limit = max_login_attempts()
    lock_secs = lockout_seconds()
    window = dt.timedelta(seconds=lock_secs)
    locked_for = 0

    for ip_key, user_key in _bucket_keys(ip_address, username):
        row = (
            db.query(LoginAttempt)
            .filter(LoginAttempt.ip_address == ip_key, LoginAttempt.username == user_key)
            .first()
        )
        if row is None:
            row = LoginAttempt(
                ip_address=ip_key,
                username=user_key,
                failed_count=1,
                first_failed_at=now,
                locked_until=None,
                updated_at=now,
            )
            db.add(row)
        else:
            if row.first_failed_at is None or (now - row.first_failed_at) > window:
                row.failed_count = 1
                row.first_failed_at = now
                row.locked_until = None
            else:
                row.failed_count += 1
            row.updated_at = now

        if row.failed_count >= limit:
            row.locked_until = now + dt.timedelta(seconds=lock_secs)
            locked_for = max(locked_for, lock_secs)

    db.commit()
    return locked_for


def _clear_failures(db: Session, ip_address: str, username: str) -> None:
    for ip_key, user_key in _bucket_keys(ip_address, username):
        row = (
            db.query(LoginAttempt)
            .filter(LoginAttempt.ip_address == ip_key, LoginAttempt.username == user_key)
            .first()
        )
        if row:
            row.failed_count = 0
            row.first_failed_at = None
            row.locked_until = None
            row.updated_at = dt.datetime.utcnow()
    db.commit()


def authenticate_user(
    db: Session,
    *,
    username: str,
    password: str,
    ip_address: str,
    remember_me: bool = False,
) -> Tuple[User, str, int, str]:
    now = dt.datetime.utcnow()
    uname = normalize_username(username)

    locked = _active_lock_remaining(db, ip_address, uname, now)
    if locked > 0:
        record_audit(
            db,
            "login_locked",
            target_username=uname or None,
            ip_address=ip_address,
            detail=f"Locked out ({locked}s remaining)",
        )
        raise RateLimitError(locked)

    user = db.query(User).filter(User.username == uname).first() if uname else None
    stored_hash = user.password_hash if user else None
    ok = verify_password(stored_hash, password or "")

    # Small constant equalizer to smooth micro-timing variance on invalid logins.
    if not ok or user is None or not user.is_active:
        time.sleep(0.02)
        new_lock = _increment_failure(db, ip_address, uname, now)
        record_audit(
            db,
            "login_locked" if new_lock else "login_failure",
            target_username=uname or None,
            ip_address=ip_address,
            detail="Account locked after repeated failures" if new_lock else "Invalid credentials",
        )
        if new_lock > 0:
            raise RateLimitError(new_lock)
        raise InvalidCredentialsError("Invalid username or password")

    _clear_failures(db, ip_address, uname)
    user.last_login_at = now
    db.commit()
    db.refresh(user)

    access_token, expires_in = create_access_token(user)
    refresh_token = create_refresh_token(user, remember_me=remember_me)
    record_audit(
        db,
        "login_success",
        actor_username=user.username,
        target_username=user.username,
        ip_address=ip_address,
        detail=f"role={user.role}; remember_me={bool(remember_me)}",
    )
    return user, access_token, expires_in, refresh_token


def create_user(
    db: Session,
    *,
    username: str,
    password: str,
    role: str,
    actor_username: Optional[str] = None,
    ip_address: Optional[str] = None,
) -> User:
    uname = normalize_username(username)
    u_err = validate_username(uname)
    if u_err:
        raise AuthServiceError(u_err)
    p_err = validate_password_strength(password)
    if p_err:
        raise AuthServiceError(p_err)
    if role not in VALID_ROLES:
        raise AuthServiceError(f"Role must be one of {sorted(VALID_ROLES)}.")
    if db.query(User).filter(User.username == uname).first():
        raise AuthServiceError("Username already exists.")

    now = dt.datetime.utcnow()
    user = User(
        id=uuid.uuid4().hex[:12],
        username=uname,
        password_hash=hash_password(password),
        role=role,
        is_active=True,
        token_version=1,
        created_at=now,
        updated_at=now,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    record_audit(
        db,
        "user_created",
        actor_username=actor_username,
        target_username=user.username,
        ip_address=ip_address,
        detail=f"role={role}",
    )
    return user


def _active_admin_count(db: Session) -> int:
    return db.query(User).filter(User.role == "admin", User.is_active.is_(True)).count()


def update_user(
    db: Session,
    user_id: str,
    *,
    role: Optional[str] = None,
    is_active: Optional[bool] = None,
    actor_username: Optional[str] = None,
    ip_address: Optional[str] = None,
) -> Optional[User]:
    user = db.get(User, user_id)
    if not user:
        return None
    if role is not None and role not in VALID_ROLES:
        raise AuthServiceError(f"Role must be one of {sorted(VALID_ROLES)}.")

    removing_admin_access = (
        user.role == "admin"
        and user.is_active
        and ((role is not None and role != "admin") or (is_active is False))
    )
    if removing_admin_access and _active_admin_count(db) <= 1:
        raise AuthServiceError("Cannot disable or demote the last active admin.")

    changes = []
    if role is not None and role != user.role:
        changes.append(f"role:{user.role}->{role}")
        user.role = role
        user.token_version += 1
    if is_active is not None and bool(is_active) != bool(user.is_active):
        changes.append(f"is_active:{bool(user.is_active)}->{bool(is_active)}")
        user.is_active = bool(is_active)
        user.token_version += 1

    if changes:
        user.updated_at = dt.datetime.utcnow()
        db.commit()
        db.refresh(user)
        record_audit(
            db,
            "user_updated",
            actor_username=actor_username,
            target_username=user.username,
            ip_address=ip_address,
            detail=", ".join(changes),
        )
    return user


def reset_user_password(
    db: Session,
    user_id: str,
    new_password: str,
    *,
    actor_username: Optional[str] = None,
    ip_address: Optional[str] = None,
) -> Optional[User]:
    user = db.get(User, user_id)
    if not user:
        return None
    p_err = validate_password_strength(new_password)
    if p_err:
        raise AuthServiceError(p_err)
    user.password_hash = hash_password(new_password)
    user.token_version += 1
    user.updated_at = dt.datetime.utcnow()
    db.commit()
    db.refresh(user)
    record_audit(
        db,
        "password_reset",
        actor_username=actor_username,
        target_username=user.username,
        ip_address=ip_address,
        detail="Admin password reset",
    )
    return user


def change_own_password(
    db: Session,
    user: User,
    current_password: str,
    new_password: str,
    *,
    ip_address: Optional[str] = None,
) -> User:
    if not verify_password(user.password_hash, current_password or ""):
        raise InvalidCredentialsError("Current password is incorrect.")
    p_err = validate_password_strength(new_password)
    if p_err:
        raise AuthServiceError(p_err)
    user.password_hash = hash_password(new_password)
    user.token_version += 1
    user.updated_at = dt.datetime.utcnow()
    db.commit()
    db.refresh(user)
    record_audit(
        db,
        "password_changed",
        actor_username=user.username,
        target_username=user.username,
        ip_address=ip_address,
        detail="Self-service password change",
    )
    return user


def bootstrap_admin_from_env(db: Session) -> bool:
    """Create initial admin from env ONLY if zero active admins exist. Never logs credentials."""
    b_user = os.getenv("ROADGUARD_BOOTSTRAP_ADMIN_USER", "").strip()
    b_pass = os.getenv("ROADGUARD_BOOTSTRAP_ADMIN_PASSWORD", "")
    if not b_user or not b_pass:
        return False
    if _active_admin_count(db) > 0:
        return False
    create_user(
        db,
        username=b_user,
        password=b_pass,
        role="admin",
        actor_username="bootstrap_env",
        ip_address="local",
    )
    logger.info("Bootstrap admin account created from environment.")
    return True
