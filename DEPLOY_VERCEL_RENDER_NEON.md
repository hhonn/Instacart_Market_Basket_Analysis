# Deploy Fast And Free (No CLI): Vercel + Render + Neon

This guide deploys:

- Frontend on Vercel (free)
- Backend on Render (free web service)
- PostgreSQL on Neon (free)

## 1) Create Neon Database

1. Sign in to Neon and create a project.
2. Copy the pooled connection string from Neon dashboard.
3. Keep it for Render variable `APP_POSTGRES_DATABASE_URL`.

## 2) Deploy Backend On Render

1. Open Render and create a new Web Service from GitHub.
2. Select repository `hhonn/Instacart_Market_Basket_Analysis`.
3. Set root directory to `backend`.
4. Build command:

   `pip install -r requirements.txt`

5. Start command:

   `uvicorn app.main:app --host 0.0.0.0 --port $PORT`

6. Add environment variables:

- `APP_ENV=production`
- `APP_DB_BACKEND=postgres`
- `APP_POSTGRES_DATABASE_URL=<neon-connection-string>`
- `APP_JWT_SECRET=<strong-random-secret>`
- `APP_AUTH_COOKIE_SECURE=true`
- `APP_AUTH_COOKIE_SAMESITE=none`
- `APP_ALLOWED_ORIGINS=https://<your-frontend-domain>` (set after Vercel deploy)

7. Deploy and copy backend domain:

- `https://<your-backend>.onrender.com`

## 3) Deploy Frontend On Vercel

1. Open Vercel and import the same GitHub repository.
2. Set root directory to `frontend`.
3. Add environment variable:

- `VITE_API_BASE_URL=https://<your-backend>.onrender.com`

4. Deploy and copy frontend domain:

- `https://<your-frontend>.vercel.app`

## 4) Final CORS Update

1. Return to Render backend variables.
2. Set:

- `APP_ALLOWED_ORIGINS=https://<your-frontend>.vercel.app`

3. Redeploy backend.

## 5) Validation

1. Backend health:

- `https://<your-backend>.onrender.com/api/health`

2. Open frontend URL and test login + analysis.

## Notes

- Render free service may sleep after inactivity.
- First request after sleep can take some time.
- Backend initializes schema automatically on startup for PostgreSQL.
