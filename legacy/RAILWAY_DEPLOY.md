# Railway Quick Deploy

This repository is configured for the fastest Railway setup using 2 services from the same GitHub repo:

- Backend service (FastAPI): root directory `backend`
- Frontend service (Vite preview): root directory `frontend`

## 1) Create Project and Services

1. Open Railway and create a new project from GitHub repo.
2. Add service `backend` from this repo with root directory `backend`.
3. Add service `frontend` from this repo with root directory `frontend`.
4. Add PostgreSQL service in the same Railway project.

## 2) Configure Backend Variables

Set these env vars on the `backend` service:

- `APP_ENV=production`
- `APP_DB_BACKEND=postgres`
- `APP_POSTGRES_DATABASE_URL=${{Postgres.DATABASE_URL}}`
- `APP_JWT_SECRET=<generate-a-strong-random-secret>`
- `APP_ALLOWED_ORIGINS=https://<your-frontend-domain>`
- `APP_AUTH_COOKIE_SECURE=true`
- `APP_AUTH_COOKIE_SAMESITE=none`

Optional Google OAuth vars:

- `APP_GOOGLE_OAUTH_CLIENT_ID=<google-client-id>`
- `APP_GOOGLE_OAUTH_ALLOWED_DOMAINS=<comma-separated-domains>`
- `APP_GOOGLE_OAUTH_DEFAULT_ROLE=analyst`

## 3) Configure Frontend Variables

Set these env vars on the `frontend` service:

- `VITE_API_BASE_URL=https://<your-backend-domain>`

## 4) Redeploy Order

1. Deploy backend.
2. Copy backend public domain.
3. Set `VITE_API_BASE_URL` in frontend.
4. Deploy frontend.
5. Copy frontend public domain to backend `APP_ALLOWED_ORIGINS` and redeploy backend.

## 5) Health Check

- Backend health endpoint: `https://<your-backend-domain>/api/health`

If backend health returns 200 and frontend loads, deployment is complete.
