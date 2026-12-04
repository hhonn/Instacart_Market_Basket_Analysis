from __future__ import annotations

import logging
from pathlib import Path
import time
from collections import defaultdict, deque
from typing import Literal, cast

from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
import pandas as pd
from pydantic import BaseModel

from app.config import (
    ALLOWED_ORIGINS,
    AUTH_COOKIE_DOMAIN,
    AUTH_COOKIE_PATH,
    AUTH_COOKIE_SAMESITE,
    AUTH_COOKIE_SECURE,
    AUTH_REFRESH_COOKIE_NAME,
    APP_DB_BACKEND,
    APP_ENV,
    AUDIT_LOG_PATH,
    DATABASE_PATH,
    GOOGLE_OAUTH_CLIENT_ID,
    GOOGLE_OAUTH_ALLOWED_DOMAINS,
    GOOGLE_OAUTH_DEFAULT_ROLE,
    GOOGLE_OAUTH_REQUIRE_ALLOWED_DOMAIN,
    GOOGLE_OAUTH_ROLE_BY_DOMAIN,
    GOOGLE_OAUTH_ROLE_BY_GROUP,
    GOOGLE_OAUTH_GROUPS_BY_USER,
    HEALTH_EXPOSE_DETAILS,
    JWT_EXPIRE_MINUTES,
    JWT_REFRESH_EXPIRE_MINUTES,
    JWT_SECRET,
    MAX_REQUEST_BYTES,
    RATE_LIMIT_PER_MINUTE,
)
from app.security import (
    AuthUser,
    apply_row_scope,
    authenticate_user,
    authenticate_google_id_token,
    change_user_password,
    create_access_token,
    create_refresh_token,
    enforce_password_change_completed,
    enforce_algorithm_permission,
    get_current_user,
    refresh_access_token,
    revoke_all_refresh_tokens_for_user,
    revoke_refresh_token,
)
from app.services.association import (
    DatasetValidationError,
    build_business_recommendations,
    build_dataset_diagnostics,
    build_network_graph,
    build_summary,
    mine_rules,
    prepare_transactions,
    read_csv_from_upload,
)
from app.services.audit import read_recent_events, write_audit_event
from app.services.database import get_schema_version, init_database


PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_DATASET_CANDIDATES = [
    PROJECT_ROOT / "Data" / "check_correctness.csv",
    PROJECT_ROOT / "Data_Set" / "check_correctness.csv",
]
DEFAULT_DATASET = next((path for path in DEFAULT_DATASET_CANDIDATES if path.exists()), DEFAULT_DATASET_CANDIDATES[0])
APP_STARTED_AT = time.time()
logger = logging.getLogger("mba.api")

# Basic in-memory rate limiter by client IP and one-minute rolling window.
_request_window_by_ip: dict[str, deque[float]] = defaultdict(deque)


app = FastAPI(
    title="Association Rule Mining API",
    description="Backend for Market Basket Analysis dashboard",
    version="1.0.0",
)

if APP_ENV.lower() == "production" and "*" in ALLOWED_ORIGINS:
    raise RuntimeError("APP_ALLOWED_ORIGINS must not use '*' in production environment.")

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=("*" not in ALLOWED_ORIGINS),
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def enforce_request_policies(request: Request, call_next):
    if request.url.path != "/api/health":
        content_length = request.headers.get("content-length")
        if content_length is not None:
            try:
                if int(content_length) > MAX_REQUEST_BYTES:
                    return JSONResponse(status_code=413, content={"detail": "Request payload too large."})
            except ValueError:
                return JSONResponse(status_code=400, content={"detail": "Invalid Content-Length header."})

        client_ip = request.client.host if request.client is not None else "unknown"
        now = time.time()
        window = _request_window_by_ip[client_ip]
        while window and now - window[0] > 60:
            window.popleft()

        if len(window) >= RATE_LIMIT_PER_MINUTE:
            return JSONResponse(status_code=429, content={"detail": "Rate limit exceeded. Please retry shortly."})

        window.append(now)

    return await call_next(request)

# Initialize database eagerly for test contexts and first-run safety.
init_database()

if APP_ENV.lower() == "production" and JWT_SECRET == "change-this-secret-in-production":
    raise RuntimeError("APP_JWT_SECRET must be set to a secure value in production environment.")


class LoginRequest(BaseModel):
    username: str
    password: str


class RefreshRequest(BaseModel):
    refresh_token: str | None = None


class LogoutRequest(BaseModel):
    refresh_token: str | None = None


class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: str
    logout_all_sessions: bool = True


class GoogleLoginRequest(BaseModel):
    id_token: str
    preferred_role: str | None = None


@app.get("/api/auth/google/config")
def google_auth_config() -> dict:
    client_id = GOOGLE_OAUTH_CLIENT_ID.strip()
    return {
        "enabled": bool(client_id),
        "client_id": client_id,
        "policy": {
            "strict_domain_mode": bool(GOOGLE_OAUTH_REQUIRE_ALLOWED_DOMAIN),
            "allowed_domains": list(GOOGLE_OAUTH_ALLOWED_DOMAINS),
            "default_role": GOOGLE_OAUTH_DEFAULT_ROLE,
            "role_by_domain": dict(GOOGLE_OAUTH_ROLE_BY_DOMAIN),
            "role_by_group": dict(GOOGLE_OAUTH_ROLE_BY_GROUP),
            "groups_by_user_count": len(GOOGLE_OAUTH_GROUPS_BY_USER),
        },
    }


@app.get("/api/health")
def health_check() -> dict:
    uptime_seconds = int(time.time() - APP_STARTED_AT)
    base = {
        "status": "ok",
        "environment": APP_ENV,
        "db_backend": APP_DB_BACKEND,
        "uptime_seconds": uptime_seconds,
        "schema_version": get_schema_version(),
    }
    if not HEALTH_EXPOSE_DETAILS:
        return base

    return {
        **base,
        "default_dataset_exists": DEFAULT_DATASET.exists(),
        "database_path": str(DATABASE_PATH),
        "audit_log_path": str(AUDIT_LOG_PATH),
        "allowed_origins": ALLOWED_ORIGINS,
        "request_limits": {
            "max_request_bytes": MAX_REQUEST_BYTES,
            "rate_limit_per_minute": RATE_LIMIT_PER_MINUTE,
        },
    }


@app.get("/api/auth/me")
def current_user_profile(user: AuthUser = Depends(get_current_user)) -> dict:
    return {
        "user_id": user.user_id,
        "username": user.username,
        "role": user.role,
        "allowed_algorithms": user.allowed_algorithms,
        "scope_column": user.scope_column,
        "scope_values": user.scope_values,
        "must_change_password": user.must_change_password,
        "token_version": user.token_version,
    }


def _set_refresh_cookie(response: Response, refresh_token: str) -> None:
    response.set_cookie(
        key=AUTH_REFRESH_COOKIE_NAME,
        value=refresh_token,
        httponly=True,
        secure=AUTH_COOKIE_SECURE,
        samesite=cast(Literal["lax", "strict", "none"], AUTH_COOKIE_SAMESITE),
        path=AUTH_COOKIE_PATH,
        domain=AUTH_COOKIE_DOMAIN,
        max_age=JWT_REFRESH_EXPIRE_MINUTES * 60,
    )


def _clear_refresh_cookie(response: Response) -> None:
    response.delete_cookie(
        key=AUTH_REFRESH_COOKIE_NAME,
        path=AUTH_COOKIE_PATH,
        domain=AUTH_COOKIE_DOMAIN,
    )


def _resolve_refresh_token(payload_token: str | None, request: Request) -> str:
    token = (payload_token or "").strip()
    if token:
        return token
    cookie_token = str(request.cookies.get(AUTH_REFRESH_COOKIE_NAME, "")).strip()
    if cookie_token:
        return cookie_token
    raise HTTPException(status_code=400, detail="refresh_token is required.")


@app.post("/api/auth/login")
def login(payload: LoginRequest, response: Response) -> dict:
    username = payload.username.strip()
    if not username or not payload.password:
        raise HTTPException(status_code=400, detail="username and password are required.")

    user = authenticate_user(username=username, password=payload.password)
    if user is None:
        raise HTTPException(status_code=401, detail="Invalid username or password.")

    access_token = create_access_token(user)
    refresh_token = create_refresh_token(user)
    _set_refresh_cookie(response, refresh_token)
    logger.info("auth_login_success username=%s role=%s", user.username, user.role)
    write_audit_event(
        "auth_login_success",
        {
            "username": user.username,
            "role": user.role,
        },
        user_id=user.user_id,
        role=user.role,
    )

    return {
        "access_token": access_token,
        "token_type": "bearer",
        "expires_in_minutes": JWT_EXPIRE_MINUTES,
        "user": {
            "user_id": user.user_id,
            "username": user.username,
            "role": user.role,
            "allowed_algorithms": user.allowed_algorithms,
            "must_change_password": user.must_change_password,
            "token_version": user.token_version,
        },
    }


@app.post("/api/auth/google")
def login_with_google(payload: GoogleLoginRequest, response: Response) -> dict:
    user = authenticate_google_id_token(payload.id_token, preferred_role=payload.preferred_role)

    access_token = create_access_token(user)
    refresh_token = create_refresh_token(user)
    _set_refresh_cookie(response, refresh_token)

    logger.info("auth_google_login_success username=%s role=%s", user.username, user.role)
    write_audit_event(
        "auth_google_login_success",
        {
            "username": user.username,
            "role": user.role,
        },
        user_id=user.user_id,
        role=user.role,
    )

    return {
        "access_token": access_token,
        "token_type": "bearer",
        "expires_in_minutes": JWT_EXPIRE_MINUTES,
        "user": {
            "user_id": user.user_id,
            "username": user.username,
            "role": user.role,
            "allowed_algorithms": user.allowed_algorithms,
            "must_change_password": user.must_change_password,
            "token_version": user.token_version,
        },
    }


@app.post("/api/auth/refresh")
def refresh_session(payload: RefreshRequest, request: Request, response: Response) -> dict:
    token = _resolve_refresh_token(payload.refresh_token, request)
    access_token, refresh_token, user = refresh_access_token(token)
    _set_refresh_cookie(response, refresh_token)
    logger.info("auth_refresh_success username=%s role=%s", user.username, user.role)

    write_audit_event(
        "auth_refresh_success",
        {
            "username": user.username,
            "role": user.role,
        },
        user_id=user.user_id,
        role=user.role,
    )

    return {
        "access_token": access_token,
        "token_type": "bearer",
        "expires_in_minutes": JWT_EXPIRE_MINUTES,
        "user": {
            "user_id": user.user_id,
            "username": user.username,
            "role": user.role,
            "allowed_algorithms": user.allowed_algorithms,
            "must_change_password": user.must_change_password,
            "token_version": user.token_version,
        },
    }


@app.post("/api/auth/logout")
def logout_session(
    payload: LogoutRequest,
    request: Request,
    response: Response,
    user: AuthUser = Depends(get_current_user),
) -> dict:
    try:
        refresh_token = _resolve_refresh_token(payload.refresh_token, request)
    except HTTPException:
        refresh_token = ""

    revoked = revoke_refresh_token(refresh_token) if refresh_token else False
    _clear_refresh_cookie(response)

    write_audit_event(
        "auth_logout",
        {
            "username": user.username,
            "role": user.role,
            "refresh_token_revoked": revoked,
        },
        user_id=user.user_id,
        role=user.role,
    )

    return {"success": True, "refresh_token_revoked": revoked}


@app.post("/api/auth/logout-all")
def logout_all_sessions(response: Response, user: AuthUser = Depends(get_current_user)) -> dict:
    revoked_count = revoke_all_refresh_tokens_for_user(user)
    _clear_refresh_cookie(response)

    write_audit_event(
        "auth_logout_all",
        {
            "username": user.username,
            "role": user.role,
            "revoked_count": revoked_count,
        },
        user_id=user.user_id,
        role=user.role,
    )

    return {"success": True, "revoked_count": revoked_count}


@app.post("/api/auth/change-password")
def change_password(payload: ChangePasswordRequest, response: Response, user: AuthUser = Depends(get_current_user)) -> dict:
    revoked_count = change_user_password(
        user=user,
        current_password=payload.current_password,
        new_password=payload.new_password,
        logout_all_sessions=payload.logout_all_sessions,
    )
    if payload.logout_all_sessions:
        _clear_refresh_cookie(response)

    write_audit_event(
        "auth_password_changed",
        {
            "username": user.username,
            "role": user.role,
            "logout_all_sessions": payload.logout_all_sessions,
            "revoked_count": revoked_count,
        },
        user_id=user.user_id,
        role=user.role,
    )

    return {"success": True, "revoked_count": revoked_count}


@app.get("/api/audit/recent")
def recent_audit_events(
    limit: int = Query(default=50, ge=1, le=500),
    user: AuthUser = Depends(get_current_user),
) -> dict:
    enforce_password_change_completed(user)

    if user.role != "admin":
        raise HTTPException(status_code=403, detail="Only admin can read audit logs.")

    return {"events": read_recent_events(limit=limit)}


@app.post("/api/analyze")
async def analyze_dataset(
    file: UploadFile | None = File(default=None),
    min_support: float = Form(0.01),
    min_confidence: float = Form(0.2),
    min_lift: float = Form(1.0),
    algorithm: str = Form("apriori"),
    user: AuthUser = Depends(get_current_user),
) -> dict:
    enforce_password_change_completed(user)

    allowed_algorithms = {"apriori", "fpgrowth"}

    if min_support <= 0 or min_support > 1:
        raise HTTPException(status_code=400, detail="min_support must be between 0 and 1.")
    if min_confidence <= 0 or min_confidence > 1:
        raise HTTPException(status_code=400, detail="min_confidence must be between 0 and 1.")
    if min_lift <= 0:
        raise HTTPException(status_code=400, detail="min_lift must be greater than 0.")
    if algorithm not in allowed_algorithms:
        raise HTTPException(status_code=400, detail="algorithm must be 'apriori' or 'fpgrowth'.")

    selected_algorithm = cast(Literal["apriori", "fpgrowth"], algorithm)
    enforce_algorithm_permission(user, selected_algorithm)

    start = time.perf_counter()

    try:
        if file is not None:
            content = await file.read()
            if not content:
                raise HTTPException(status_code=400, detail="Uploaded file is empty.")
            df = read_csv_from_upload(content)
            source_name = file.filename or "uploaded.csv"
        else:
            if not DEFAULT_DATASET.exists():
                raise HTTPException(
                    status_code=404,
                    detail="Default dataset not found. Upload a CSV file or add check_correctness.csv under Data/ or Data_Set/.",
                )
            df = pd.read_csv(DEFAULT_DATASET)
            source_name = str(DEFAULT_DATASET.name)

        original_rows = int(df.shape[0])
        scoped_df = apply_row_scope(user, df)
        scoped_rows = int(scoped_df.shape[0])

        transactions, product_frequency, total_receipts, order_col, product_col = prepare_transactions(scoped_df)
        diagnostics = build_dataset_diagnostics(scoped_df, order_col=order_col, product_col=product_col)

        rules_df = mine_rules(
            transactions=transactions,
            min_support=min_support,
            min_confidence=min_confidence,
            min_lift=min_lift,
            algorithm=selected_algorithm,
        )

        summary = build_summary(
            total_receipts=total_receipts,
            product_frequency=product_frequency,
            rules_count=len(rules_df),
        )

        graph = build_network_graph(rules_df)
        business_recommendations = build_business_recommendations(rules_df)
        elapsed_ms = round((time.perf_counter() - start) * 1000, 2)

        write_audit_event(
            "analysis_succeeded",
            {
                "user_id": user.user_id,
                "username": user.username,
                "role": user.role,
                "source": source_name,
                "algorithm": selected_algorithm,
                "min_support": min_support,
                "min_confidence": min_confidence,
                "min_lift": min_lift,
                "original_rows": original_rows,
                "scoped_rows": scoped_rows,
                "rules_found": int(len(rules_df)),
                "duration_ms": elapsed_ms,
            },
            user_id=user.user_id,
            role=user.role,
        )

        return {
            "auth": {
                "user_id": user.user_id,
                "username": user.username,
                "role": user.role,
                "scope_column": user.scope_column,
            },
            "source": source_name,
            "parameters": {
                "min_support": min_support,
                "min_confidence": min_confidence,
                "min_lift": min_lift,
                "algorithm": selected_algorithm,
            },
            "diagnostics": diagnostics,
            "summary": summary,
            "rules": rules_df.to_dict(orient="records"),
            "business_recommendations": business_recommendations,
            "graph": graph,
        }
    except DatasetValidationError as ex:
        write_audit_event(
            "analysis_failed_validation",
            {
                "user_id": user.user_id,
                "username": user.username,
                "role": user.role,
                "reason": str(ex),
                "source": file.filename if file else str(DEFAULT_DATASET.name),
            },
            user_id=user.user_id,
            role=user.role,
        )
        raise HTTPException(status_code=400, detail=str(ex)) from ex
    except HTTPException:
        write_audit_event(
            "analysis_failed_http",
            {
                "user_id": user.user_id,
                "username": user.username,
                "role": user.role,
                "source": file.filename if file else str(DEFAULT_DATASET.name),
            },
            user_id=user.user_id,
            role=user.role,
        )
        raise
    except Exception as ex:
        write_audit_event(
            "analysis_failed_unexpected",
            {
                "user_id": user.user_id,
                "username": user.username,
                "role": user.role,
                "reason": str(ex),
                "source": file.filename if file else str(DEFAULT_DATASET.name),
            },
            user_id=user.user_id,
            role=user.role,
        )
        raise HTTPException(status_code=500, detail=f"Analysis failed: {ex}") from ex
