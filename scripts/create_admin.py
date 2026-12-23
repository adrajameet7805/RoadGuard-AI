"""
create_admin.py — CLI tool to create the first (or an additional) admin user safely.

Usage:
    python scripts/create_admin.py
    python scripts/create_admin.py --username admin
"""

from __future__ import annotations

import argparse
import getpass
import sys
from pathlib import Path

from dotenv import load_dotenv

REPO_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = REPO_ROOT / "backend"
ENV_FILE = BACKEND_DIR / ".env"

if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

if ENV_FILE.exists():
    load_dotenv(ENV_FILE, override=False)

from app.auth.security import validate_password_strength  # noqa: E402
from app.auth.service import AuthServiceError, create_user, validate_username  # noqa: E402
from app.db.database import SessionLocal, init_db  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description="Create a RoadGuard AI admin account.")
    parser.add_argument("--username", default=None, help="Admin username (3-64 chars).")
    args = parser.parse_args()

    init_db()

    username = (args.username or input("Admin username: ")).strip()
    u_err = validate_username(username)
    if u_err:
        print(f"Error: {u_err}", file=sys.stderr)
        return 1

    pw1 = getpass.getpass("Password (hidden): ")
    p_err = validate_password_strength(pw1)
    if p_err:
        print(f"Error: {p_err}", file=sys.stderr)
        return 1

    pw2 = getpass.getpass("Confirm password (hidden): ")
    if pw1 != pw2:
        print("Error: Passwords do not match.", file=sys.stderr)
        return 1

    with SessionLocal() as db:
        try:
            user = create_user(
                db,
                username=username,
                password=pw1,
                role="admin",
                actor_username="cli:create_admin",
                ip_address="local",
            )
        except AuthServiceError as exc:
            print(f"Error: {exc}", file=sys.stderr)
            return 1

    print(f"Created admin account '{user.username}' (id={user.id}, role={user.role}).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
