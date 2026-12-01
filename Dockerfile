# Lantern: one container serving the API and the built React app on one address.
# Build context is filtered by .dockerignore (an allow-list): no labels, nothing held out, no .env, no real emails.

# --- 1) the frontend --------------------------------------------------------------------------------------
FROM node:24-slim AS web
WORKDIR /app
COPY schemas/ schemas/
# the internal page reads the committed scorecards at build time (training cases only; tests/test_demo_data.py)
COPY scorecards/ scorecards/
COPY frontend/package.json frontend/package-lock.json frontend/
RUN cd frontend && npm ci
COPY frontend/ frontend/
# per-tenant sign-in settings, baked into the build (not secrets; Railway passes service variables as build args)
ARG VITE_OIDC_DOMAIN
ARG VITE_OIDC_CLIENT_ID
ARG VITE_OIDC_AUDIENCE
RUN test -n "$VITE_OIDC_DOMAIN" && test -n "$VITE_OIDC_CLIENT_ID" && test -n "$VITE_OIDC_AUDIENCE" \
    || (echo "set VITE_OIDC_DOMAIN, VITE_OIDC_CLIENT_ID and VITE_OIDC_AUDIENCE" && exit 1)
RUN cd frontend && npm run build

# --- 2) the API -------------------------------------------------------------------------------------------
FROM python:3.12-slim
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    LANTERN_ENV=production LANTERN_AUTH=oidc LANTERN_STORE=postgres LANTERN_STATIC=/app/static
# the commit this image was built from, stamped on every card it makes (Railway also sets RAILWAY_GIT_COMMIT_SHA)
ARG LANTERN_GIT_COMMIT=
ENV LANTERN_GIT_COMMIT=$LANTERN_GIT_COMMIT
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY lantern/ lantern/
COPY config/ config/
COPY pathways/ pathways/
COPY prompts/ prompts/
COPY migrations/ migrations/
COPY alembic.ini .
COPY tools/demo_reset.py tools/
COPY deploy/start.sh deploy/
# demo_data mirrors the repo layout the app reads: training cases only, cards only
COPY demo_data/cases/ cases/
COPY demo_data/runs/ runs/
COPY --from=web /app/frontend/dist/ static/
RUN useradd --create-home lantern && chown -R lantern /app
USER lantern
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s CMD python -c \
    "import os,urllib.request; urllib.request.urlopen(f'http://127.0.0.1:{os.environ.get(\"PORT\",\"8000\")}/health')"
CMD ["sh", "deploy/start.sh"]
