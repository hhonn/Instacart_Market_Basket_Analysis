from __future__ import annotations

import hashlib
import json
import secrets
import sqlite3
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, cast

from app.config import APP_DB_BACKEND, DATABASE_PATH, ENABLE_DEFAULT_USERS, POSTGRES_DATABASE_URL

try:
    import psycopg  # type: ignore[import-not-found]
    from psycopg.rows import dict_row  # type: ignore[import-not-found]
    from psycopg.types.json import Json  # type: ignore[import-not-found]
except Exception:
    psycopg = None
    dict_row = None
    Json = None

SCHEMA_VERSION = 4
BACKEND = APP_DB_BACKEND

DEFAULT_USERS = [
    {
        "username": "admin",
        "password": "admin123",
        "role": "admin",
        "allowed_algorithms": ["apriori", "fpgrowth"],
        "scope_column": None,
        "scope_values": [],
        "must_change_password": True,
    },
    {
        "username": "analyst",
        "password": "analyst123",
        "role": "analyst",
        "allowed_algorithms": ["apriori", "fpgrowth"],
        "scope_column": "order_dow",
        "scope_values": ["0", "1", "2", "3", "4", "5", "6"],
        "must_change_password": True,
    },
    {
        "username": "business",
        "password": "business123",
        "role": "business",
        "allowed_algorithms": ["fpgrowth"],
        "scope_column": "order_dow",
        "scope_values": ["4", "5", "6"],
        "must_change_password": True,
    },
]


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _to_bool(value: Any) -> bool:
    if isinstance(value, bool):
        return value
    if value is None:
        return False
    if isinstance(value, (int, float)):
        return bool(int(value))
    text = str(value).strip().lower()
    return text in {"1", "true", "t", "yes", "y"}


def _normalize_json_list(value: Any) -> List[str]:
    if value is None:
        return []
    if isinstance(value, list):
        return [str(item) for item in value]
    if isinstance(value, tuple):
        return [str(item) for item in value]
    try:
        parsed = json.loads(str(value))
        if isinstance(parsed, list):
            return [str(item) for item in parsed]
    except Exception:
        pass
    return []


def _sqlite_connection() -> sqlite3.Connection:
    DATABASE_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DATABASE_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def _postgres_connection():
    if psycopg is None:
        raise RuntimeError(
            "PostgreSQL backend selected but psycopg is not installed. "
            "Install dependencies from backend/requirements.txt."
        )
    return psycopg.connect(POSTGRES_DATABASE_URL, row_factory=cast(Any, dict_row))


def _column_exists_sqlite(conn: sqlite3.Connection, table_name: str, column_name: str) -> bool:
    rows = conn.execute(f"PRAGMA table_info({table_name})").fetchall()
    for row in rows:
        if str(row[1]) == column_name:
            return True
    return False


def hash_password(password: str, salt_hex: str | None = None) -> tuple[str, str]:
    if salt_hex is None:
        salt_hex = secrets.token_hex(16)

    salt = bytes.fromhex(salt_hex)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 240000)
    return salt_hex, digest.hex()


def verify_password(password: str, salt_hex: str, password_hash: str) -> bool:
    _, calc_hash = hash_password(password=password, salt_hex=salt_hex)
    return secrets.compare_digest(calc_hash, password_hash)


def _json_param(value: Any) -> Any:
    if BACKEND == "postgres":
        if Json is None:
            raise RuntimeError("psycopg Json adapter is not available.")
        return Json(value)
    return json.dumps(value, ensure_ascii=True)


def init_database() -> None:
    if BACKEND == "sqlite":
        _init_database_sqlite()
        return
    if BACKEND == "postgres":
        _init_database_postgres()
        return
    raise RuntimeError(f"Unsupported APP_DB_BACKEND: {BACKEND}")


def _init_database_sqlite() -> None:
    with _sqlite_connection() as conn:
        schema_table_exists = conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name='schema_meta'"
        ).fetchone() is not None

        prev_schema_version_row = (
            conn.execute("SELECT value FROM schema_meta WHERE key = 'schema_version'").fetchone()
            if schema_table_exists
            else None
        )
        prev_schema_version = int(prev_schema_version_row["value"]) if prev_schema_version_row else 0

        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS schema_meta (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            )
            """
        )

        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS users (
                user_id TEXT PRIMARY KEY,
                username TEXT NOT NULL UNIQUE,
                password_hash TEXT NOT NULL,
                password_salt TEXT NOT NULL,
                role TEXT NOT NULL,
                allowed_algorithms_json TEXT NOT NULL,
                scope_column TEXT,
                scope_values_json TEXT NOT NULL,
                must_change_password INTEGER NOT NULL DEFAULT 0,
                token_version INTEGER NOT NULL DEFAULT 0,
                is_active INTEGER NOT NULL DEFAULT 1,
                created_at_utc TEXT NOT NULL,
                updated_at_utc TEXT NOT NULL
            )
            """
        )

        if not _column_exists_sqlite(conn, "users", "must_change_password"):
            conn.execute("ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0")
        if not _column_exists_sqlite(conn, "users", "token_version"):
            conn.execute("ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0")

        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS refresh_tokens (
                token_id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                token_hash TEXT NOT NULL UNIQUE,
                expires_at_utc TEXT NOT NULL,
                revoked_at_utc TEXT,
                created_at_utc TEXT NOT NULL,
                FOREIGN KEY (user_id) REFERENCES users(user_id)
            )
            """
        )

        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS audit_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                timestamp_utc TEXT NOT NULL,
                event_type TEXT NOT NULL,
                user_id TEXT,
                role TEXT,
                payload_json TEXT NOT NULL
            )
            """
        )

        row = conn.execute("SELECT COUNT(*) AS c FROM users").fetchone()
        if row is not None and int(row["c"]) == 0:
            if ENABLE_DEFAULT_USERS:
                for item in DEFAULT_USERS:
                    create_user(
                        username=item["username"],
                        password=item["password"],
                        role=item["role"],
                        allowed_algorithms=item["allowed_algorithms"],
                        scope_column=item["scope_column"],
                        scope_values=item["scope_values"],
                        must_change_password=bool(item.get("must_change_password", False)),
                        conn=conn,
                    )
            else:
                raise RuntimeError(
                    "No users found and APP_ENABLE_DEFAULT_USERS is disabled. "
                    "Provision at least one account before startup."
                )

        if prev_schema_version < 3:
            conn.execute(
                """
                UPDATE users
                SET must_change_password = 1, updated_at_utc = ?
                WHERE username IN ('admin', 'analyst', 'business')
                """,
                (_utc_now(),),
            )

        conn.execute(
            """
            INSERT INTO schema_meta(key, value)
            VALUES ('schema_version', ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value
            """,
            (str(SCHEMA_VERSION),),
        )
        conn.commit()


def _init_database_postgres() -> None:
    with _postgres_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS schema_meta (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL,
                    updated_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW()
                )
                """
            )
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS users (
                    user_id UUID PRIMARY KEY,
                    username TEXT NOT NULL UNIQUE,
                    password_hash TEXT NOT NULL,
                    password_salt TEXT NOT NULL,
                    role TEXT NOT NULL,
                    allowed_algorithms_json JSONB NOT NULL DEFAULT '[]'::jsonb,
                    scope_column TEXT,
                    scope_values_json JSONB NOT NULL DEFAULT '[]'::jsonb,
                    must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
                    token_version INTEGER NOT NULL DEFAULT 0,
                    is_active BOOLEAN NOT NULL DEFAULT TRUE,
                    created_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                    updated_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW()
                )
                """
            )
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS refresh_tokens (
                    token_id UUID PRIMARY KEY,
                    user_id UUID NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
                    token_hash TEXT NOT NULL UNIQUE,
                    expires_at_utc TIMESTAMPTZ NOT NULL,
                    revoked_at_utc TIMESTAMPTZ,
                    created_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW()
                )
                """
            )
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS audit_events (
                    id BIGSERIAL PRIMARY KEY,
                    timestamp_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                    event_type TEXT NOT NULL,
                    user_id UUID,
                    role TEXT,
                    payload_json JSONB NOT NULL DEFAULT '{}'::jsonb
                )
                """
            )
            cur.execute("CREATE INDEX IF NOT EXISTS idx_users_role_active ON users(role, is_active)")
            cur.execute("CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user_revoked ON refresh_tokens(user_id, revoked_at_utc)")
            cur.execute("CREATE INDEX IF NOT EXISTS idx_refresh_tokens_expires ON refresh_tokens(expires_at_utc)")
            cur.execute("CREATE INDEX IF NOT EXISTS idx_audit_events_timestamp ON audit_events(timestamp_utc DESC)")
            cur.execute("CREATE INDEX IF NOT EXISTS idx_audit_events_event_type ON audit_events(event_type)")

            cur.execute("SELECT value FROM schema_meta WHERE key = 'schema_version' LIMIT 1")
            row = cast(Any, cur.fetchone())
            prev_schema_version = int(row["value"]) if row is not None else 0

            cur.execute("SELECT COUNT(*) AS c FROM users")
            count_row = cast(Any, cur.fetchone())
            users_count = int(count_row["c"])
            if users_count == 0:
                if ENABLE_DEFAULT_USERS:
                    for item in DEFAULT_USERS:
                        create_user(
                            username=item["username"],
                            password=item["password"],
                            role=item["role"],
                            allowed_algorithms=item["allowed_algorithms"],
                            scope_column=item["scope_column"],
                            scope_values=item["scope_values"],
                            must_change_password=bool(item.get("must_change_password", False)),
                            conn=conn,
                        )
                else:
                    raise RuntimeError(
                        "No users found and APP_ENABLE_DEFAULT_USERS is disabled. "
                        "Provision at least one account before startup."
                    )

            if prev_schema_version < 3:
                cur.execute(
                    """
                    UPDATE users
                    SET must_change_password = TRUE, updated_at_utc = NOW()
                    WHERE username IN ('admin', 'analyst', 'business')
                    """
                )

            cur.execute(
                """
                INSERT INTO schema_meta(key, value)
                VALUES ('schema_version', %s)
                ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value, updated_at_utc = NOW()
                """,
                (str(SCHEMA_VERSION),),
            )
        conn.commit()


def create_user(
    username: str,
    password: str,
    role: str,
    allowed_algorithms: List[str],
    scope_column: str | None,
    scope_values: List[str],
    must_change_password: bool = False,
    token_version: int = 0,
    conn: sqlite3.Connection | Any | None = None,
) -> str:
    user_id = str(uuid.uuid4())
    salt_hex, password_hash = hash_password(password)
    now = _utc_now()

    if BACKEND == "sqlite":
        owns_conn = conn is None
        work_conn = conn or _sqlite_connection()
        try:
            work_conn.execute(
                """
                INSERT INTO users (
                    user_id, username, password_hash, password_salt, role,
                    allowed_algorithms_json, scope_column, scope_values_json,
                    must_change_password, token_version, is_active, created_at_utc, updated_at_utc
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
                """,
                (
                    user_id,
                    username,
                    password_hash,
                    salt_hex,
                    role,
                    _json_param(allowed_algorithms),
                    scope_column,
                    _json_param(scope_values),
                    1 if must_change_password else 0,
                    int(token_version),
                    now,
                    now,
                ),
            )
            if owns_conn:
                work_conn.commit()
        finally:
            if owns_conn:
                work_conn.close()
        return user_id

    owns_conn = conn is None
    work_conn = conn or _postgres_connection()
    try:
        cur = work_conn.cursor()
        try:
            cur.execute(
                """
                INSERT INTO users (
                    user_id, username, password_hash, password_salt, role,
                    allowed_algorithms_json, scope_column, scope_values_json,
                    must_change_password, token_version, is_active, created_at_utc, updated_at_utc
                ) VALUES (%s::uuid, %s, %s, %s, %s, %s, %s, %s, %s, %s, TRUE, %s::timestamptz, %s::timestamptz)
                """,
                (
                    user_id,
                    username,
                    password_hash,
                    salt_hex,
                    role,
                    _json_param(allowed_algorithms),
                    scope_column,
                    _json_param(scope_values),
                    bool(must_change_password),
                    int(token_version),
                    now,
                    now,
                ),
            )
        finally:
            cur.close()
        if owns_conn:
            work_conn.commit()
    finally:
        if owns_conn:
            work_conn.close()

    return user_id


def _row_to_user(row: Any) -> Dict[str, Any]:
    return {
        "user_id": str(row["user_id"]),
        "username": str(row["username"]),
        "password_hash": str(row["password_hash"]),
        "password_salt": str(row["password_salt"]),
        "role": str(row["role"]),
        "allowed_algorithms": _normalize_json_list(row["allowed_algorithms_json"]),
        "scope_column": (str(row["scope_column"]) if row["scope_column"] is not None else None),
        "scope_values": _normalize_json_list(row["scope_values_json"]),
        "must_change_password": _to_bool(row["must_change_password"]),
        "token_version": int(row["token_version"] if row["token_version"] is not None else 0),
        "is_active": _to_bool(row["is_active"]),
    }


def get_user_by_username(username: str) -> Dict[str, Any] | None:
    if BACKEND == "sqlite":
        with _sqlite_connection() as conn:
            row = conn.execute("SELECT * FROM users WHERE username = ? LIMIT 1", (username,)).fetchone()
    else:
        with _postgres_connection() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT * FROM users WHERE username = %s LIMIT 1", (username,))
                row = cur.fetchone()

    if row is None:
        return None
    return _row_to_user(row)


def get_user_by_id(user_id: str) -> Dict[str, Any] | None:
    if BACKEND == "sqlite":
        with _sqlite_connection() as conn:
            row = conn.execute("SELECT * FROM users WHERE user_id = ? LIMIT 1", (user_id,)).fetchone()
    else:
        with _postgres_connection() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT * FROM users WHERE user_id = %s::uuid LIMIT 1", (user_id,))
                row = cur.fetchone()

    if row is None:
        return None
    return _row_to_user(row)


def write_audit_event(event_type: str, payload: Dict[str, Any], user_id: str | None, role: str | None) -> None:
    if BACKEND == "sqlite":
        with _sqlite_connection() as conn:
            conn.execute(
                """
                INSERT INTO audit_events (timestamp_utc, event_type, user_id, role, payload_json)
                VALUES (?, ?, ?, ?, ?)
                """,
                (_utc_now(), event_type, user_id, role, json.dumps(payload, ensure_ascii=True)),
            )
            conn.commit()
        return

    with _postgres_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO audit_events (timestamp_utc, event_type, user_id, role, payload_json)
                VALUES (%s::timestamptz, %s, %s::uuid, %s, %s)
                """,
                (_utc_now(), event_type, user_id, role, _json_param(payload)),
            )
        conn.commit()


def read_recent_audit_events(limit: int = 100) -> List[Dict[str, Any]]:
    if BACKEND == "sqlite":
        with _sqlite_connection() as conn:
            rows = conn.execute(
                """
                SELECT timestamp_utc, event_type, user_id, role, payload_json
                FROM audit_events
                ORDER BY id DESC
                LIMIT ?
                """,
                (limit,),
            ).fetchall()
    else:
        with _postgres_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT timestamp_utc, event_type, user_id, role, payload_json
                    FROM audit_events
                    ORDER BY id DESC
                    LIMIT %s
                    """,
                    (limit,),
                )
                rows = cur.fetchall()

    events: List[Dict[str, Any]] = []
    for raw_row in rows:
        row = cast(Any, raw_row)
        payload = row["payload_json"]
        if isinstance(payload, str):
            payload = json.loads(payload)

        events.append(
            {
                "timestamp_utc": str(row["timestamp_utc"]),
                "event_type": str(row["event_type"]),
                "user_id": (str(row["user_id"]) if row["user_id"] is not None else None),
                "role": (str(row["role"]) if row["role"] is not None else None),
                "payload": payload,
            }
        )

    return list(reversed(events))


def create_refresh_token_record(user_id: str, token_hash: str, expires_at_utc: str) -> str:
    token_id = str(uuid.uuid4())
    now = _utc_now()

    if BACKEND == "sqlite":
        with _sqlite_connection() as conn:
            conn.execute(
                """
                INSERT INTO refresh_tokens (token_id, user_id, token_hash, expires_at_utc, revoked_at_utc, created_at_utc)
                VALUES (?, ?, ?, ?, NULL, ?)
                """,
                (token_id, user_id, token_hash, expires_at_utc, now),
            )
            conn.commit()
        return token_id

    with _postgres_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO refresh_tokens (token_id, user_id, token_hash, expires_at_utc, revoked_at_utc, created_at_utc)
                VALUES (%s::uuid, %s::uuid, %s, %s::timestamptz, NULL, %s::timestamptz)
                """,
                (token_id, user_id, token_hash, expires_at_utc, now),
            )
        conn.commit()

    return token_id


def get_refresh_token_record(token_hash: str) -> Dict[str, Any] | None:
    if BACKEND == "sqlite":
        with _sqlite_connection() as conn:
            row = conn.execute(
                """
                SELECT token_id, user_id, token_hash, expires_at_utc, revoked_at_utc, created_at_utc
                FROM refresh_tokens
                WHERE token_hash = ?
                LIMIT 1
                """,
                (token_hash,),
            ).fetchone()
    else:
        with _postgres_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT token_id, user_id, token_hash, expires_at_utc, revoked_at_utc, created_at_utc
                    FROM refresh_tokens
                    WHERE token_hash = %s
                    LIMIT 1
                    """,
                    (token_hash,),
                )
                row = cur.fetchone()

    if row is None:
        return None

    row = cast(Any, row)
    return {
        "token_id": str(row["token_id"]),
        "user_id": str(row["user_id"]),
        "token_hash": str(row["token_hash"]),
        "expires_at_utc": str(row["expires_at_utc"]),
        "revoked_at_utc": (str(row["revoked_at_utc"]) if row["revoked_at_utc"] is not None else None),
        "created_at_utc": str(row["created_at_utc"]),
    }


def revoke_refresh_token_record(token_hash: str) -> bool:
    now = _utc_now()
    if BACKEND == "sqlite":
        with _sqlite_connection() as conn:
            cur = conn.execute(
                """
                UPDATE refresh_tokens
                SET revoked_at_utc = ?
                WHERE token_hash = ? AND revoked_at_utc IS NULL
                """,
                (now, token_hash),
            )
            conn.commit()
            return cur.rowcount > 0

    with _postgres_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                UPDATE refresh_tokens
                SET revoked_at_utc = %s::timestamptz
                WHERE token_hash = %s AND revoked_at_utc IS NULL
                """,
                (now, token_hash),
            )
            changed = cur.rowcount > 0
        conn.commit()
        return changed


def revoke_all_user_refresh_tokens(user_id: str) -> int:
    now = _utc_now()
    if BACKEND == "sqlite":
        with _sqlite_connection() as conn:
            cur = conn.execute(
                """
                UPDATE refresh_tokens
                SET revoked_at_utc = ?
                WHERE user_id = ? AND revoked_at_utc IS NULL
                """,
                (now, user_id),
            )
            conn.commit()
            return int(cur.rowcount)

    with _postgres_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                UPDATE refresh_tokens
                SET revoked_at_utc = %s::timestamptz
                WHERE user_id = %s::uuid AND revoked_at_utc IS NULL
                """,
                (now, user_id),
            )
            count = int(cur.rowcount)
        conn.commit()
        return count


def update_user_password(user_id: str, new_password: str, must_change_password: bool = False) -> bool:
    salt_hex, password_hash = hash_password(new_password)
    now = _utc_now()

    if BACKEND == "sqlite":
        with _sqlite_connection() as conn:
            cur = conn.execute(
                """
                UPDATE users
                SET password_hash = ?, password_salt = ?, must_change_password = ?, updated_at_utc = ?
                WHERE user_id = ?
                """,
                (password_hash, salt_hex, 1 if must_change_password else 0, now, user_id),
            )
            conn.commit()
            return cur.rowcount > 0

    with _postgres_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                UPDATE users
                SET password_hash = %s, password_salt = %s, must_change_password = %s, updated_at_utc = %s::timestamptz
                WHERE user_id = %s::uuid
                """,
                (password_hash, salt_hex, bool(must_change_password), now, user_id),
            )
            changed = cur.rowcount > 0
        conn.commit()
        return changed


def update_user_authorization(
    user_id: str,
    role: str,
    allowed_algorithms: List[str],
    scope_column: str | None,
    scope_values: List[str],
    must_change_password: bool | None = None,
) -> bool:
    now = _utc_now()

    if BACKEND == "sqlite":
        with _sqlite_connection() as conn:
            if must_change_password is None:
                cur = conn.execute(
                    """
                    UPDATE users
                    SET role = ?, allowed_algorithms_json = ?, scope_column = ?, scope_values_json = ?,
                        token_version = token_version + 1, updated_at_utc = ?
                    WHERE user_id = ?
                    """,
                    (
                        role,
                        _json_param(allowed_algorithms),
                        scope_column,
                        _json_param(scope_values),
                        now,
                        user_id,
                    ),
                )
            else:
                cur = conn.execute(
                    """
                    UPDATE users
                    SET role = ?, allowed_algorithms_json = ?, scope_column = ?, scope_values_json = ?,
                        must_change_password = ?, token_version = token_version + 1, updated_at_utc = ?
                    WHERE user_id = ?
                    """,
                    (
                        role,
                        _json_param(allowed_algorithms),
                        scope_column,
                        _json_param(scope_values),
                        1 if must_change_password else 0,
                        now,
                        user_id,
                    ),
                )
            conn.commit()
            return cur.rowcount > 0

    with _postgres_connection() as conn:
        with conn.cursor() as cur:
            if must_change_password is None:
                cur.execute(
                    """
                    UPDATE users
                    SET role = %s,
                        allowed_algorithms_json = %s,
                        scope_column = %s,
                        scope_values_json = %s,
                        token_version = token_version + 1,
                        updated_at_utc = %s::timestamptz
                    WHERE user_id = %s::uuid
                    """,
                    (
                        role,
                        _json_param(allowed_algorithms),
                        scope_column,
                        _json_param(scope_values),
                        now,
                        user_id,
                    ),
                )
            else:
                cur.execute(
                    """
                    UPDATE users
                    SET role = %s,
                        allowed_algorithms_json = %s,
                        scope_column = %s,
                        scope_values_json = %s,
                        must_change_password = %s,
                        token_version = token_version + 1,
                        updated_at_utc = %s::timestamptz
                    WHERE user_id = %s::uuid
                    """,
                    (
                        role,
                        _json_param(allowed_algorithms),
                        scope_column,
                        _json_param(scope_values),
                        bool(must_change_password),
                        now,
                        user_id,
                    ),
                )
            changed = cur.rowcount > 0
        conn.commit()
        return changed


def bump_user_token_version(user_id: str) -> int:
    now = _utc_now()
    if BACKEND == "sqlite":
        with _sqlite_connection() as conn:
            conn.execute(
                """
                UPDATE users
                SET token_version = token_version + 1, updated_at_utc = ?
                WHERE user_id = ?
                """,
                (now, user_id),
            )
            row = conn.execute("SELECT token_version FROM users WHERE user_id = ? LIMIT 1", (user_id,)).fetchone()
            conn.commit()
    else:
        with _postgres_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    UPDATE users
                    SET token_version = token_version + 1, updated_at_utc = %s::timestamptz
                    WHERE user_id = %s::uuid
                    """,
                    (now, user_id),
                )
                cur.execute("SELECT token_version FROM users WHERE user_id = %s::uuid LIMIT 1", (user_id,))
                row = cur.fetchone()
            conn.commit()

    if row is None:
        raise ValueError("User not found while bumping token_version.")
    row = cast(Any, row)
    return int(row["token_version"])


def get_schema_version() -> int:
    if BACKEND == "sqlite":
        with _sqlite_connection() as conn:
            row = conn.execute("SELECT value FROM schema_meta WHERE key = 'schema_version' LIMIT 1").fetchone()
    else:
        with _postgres_connection() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT value FROM schema_meta WHERE key = 'schema_version' LIMIT 1")
                row = cur.fetchone()
    if row is None:
        return 0
    row = cast(Any, row)
    return int(row["value"])
