from __future__ import annotations

import hashlib
import secrets
from datetime import datetime, timedelta, timezone
from dataclasses import dataclass
from typing import Any, Dict, List

import jwt
import pandas as pd
from fastapi import Header, HTTPException

from app.config import (
    GOOGLE_OAUTH_GROUPS_BY_USER,
    GOOGLE_OAUTH_ALLOWED_DOMAINS,
    GOOGLE_OAUTH_CLIENT_ID,
    GOOGLE_OAUTH_DEFAULT_ROLE,
    GOOGLE_OAUTH_REQUIRE_ALLOWED_DOMAIN,
    GOOGLE_OAUTH_ROLE_BY_DOMAIN,
    GOOGLE_OAUTH_ROLE_BY_GROUP,
    JWT_ALGORITHM,
    JWT_EXPIRE_MINUTES,
    JWT_REFRESH_EXPIRE_MINUTES,
    JWT_SECRET,
    PASSWORD_MIN_LENGTH,
)
from app.services.database import (
    bump_user_token_version,
    create_user,
    create_refresh_token_record,
    get_refresh_token_record,
    get_user_by_id,
    get_user_by_username,
    revoke_all_user_refresh_tokens,
    revoke_refresh_token_record,
    update_user_authorization,
    update_user_password,
    verify_password,
)


@dataclass(frozen=True)
class AuthUser:
    user_id: str
    username: str
    role: str
    allowed_algorithms: List[str]
    scope_column: str | None
    scope_values: List[str]
    must_change_password: bool
    token_version: int


def _auth_user_from_record(user: dict) -> AuthUser:
    return AuthUser(
        user_id=user["user_id"],
        username=user["username"],
        role=user["role"],
        allowed_algorithms=user["allowed_algorithms"],
        scope_column=user["scope_column"],
        scope_values=user["scope_values"],
        must_change_password=bool(user.get("must_change_password", False)),
        token_version=int(user.get("token_version", 0)),
    )


def _default_scope_for_role(role: str) -> tuple[str, list[str], str | None, list[str]]:
    normalized = role.strip().lower()
    if normalized == "admin":
        return "admin", ["apriori", "fpgrowth"], None, []
    if normalized == "business":
        return "business", ["fpgrowth"], "order_dow", ["4", "5", "6"]
    return "analyst", ["apriori", "fpgrowth"], "order_dow", ["0", "1", "2", "3", "4", "5", "6"]


def _normalize_role(role: str) -> str:
    normalized = str(role or "").strip().lower()
    if normalized in {"admin", "business", "analyst"}:
        return normalized
    return "analyst"


def _extract_email_domain(email: str) -> str:
    normalized = str(email or "").strip().lower()
    if "@" not in normalized:
        return ""
    return normalized.rsplit("@", 1)[-1].strip()


def _extract_google_groups(token_payload: dict, email: str) -> list[str]:
    groups: list[str] = []

    for key in ("groups", "google_groups", "group", "roles"):
        value = token_payload.get(key)
        if isinstance(value, list):
            groups.extend(str(item).strip().lower() for item in value if str(item).strip())
        elif isinstance(value, str):
            groups.extend(part.strip().lower() for part in value.split(",") if part.strip())

    groups.extend(GOOGLE_OAUTH_GROUPS_BY_USER.get(email, []))
    deduped = sorted(set(groups))
    return deduped


def _resolve_google_role(email: str, token_payload: dict) -> str:
    groups = _extract_google_groups(token_payload, email)
    for group in groups:
        mapped = GOOGLE_OAUTH_ROLE_BY_GROUP.get(group)
        if mapped:
            return _normalize_role(mapped)

    domain = _extract_email_domain(email)
    if domain:
        mapped = GOOGLE_OAUTH_ROLE_BY_DOMAIN.get(domain)
        if mapped:
            return _normalize_role(mapped)

    return _normalize_role(GOOGLE_OAUTH_DEFAULT_ROLE)


def _verify_google_id_token(id_token_value: str) -> dict:
    if not GOOGLE_OAUTH_CLIENT_ID:
        raise HTTPException(status_code=503, detail="Google OAuth is not configured.")

    token = id_token_value.strip()
    if not token:
        raise HTTPException(status_code=400, detail="id_token is required.")

    try:
        from google.auth.transport import requests as google_requests  # type: ignore[import-not-found]
        from google.oauth2 import id_token as google_id_token  # type: ignore[import-not-found]
    except Exception as ex:  # pragma: no cover - depends on optional runtime dependency
        raise HTTPException(status_code=503, detail="Google OAuth dependency is not installed.") from ex

    try:
        info = google_id_token.verify_oauth2_token(
            token,
            google_requests.Request(),
            GOOGLE_OAUTH_CLIENT_ID,
        )
    except Exception as ex:
        raise HTTPException(status_code=401, detail="Invalid Google identity token.") from ex

    issuer = str(info.get("iss", ""))
    if issuer not in {"accounts.google.com", "https://accounts.google.com"}:
        raise HTTPException(status_code=401, detail="Invalid Google token issuer.")

    if not bool(info.get("email_verified", False)):
        raise HTTPException(status_code=401, detail="Google account email is not verified.")

    return dict(info)


def authenticate_google_id_token(id_token_value: str, preferred_role: str | None = None) -> AuthUser:
    token_payload = _verify_google_id_token(id_token_value)

    email = str(token_payload.get("email", "")).strip().lower()
    if not email:
        raise HTTPException(status_code=401, detail="Google token does not contain an email.")

    domain = _extract_email_domain(email)
    if GOOGLE_OAUTH_REQUIRE_ALLOWED_DOMAIN:
        if not GOOGLE_OAUTH_ALLOWED_DOMAINS:
            raise HTTPException(status_code=503, detail="Google allowed domains are not configured.")
        if domain not in GOOGLE_OAUTH_ALLOWED_DOMAINS:
            raise HTTPException(status_code=403, detail="Google account domain is not allowed.")
    elif GOOGLE_OAUTH_ALLOWED_DOMAINS and domain not in GOOGLE_OAUTH_ALLOWED_DOMAINS:
        raise HTTPException(status_code=403, detail="Google account domain is not allowed.")

    selected_role = _normalize_role(preferred_role) if preferred_role and str(preferred_role).strip() else ""
    target_role = selected_role or _resolve_google_role(email, token_payload)
    target_role, target_algorithms, target_scope_column, target_scope_values = _default_scope_for_role(target_role)

    user = get_user_by_username(email)
    if user is None:
        create_user(
            username=email,
            password=secrets.token_urlsafe(24),
            role=target_role,
            allowed_algorithms=target_algorithms,
            scope_column=target_scope_column,
            scope_values=target_scope_values,
            must_change_password=False,
        )
        user = get_user_by_username(email)

    if user is None or not user["is_active"]:
        raise HTTPException(status_code=401, detail="User not found or inactive.")

    current_role = _normalize_role(str(user.get("role", "analyst")))
    current_algorithms = [str(item).strip().lower() for item in user.get("allowed_algorithms", [])]
    current_scope_column = user.get("scope_column")
    current_scope_values = [str(item) for item in user.get("scope_values", [])]

    should_update = (
        current_role != target_role
        or current_algorithms != target_algorithms
        or current_scope_column != target_scope_column
        or current_scope_values != target_scope_values
    )
    if should_update:
        changed = update_user_authorization(
            user_id=str(user["user_id"]),
            role=target_role,
            allowed_algorithms=target_algorithms,
            scope_column=target_scope_column,
            scope_values=target_scope_values,
            must_change_password=False,
        )
        if changed:
            revoke_all_user_refresh_tokens(str(user["user_id"]))
            user = get_user_by_username(email)

    if user is None or not user["is_active"]:
        raise HTTPException(status_code=401, detail="User not found or inactive.")

    return _auth_user_from_record(user)


def authenticate_user(username: str, password: str) -> AuthUser | None:
    user = get_user_by_username(username)
    if user is None or not user["is_active"]:
        return None

    if not verify_password(password, user["password_salt"], user["password_hash"]):
        return None

    return _auth_user_from_record(user)


def create_access_token(user: AuthUser) -> str:
    now = datetime.now(timezone.utc)
    exp = now + timedelta(minutes=JWT_EXPIRE_MINUTES)

    payload: Dict[str, Any] = {
        "sub": user.user_id,
        "username": user.username,
        "role": user.role,
        "type": "access",
        "tv": user.token_version,
        "iat": int(now.timestamp()),
        "exp": int(exp.timestamp()),
    }

    token = jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGORITHM)
    return str(token)


def _decode_bearer_token(token: str) -> Dict[str, Any]:
    try:
        payload = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
        return dict(payload)
    except jwt.ExpiredSignatureError as ex:
        raise HTTPException(status_code=401, detail="Access token expired.") from ex
    except jwt.InvalidTokenError as ex:
        raise HTTPException(status_code=401, detail="Invalid access token.") from ex


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def create_refresh_token(user: AuthUser) -> str:
    now = datetime.now(timezone.utc)
    exp = now + timedelta(minutes=JWT_REFRESH_EXPIRE_MINUTES)
    payload: Dict[str, Any] = {
        "sub": user.user_id,
        "username": user.username,
        "role": user.role,
        "type": "refresh",
        "tv": user.token_version,
        "jti": secrets.token_hex(16),
        "iat": int(now.timestamp()),
        "exp": int(exp.timestamp()),
    }

    token = str(jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGORITHM))
    create_refresh_token_record(user_id=user.user_id, token_hash=_hash_token(token), expires_at_utc=exp.isoformat())
    return token


def refresh_access_token(refresh_token: str) -> tuple[str, str, AuthUser]:
    token = refresh_token.strip()
    if not token:
        raise HTTPException(status_code=400, detail="refresh_token is required.")

    try:
        payload = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
    except jwt.ExpiredSignatureError as ex:
        raise HTTPException(status_code=401, detail="Refresh token expired.") from ex
    except jwt.InvalidTokenError as ex:
        raise HTTPException(status_code=401, detail="Invalid refresh token.") from ex

    if str(payload.get("type", "")) != "refresh":
        raise HTTPException(status_code=401, detail="Invalid refresh token type.")

    user_id = str(payload.get("sub", "")).strip()
    if not user_id:
        raise HTTPException(status_code=401, detail="Refresh token payload missing subject.")
    token_version = int(payload.get("tv", 0))

    token_hash = _hash_token(token)
    stored = get_refresh_token_record(token_hash)
    if stored is None:
        raise HTTPException(status_code=401, detail="Refresh token not found.")
    if stored["revoked_at_utc"] is not None:
        raise HTTPException(status_code=401, detail="Refresh token has been revoked.")

    expires_at = datetime.fromisoformat(stored["expires_at_utc"])
    if expires_at < datetime.now(timezone.utc):
        raise HTTPException(status_code=401, detail="Refresh token expired.")

    user_record = get_user_by_id(user_id)
    if user_record is None or not user_record["is_active"]:
        raise HTTPException(status_code=401, detail="User not found or inactive.")
    if int(user_record.get("token_version", 0)) != token_version:
        raise HTTPException(status_code=401, detail="Refresh token version is no longer valid.")

    user = _auth_user_from_record(user_record)

    revoke_refresh_token_record(token_hash)
    new_access_token = create_access_token(user)
    new_refresh_token = create_refresh_token(user)
    return new_access_token, new_refresh_token, user


def revoke_refresh_token(refresh_token: str) -> bool:
    token = refresh_token.strip()
    if not token:
        return False
    return revoke_refresh_token_record(_hash_token(token))


def get_current_user(authorization: str | None = Header(default=None, alias="Authorization")) -> AuthUser:
    if not authorization:
        raise HTTPException(status_code=401, detail="Missing Authorization header.")

    parts = authorization.split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer":
        raise HTTPException(status_code=401, detail="Authorization header must be Bearer token.")

    token = parts[1].strip()
    if not token:
        raise HTTPException(status_code=401, detail="Bearer token is empty.")

    payload = _decode_bearer_token(token)
    token_type = str(payload.get("type", ""))
    if token_type != "access":
        raise HTTPException(status_code=401, detail="Invalid token type for Authorization header.")

    user_id = str(payload.get("sub", "")).strip()
    if not user_id:
        raise HTTPException(status_code=401, detail="Token payload missing subject.")
    token_version = int(payload.get("tv", 0))

    user_record = get_user_by_id(user_id)
    if user_record is None or not user_record["is_active"]:
        raise HTTPException(status_code=401, detail="User not found or inactive.")
    if int(user_record.get("token_version", 0)) != token_version:
        raise HTTPException(status_code=401, detail="Access token version is no longer valid.")

    return _auth_user_from_record(user_record)


def enforce_password_change_completed(user: AuthUser) -> None:
    if user.must_change_password:
        raise HTTPException(
            status_code=403,
            detail="Password change required before accessing this resource.",
        )


def revoke_all_refresh_tokens_for_user(user: AuthUser) -> int:
    revoke_count = int(revoke_all_user_refresh_tokens(user.user_id))
    bump_user_token_version(user.user_id)
    return revoke_count


def _validate_new_password_policy(new_password: str) -> None:
    if len(new_password) < PASSWORD_MIN_LENGTH:
        raise HTTPException(
            status_code=400,
            detail=f"new_password must contain at least {PASSWORD_MIN_LENGTH} characters.",
        )
    if new_password.lower() == new_password or new_password.upper() == new_password:
        raise HTTPException(
            status_code=400,
            detail="new_password must include both uppercase and lowercase letters.",
        )
    if not any(ch.isdigit() for ch in new_password):
        raise HTTPException(
            status_code=400,
            detail="new_password must include at least one digit.",
        )
    if not any(not ch.isalnum() for ch in new_password):
        raise HTTPException(
            status_code=400,
            detail="new_password must include at least one special character.",
        )


def change_user_password(
    user: AuthUser,
    current_password: str,
    new_password: str,
    logout_all_sessions: bool = True,
) -> int:
    normalized_current = current_password.strip()
    if not normalized_current:
        raise HTTPException(status_code=400, detail="current_password is required.")

    if not new_password:
        raise HTTPException(status_code=400, detail="new_password is required.")

    user_record = get_user_by_id(user.user_id)
    if user_record is None or not user_record["is_active"]:
        raise HTTPException(status_code=401, detail="User not found or inactive.")

    if not verify_password(normalized_current, user_record["password_salt"], user_record["password_hash"]):
        raise HTTPException(status_code=401, detail="Current password is incorrect.")

    if verify_password(new_password, user_record["password_salt"], user_record["password_hash"]):
        raise HTTPException(status_code=400, detail="new_password must be different from current_password.")

    _validate_new_password_policy(new_password)

    updated = update_user_password(user_id=user.user_id, new_password=new_password, must_change_password=False)
    if not updated:
        raise HTTPException(status_code=500, detail="Password update failed.")

    bump_user_token_version(user.user_id)

    revoked = 0
    if logout_all_sessions:
        revoked = int(revoke_all_user_refresh_tokens(user.user_id))
    return revoked


def enforce_algorithm_permission(user: AuthUser, algorithm: str) -> None:
    if algorithm not in user.allowed_algorithms:
        raise HTTPException(
            status_code=403,
            detail=f"Role '{user.role}' is not allowed to run algorithm '{algorithm}'.",
        )


def apply_row_scope(user: AuthUser, df: pd.DataFrame) -> pd.DataFrame:
    if user.scope_column is None or not user.scope_values:
        return df

    if user.scope_column not in df.columns:
        raise HTTPException(
            status_code=403,
            detail=(
                f"Scoped role '{user.role}' requires column '{user.scope_column}' in the dataset. "
                "Upload scoped data or use an account with broader access."
            ),
        )

    scoped = df[df[user.scope_column].astype(str).isin(user.scope_values)].copy()
    if scoped.empty:
        raise HTTPException(
            status_code=403,
            detail="No rows available for your access scope in this dataset.",
        )

    return scoped
