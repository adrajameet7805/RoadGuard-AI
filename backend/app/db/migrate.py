"""
migrate.py — a tiny, explainable SQLite migration runner.

Why not Alembic? For a laptop SQLite project, numbered .sql files plus
~100 lines of Python are easier to read, explain in a viva, and audit.

Guarantees (each one is covered by tests/test_migrations.py):
  1. NO DATA LOSS. Any statement containing DROP, DELETE or TRUNCATE is
     rejected before it runs.
  2. ADDITIVE + REPEATABLE. `ALTER TABLE .. ADD COLUMN` is skipped if the
     column already exists, and every CREATE uses IF NOT EXISTS, so running
     twice (or on a database that is partly migrated) is safe.
  3. ALL-OR-NOTHING per migration file. Each file runs in one transaction;
     if any statement fails the file is rolled back.
  4. BACKUP FIRST. Before applying anything to a database that already
     holds tables, a copy is saved next to it as roadguard.db.bak-<time>.
  5. Applied versions are recorded in the `schema_migrations` table.

Usage:
    python -m app.db.migrate          # apply pending migrations, print status
"""

import datetime as dt
import re
import sqlite3
from dataclasses import dataclass
from pathlib import Path
from typing import List

MIGRATIONS_DIR = Path(__file__).resolve().parent / "migrations"
DOWN_DIR = MIGRATIONS_DIR / "down"

_FORBIDDEN = re.compile(r"\b(DROP|DELETE|TRUNCATE)\b", re.IGNORECASE)
_ADD_COLUMN = re.compile(
    r"^ALTER\s+TABLE\s+(\w+)\s+ADD\s+COLUMN\s+(\w+)", re.IGNORECASE
)


class MigrationError(RuntimeError):
    """Raised when a migration is unsafe or fails to apply."""


@dataclass
class Migration:
    version: str      # "0002"
    name: str         # "0002_enterprise_schema"
    sql: str


def _discover(directory: Path) -> List[Migration]:
    migrations = []
    for path in sorted(directory.glob("*.sql")):
        migrations.append(Migration(path.name.split("_", 1)[0], path.stem, path.read_text()))
    return migrations


def _split_statements(sql: str) -> List[str]:
    """Strip `--` comments, then split on ';'. Our .sql files contain no
    semicolons inside strings, which keeps this simple and predictable."""
    without_comments = "\n".join(
        line for line in sql.splitlines() if not line.strip().startswith("--")
    )
    return [s.strip() for s in without_comments.split(";") if s.strip()]


def _column_exists(conn: sqlite3.Connection, table: str, column: str) -> bool:
    rows = conn.execute(f"PRAGMA table_info({table})").fetchall()
    return any(r[1] == column for r in rows)


def _has_user_tables(conn: sqlite3.Connection) -> bool:
    row = conn.execute(
        "SELECT COUNT(*) FROM sqlite_master WHERE type='table' "
        "AND name NOT LIKE 'sqlite_%' AND name != 'schema_migrations'"
    ).fetchone()
    return row[0] > 0


def _backup(conn: sqlite3.Connection, db_path: Path) -> Path:
    stamp = dt.datetime.now().strftime("%Y%m%d-%H%M%S")
    backup_path = db_path.with_name(f"{db_path.name}.bak-{stamp}")
    dest = sqlite3.connect(backup_path)
    try:
        conn.backup(dest)  # SQLite's online-backup API: consistent copy
    finally:
        dest.close()
    return backup_path


def run_migrations(
    db_path,
    migrations_dir: Path = MIGRATIONS_DIR,
    backup: bool = True,
) -> List[str]:
    """Apply every pending migration. Returns the versions applied now."""
    db_path = Path(db_path)
    migrations = _discover(Path(migrations_dir))

    # isolation_level=None -> we control BEGIN/COMMIT ourselves.
    conn = sqlite3.connect(db_path, isolation_level=None)
    try:
        had_data = _has_user_tables(conn)
        conn.execute(
            "CREATE TABLE IF NOT EXISTS schema_migrations "
            "(version TEXT PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)"
        )
        applied = {r[0] for r in conn.execute("SELECT version FROM schema_migrations")}
        pending = [m for m in migrations if m.version not in applied]
        if not pending:
            return []

        # Reject unsafe SQL BEFORE touching anything.
        for m in pending:
            for stmt in _split_statements(m.sql):
                if _FORBIDDEN.search(stmt):
                    raise MigrationError(
                        f"Migration {m.name} contains a forbidden statement "
                        f"(DROP/DELETE/TRUNCATE are not allowed): {stmt[:80]!r}"
                    )

        backup_path = None
        if backup and had_data:
            backup_path = _backup(conn, db_path)

        done = []
        for m in pending:
            try:
                conn.execute("BEGIN")
                for stmt in _split_statements(m.sql):
                    add_col = _ADD_COLUMN.match(stmt)
                    if add_col and _column_exists(conn, add_col.group(1), add_col.group(2)):
                        continue  # already there -> safe to skip
                    conn.execute(stmt)
                conn.execute(
                    "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
                    (m.version, m.name, dt.datetime.utcnow().isoformat()),
                )
                conn.execute("COMMIT")
                done.append(m.version)
            except Exception as exc:  # noqa: BLE001
                conn.execute("ROLLBACK")
                hint = f" A backup was saved at {backup_path}." if backup_path else ""
                raise MigrationError(
                    f"Migration {m.name} failed and was rolled back: {exc}.{hint}"
                ) from exc
        return done
    finally:
        conn.close()


def rollback_migration(
    db_path,
    version: str,
    down_dir: Path = DOWN_DIR,
    backup: bool = True,
) -> bool:
    """Roll back one applied migration using migrations/down/<version>_*.down.sql."""
    db_path = Path(db_path)
    down_files = sorted(Path(down_dir).glob(f"{version}_*.down.sql"))
    if not down_files:
        raise MigrationError(f"No down migration found for version '{version}' in {down_dir}")

    conn = sqlite3.connect(db_path, isolation_level=None)
    try:
        conn.execute(
            "CREATE TABLE IF NOT EXISTS schema_migrations "
            "(version TEXT PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)"
        )
        applied = {r[0] for r in conn.execute("SELECT version FROM schema_migrations")}
        if version not in applied:
            return False

        backup_path = _backup(conn, db_path) if backup and _has_user_tables(conn) else None
        sql = down_files[0].read_text()
        try:
            conn.execute("BEGIN")
            for stmt in _split_statements(sql):
                conn.execute(stmt)
            conn.execute("DELETE FROM schema_migrations WHERE version = ?", (version,))
            conn.execute("COMMIT")
            return True
        except Exception as exc:  # noqa: BLE001
            conn.execute("ROLLBACK")
            hint = f" A backup was saved at {backup_path}." if backup_path else ""
            raise MigrationError(f"Down migration {version} failed and was rolled back: {exc}.{hint}") from exc
    finally:
        conn.close()


if __name__ == "__main__":
    import argparse
    from app.config import DB_PATH

    parser = argparse.ArgumentParser(description="Apply or roll back RoadGuard AI SQLite migrations.")
    parser.add_argument("--down", default=None, help="Roll back a specific applied migration version (e.g. 0004).")
    args = parser.parse_args()

    if args.down:
        rolled = rollback_migration(DB_PATH, args.down)
        print(f"Database: {DB_PATH}")
        print(f"Rolled back {args.down}:", rolled)
    else:
        applied_now = run_migrations(DB_PATH)
        print(f"Database: {DB_PATH}")
        print("Applied now:", applied_now or "nothing (already up to date)")
    with sqlite3.connect(DB_PATH) as c:
        for version, name, when in c.execute(
            "SELECT version, name, applied_at FROM schema_migrations ORDER BY version"
        ):
            print(f"  {version}  {name}  ({when})")
