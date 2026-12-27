"""
verify_core_untouched.py — proves every protected core file matches tag `pre-telegram-bot`.

Computes SHA-256 digests directly from git objects at the `pre-telegram-bot`
baseline tag and compares them against the current working tree. Exits non-zero
if any protected file was modified, deleted, or if a protected directory gained
unauthorized files.

Usage:
    python scripts/verify_core_untouched.py
    python scripts/verify_core_untouched.py --tag pre-telegram-bot
"""

from __future__ import annotations

import argparse
import hashlib
import subprocess
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]

PROTECTED_EXACT = (
    "backend/app/utils/telegram.py",
    "backend/app/utils/discord.py",
    "backend/app/db/models.py",
    "backend/evaluate.py",
    "backend/scripts/benchmark.py",
    "backend/Dockerfile",
    "backend/requirements.txt",
    "backend/requirements-dev.txt",
    "backend/requirements-optional.txt",
    "frontend/vercel.json",
    "frontend/package.json",
    "frontend/package-lock.json",
)

PROTECTED_PREFIXES = (
    "backend/app/detection/",
    "backend/app/routers/",
    "backend/app/db/migrations/",
    "backend/tests/",
    "training/",
    "frontend/src/pages/",
    "frontend/src/components/",
)

# Additive files/directories explicitly permitted inside protected subtrees
ALLOWED_NEW_IN_PROTECTED = (
    "backend/app/routers/telegram_bot_router.py",
    "backend/app/db/migrations/0009_",
    "backend/app/db/migrations/down/0009_",
    "backend/tests/telegram_bot/",
    "frontend/src/pages/TelegramBot.tsx",
)


def _is_protected(rel_path: str) -> bool:
    if rel_path in PROTECTED_EXACT:
        return True
    return any(rel_path.startswith(pref) for pref in PROTECTED_PREFIXES)


def _is_allowed_addition(rel_path: str) -> bool:
    return any(rel_path.startswith(p) or rel_path == p for p in ALLOWED_NEW_IN_PROTECTED)


def _sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _git_ls_tree(tag: str) -> list[str]:
    out = subprocess.check_output(
        ["git", "-C", str(REPO_ROOT), "ls-tree", "-r", "--name-only", tag],
        text=True,
        encoding="utf-8",
    )
    return [line.strip() for line in out.splitlines() if line.strip()]


def _git_blob(tag: str, rel_path: str) -> bytes:
    return subprocess.check_output(
        ["git", "-C", str(REPO_ROOT), "show", f"{tag}:{rel_path}"],
    )


def _is_gitignored(rel_path: str) -> bool:
    res = subprocess.run(
        ["git", "-C", str(REPO_ROOT), "check-ignore", "-q", rel_path],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    return res.returncode == 0


def verify(tag: str = "pre-telegram-bot") -> tuple[int, list[str]]:
    baseline_files = _git_ls_tree(tag)
    protected = [p for p in baseline_files if _is_protected(p)]
    violations: list[str] = []

    for rel in protected:
        disk_path = REPO_ROOT / rel
        if not disk_path.is_file():
            violations.append(f"DELETED: {rel}")
            continue
        base_hash = _sha256_bytes(_git_blob(tag, rel))
        cur_hash = _sha256_bytes(disk_path.read_bytes())
        if cur_hash != base_hash:
            # Handle CRLF checkout differences if core.autocrlf converted LF->CRLF on Windows
            norm_base = _sha256_bytes(_git_blob(tag, rel).replace(b"\r\n", b"\n"))
            norm_cur = _sha256_bytes(disk_path.read_bytes().replace(b"\r\n", b"\n"))
            if norm_base != norm_cur:
                violations.append(f"MODIFIED: {rel} (baseline={base_hash[:12]} current={cur_hash[:12]})")

    baseline_set = set(baseline_files)
    for pref in PROTECTED_PREFIXES:
        root_dir = REPO_ROOT / pref.rstrip("/")
        if not root_dir.exists():
            continue
        for f in root_dir.rglob("*"):
            if not f.is_file():
                continue
            rel = f.relative_to(REPO_ROOT).as_posix()
            if "__pycache__/" in f"/{rel}/" or rel.endswith((".pyc", ".pyo")):
                continue
            if rel in baseline_set or _is_allowed_addition(rel) or _is_gitignored(rel):
                continue
            violations.append(f"UNAUTHORIZED_NEW_FILE: {rel}")

    return len(protected), violations


def main() -> int:
    parser = argparse.ArgumentParser(description="Verify protected RoadGuard AI core files are untouched.")
    parser.add_argument("--tag", default="pre-telegram-bot", help="Git tag baseline to compare against.")
    args = parser.parse_args()

    try:
        checked, violations = verify(args.tag)
    except subprocess.CalledProcessError as exc:
        print(f"ERROR: Could not read baseline git tag '{args.tag}': {exc}", file=sys.stderr)
        return 2

    if violations:
        print(f"FAIL: {len(violations)} protected core violation(s) against '{args.tag}':", file=sys.stderr)
        for v in violations:
            print(f"  - {v}", file=sys.stderr)
        return 1

    print(f"OK: all {checked} protected core files match '{args.tag}' (0 violations).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
