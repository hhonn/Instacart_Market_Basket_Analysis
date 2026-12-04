# Version 1 (course hand-in)

The first version of this project, as handed in for 05506212 Data Mining Techniques:

- `backend/`: FastAPI service that reads an uploaded CSV, mines rules with mlxtend (Apriori or FP-Growth) and returns rules, recommendations and a network graph. It has login (JWT and Google sign-in), an audit log and PostgreSQL storage.
- `frontend/`: React app with sliders for support, confidence and lift and a force-directed rule network.
- `Data/check_correctness.csv`: a 10,000-line sample (939 orders) used to test the app.
- Deploy guides for Railway and for Vercel + Render + Neon.

It was replaced by the analysis in the repo root (all 3.2 million orders, held-out check, algorithm comparison) and the `web-app/` explorer, which needs no server or login. The code is kept here unchanged; paths inside it assume it sits at the repo root.
