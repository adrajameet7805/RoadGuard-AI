"""Cryptographic primitives: Argon2id password hashing and HS256 JWT / scoped tickets."""

import datetime as dt
import os
import secrets
import uuid
from typing import Any, Dict, Optional

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError, VerificationError, InvalidHashError

from app import flags

SECRET_ENV = "ROADGUARD_AUTH_SECRET"
MIN_SECRET_LENGTH = 32
ALGORITHM = "HS256"

ROLE_RANK = {"viewer": 1, "operator": 2, "admin": 3}
VALID_ROLES = frozenset(ROLE_RANK.keys())

_hasher = PasswordHasher()
_dummy_hash: Optional[str] = None


class AuthConfigError(RuntimeError):
    """Raised when auth flag is ON but ROADGUARD_AUTH_SECRET is missing or weak."""


class InvalidTokenError(ValueError):
    """Raised when a JWT or ticket is invalid, expired, or has the wrong scope."""


def _int_env(name: str, default: int, minimum: int = 1) -> int:
    raw = os.getenv(name, "").strip()
    if not raw:
        return default
    try:
        val = int(raw)
        return max(minimum, val)
    except ValueError:
        return default


def access_ttl_minutes() -> int:
    return _int_env("ROADGUARD_ACCESS_TOKEN_MINUTES", 30, minimum=1)


def refresh_ttl_minutes(remember_me: bool = False) -> int:
    if remember_me:
        days = _int_env("ROADGUARD_REMEMBER_ME_DAYS", 7, minimum=1)
        return days * 24 * 60
    return _int_env("ROADGUARD_REFRESH_TOKEN_MINUTES", 480, minimum=5)


def get_auth_secret() -> str:
    """Return ROADGUARD_AUTH_SECRET or fail loudly if missing or shorter than 32 chars."""
    raw = os.getenv(SECRET_ENV, "").strip()
    if len(raw) < MIN_SECRET_LENGTH:
        raise AuthConfigError(
            f"{SECRET_ENV} must be set to at least {MIN_SECRET_LENGTH} characters "
            f"when ROADGUARD_FLAG_AUTH is enabled."
        )
    return raw


def validate_auth_startup_config() -> None:
    """Refuse startup if auth flag is enabled without a strong ROADGUARD_AUTH_SECRET."""
    if flags.is_enabled("auth"):
        get_auth_secret()


def hash_password(plain: str) -> str:
    return _hasher.hash(plain)


def validate_password_strength(password: str) -> Optional[str]:
    if not isinstance(password, str) or len(password) < 8:
        return "Password must be at least 8 characters long."
    if len(password) > 256:
        return "Password must be 256 characters or fewer."
    if password.strip() == "":
        return "Password cannot be blank whitespace."
    return None


def _get_dummy_hash() -> str:
    global _dummy_hash
    if _dummy_hash is None:
        _dummy_hash = _hasher.hash(secrets.token_urlsafe(24))
    return _dummy_hash


def verify_password(stored_hash: Optional[str], plain: str) -> bool:
    """Constant-time Argon2id verification; runs dummy verify when stored_hash is None."""
    target = stored_hash or _get_dummy_hash()
    try:
        ok = bool(_hasher.verify(target, plain))
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False
    return ok and (stored_hash is not None)


def _now_utc() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc)


def create_access_token(user: Any) -> tuple[str, int]:
    secret = get_auth_secret()
    ttl_min = access_ttl_minutes()
    now = _now_utc()
    exp = now + dt.timedelta(minutes=ttl_min)
    payload = {
        "sub": user.id,
        "username": user.username,
        "role": user.role,
        "tv": int(user.token_version or 1),
        "typ": "access",
        "iat": int(now.timestamp()),
        "exp": int(exp.timestamp()),
        "jti": uuid.uuid4().hex,
    }
    token = jwt.encode(payload, secret, algorithm=ALGORITHM)
    return token, ttl_min * 60


def create_refresh_token(user: Any, remember_me: bool = False) -> str:
    secret = get_auth_secret()
    ttl_min = refresh_ttl_minutes(remember_me=remember_me)
    now = _now_utc()
    exp = now + dt.timedelta(minutes=ttl_min)
    payload = {
        "sub": user.id,
        "username": user.username,
        "role": user.role,
        "tv": int(user.token_version or 1),
        "typ": "refresh",
        "rm": bool(remember_me),
        "iat": int(now.timestamp()),
        "exp": int(exp.timestamp()),
        "jti": uuid.uuid4().hex,
    }
    return jwt.encode(payload, secret, algorithm=ALGORITHM)


def create_scoped_ticket(user: Any, scope: str, ttl_seconds: int = 120) -> tuple[str, int]:
    if scope not in ("ws", "media", "download"):
        raise ValueError("Unsupported ticket scope")
    secret = get_auth_secret()
    now = _now_utc()
    exp = now + dt.timedelta(seconds=ttl_seconds)
    payload = {
        "sub": user.id,
        "username": user.username,
        "role": user.role,
        "tv": int(user.token_version or 1),
        "typ": "ticket",
        "scope": scope,
        "iat": int(now.timestamp()),
        "exp": int(exp.timestamp()),
        "jti": uuid.uuid4().hex,
    }
    return jwt.encode(payload, secret, algorithm=ALGORITHM), ttl_seconds


def decode_token(
    token: str,
    *,
    expected_type: str = "access",
    expected_scope: Optional[str] = None,
) -> Dict[str, Any]:
    secret = get_auth_secret()
    try:
        payload = jwt.decode(
            token,
            secret,
            algorithms=[ALGORITHM],
            options={"require": ["sub", "exp", "iat", "typ", "tv"]},
        )
    except jwt.PyJWTError as exc:
        raise InvalidTokenError(f"Invalid or expired token ({type(exc).__name__})") from exc

    if payload.get("typ") != expected_type:
        raise InvalidTokenError("Wrong token type")
    if expected_scope is not None and payload.get("scope") != expected_scope:
        raise InvalidTokenError("Wrong ticket scope")
    return payload
