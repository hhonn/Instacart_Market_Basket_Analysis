from __future__ import annotations

import os
from pathlib import Path

try:
    from dotenv import load_dotenv
    _env_file = Path(__file__).resolve().parents[2] / "backend" / ".env"
    if _env_file.exists():
        load_dotenv(_env_file, override=True)
except ImportError:
    pass


PROJECT_ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = PROJECT_ROOT / "backend" / "data"
LOG_DIR = PROJECT_ROOT / "backend" / "logs"

DATABASE_PATH = Path(os.getenv("APP_DATABASE_PATH", str(DATA_DIR / "app.db")))
AUDIT_LOG_PATH = Path(os.getenv("APP_AUDIT_LOG_PATH", str(LOG_DIR / "audit.jsonl")))
APP_DB_BACKEND = os.getenv("APP_DB_BACKEND", "sqlite").strip().lower()
POSTGRES_DATABASE_URL = os.getenv("APP_POSTGRES_DATABASE_URL", "").strip()

APP_ENV = os.getenv("APP_ENV", "development")
JWT_SECRET = os.getenv("APP_JWT_SECRET", "change-this-secret-in-production")
JWT_ALGORITHM = os.getenv("APP_JWT_ALGORITHM", "HS256")
JWT_EXPIRE_MINUTES = int(os.getenv("APP_JWT_EXPIRE_MINUTES", "60"))
JWT_REFRESH_EXPIRE_MINUTES = int(os.getenv("APP_JWT_REFRESH_EXPIRE_MINUTES", "10080"))
PASSWORD_MIN_LENGTH = int(os.getenv("APP_PASSWORD_MIN_LENGTH", "10"))
MAX_REQUEST_BYTES = int(os.getenv("APP_MAX_REQUEST_BYTES", str(10 * 1024 * 1024)))
RATE_LIMIT_PER_MINUTE = int(os.getenv("APP_RATE_LIMIT_PER_MINUTE", "120"))


def _parse_bool(name: str, default: bool) -> bool:
	raw = os.getenv(name)
	if raw is None:
		return default
	return raw.strip().lower() in {"1", "true", "yes", "y", "on"}


def _parse_allowed_origins() -> list[str]:
	default_origins = "http://localhost:5173,http://127.0.0.1:5173"
	raw = os.getenv("APP_ALLOWED_ORIGINS", default_origins)
	values = [item.strip() for item in raw.split(",") if item.strip()]
	return values or ["http://localhost:5173", "http://127.0.0.1:5173"]


def _parse_kv_map(name: str, item_sep: str = ",", pair_sep: str = ":") -> dict[str, str]:
	raw = os.getenv(name, "")
	result: dict[str, str] = {}
	for chunk in raw.split(item_sep):
		text = chunk.strip()
		if not text:
			continue
		key, sep, value = text.partition(pair_sep)
		if not sep:
			continue
		normalized_key = key.strip().lower()
		normalized_value = value.strip().lower()
		if normalized_key and normalized_value:
			result[normalized_key] = normalized_value
	return result


def _parse_google_groups_by_user() -> dict[str, list[str]]:
	raw = os.getenv("APP_GOOGLE_OAUTH_GROUPS_BY_USER", "")
	result: dict[str, list[str]] = {}
	for chunk in raw.split(","):
		text = chunk.strip()
		if not text:
			continue
		email, sep, groups_text = text.partition(":")
		if not sep:
			continue
		normalized_email = email.strip().lower()
		groups = [item.strip().lower() for item in groups_text.split("|") if item.strip()]
		if normalized_email and groups:
			result[normalized_email] = groups
	return result


ALLOWED_ORIGINS = _parse_allowed_origins()
ENABLE_DEFAULT_USERS = _parse_bool("APP_ENABLE_DEFAULT_USERS", APP_ENV.lower() != "production")
HEALTH_EXPOSE_DETAILS = _parse_bool("APP_HEALTH_EXPOSE_DETAILS", APP_ENV.lower() != "production")

GOOGLE_OAUTH_CLIENT_ID = os.getenv("APP_GOOGLE_OAUTH_CLIENT_ID", "").strip()
GOOGLE_OAUTH_DEFAULT_ROLE = os.getenv("APP_GOOGLE_OAUTH_DEFAULT_ROLE", "analyst").strip().lower() or "analyst"
GOOGLE_OAUTH_REQUIRE_ALLOWED_DOMAIN = _parse_bool("APP_GOOGLE_OAUTH_REQUIRE_ALLOWED_DOMAIN", False)


def _parse_google_allowed_domains() -> list[str]:
	raw = os.getenv("APP_GOOGLE_OAUTH_ALLOWED_DOMAINS", "")
	values = [item.strip().lower() for item in raw.split(",") if item.strip()]
	return values


GOOGLE_OAUTH_ALLOWED_DOMAINS = _parse_google_allowed_domains()
GOOGLE_OAUTH_ROLE_BY_DOMAIN = _parse_kv_map("APP_GOOGLE_OAUTH_ROLE_BY_DOMAIN")
GOOGLE_OAUTH_ROLE_BY_GROUP = _parse_kv_map("APP_GOOGLE_OAUTH_ROLE_BY_GROUP")
GOOGLE_OAUTH_GROUPS_BY_USER = _parse_google_groups_by_user()

AUTH_REFRESH_COOKIE_NAME = os.getenv("APP_AUTH_REFRESH_COOKIE_NAME", "mba_refresh_token").strip() or "mba_refresh_token"
AUTH_COOKIE_PATH = os.getenv("APP_AUTH_COOKIE_PATH", "/api/auth").strip() or "/api/auth"
AUTH_COOKIE_DOMAIN = os.getenv("APP_AUTH_COOKIE_DOMAIN", "").strip() or None
AUTH_COOKIE_SECURE = _parse_bool("APP_AUTH_COOKIE_SECURE", APP_ENV.lower() == "production")

_same_site = os.getenv("APP_AUTH_COOKIE_SAMESITE", "lax").strip().lower()
AUTH_COOKIE_SAMESITE = _same_site if _same_site in {"lax", "strict", "none"} else "lax"


if APP_DB_BACKEND not in {"sqlite", "postgres"}:
	raise RuntimeError("APP_DB_BACKEND must be either 'sqlite' or 'postgres'.")

if APP_DB_BACKEND == "postgres" and not POSTGRES_DATABASE_URL:
	raise RuntimeError("APP_POSTGRES_DATABASE_URL is required when APP_DB_BACKEND='postgres'.")
