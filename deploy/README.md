# Deploying Lantern (temporary demo, Railway)

One container serves the API and the React app on one address (`Dockerfile`). On start it migrates the database,
loads the demo once (`demo_data/`, training cases only, if the database is empty), then serves on `$PORT`.
Real sign-in only: the image refuses dev sign-in and refuses to start without the OIDC settings.

## What goes into the image
`.dockerignore` is an allow-list: code, config (minus `users.local.yaml`), pathways, prompts, migrations, the
built frontend, committed scorecards (training only) and `demo_data/`. Never: `label.json`, held-out cases,
`selection/`, `output/`, `runs/`, `.env`, real emails. `tests/test_demo_data.py` checks this.
Rebuild `demo_data/` after a new baseline: `.venv/bin/python tools/export_demo_data.py runs/<run>`.

## Before the first deploy
Commit and push everything to the branch Railway will build (`db-postgres` until the checkpoint, then `main`).
Try the image locally first if anything changed (see "Local trial").

## Railway (once)
1. railway.com -> New Project -> **Deploy from GitHub repo** -> `rheapawar/lantern`.
   Service -> Settings -> Source: branch `db-postgres` (switch to `main` after the checkpoint merge).
   It finds the `Dockerfile` by itself.
2. In the project: **+ New -> Database -> PostgreSQL**.
3. Lantern service -> **Variables** (Raw Editor is easiest):

   | Variable | Value |
   |---|---|
   | `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` (a reference to the database above) |
   | `OPENAI_API_KEY` | your key (secret) |
   | `OIDC_ISSUER` | `https://<tenant>.us.auth0.com/` (same as local `.env`) |
   | `OIDC_AUDIENCE` | the Auth0 API identifier (same as local `.env`) |
   | `OIDC_EMAIL_CLAIM` | `https://lantern/email` |
   | `LANTERN_USERS_YAML` | the whole contents of `config/users.local.yaml` (who may sign in, and their roles) |
   | `VITE_OIDC_DOMAIN` | `<tenant>.us.auth0.com` (no `https://`) - used at build time |
   | `VITE_OIDC_CLIENT_ID` | the Auth0 single-page app's Client ID - build time |
   | `VITE_OIDC_AUDIENCE` | same as `OIDC_AUDIENCE` - build time |

4. Service -> Settings -> Networking -> **Generate Domain** -> e.g. `https://lantern-production.up.railway.app`.
   Optional: Settings -> Deploy -> Healthcheck Path `/health`.
5. Auth0 -> Applications -> your app -> Settings: add that address (no trailing slash) to Allowed Callback URLs,
   Allowed Logout URLs and Allowed Web Origins -> Save.
6. Open the address and sign in. `https://<address>/health` should say `{"ok":true,...,"db":"ok"}`.

Every push to the chosen branch redeploys. The demo data is loaded only on the very first start; to reset the
demo on Railway: service -> ... -> **Shell** (or `railway run`) -> `python tools/demo_reset.py runs/baseline-v4 --yes`.

## Local trial (same image, your local Postgres, a throwaway database)
    docker build -t lantern:local --build-arg VITE_OIDC_DOMAIN=... --build-arg VITE_OIDC_CLIENT_ID=... \
        --build-arg VITE_OIDC_AUDIENCE=... .
    docker run --rm --network host -e PORT=8090 -e DATABASE_URL=postgresql://lantern:...@127.0.0.1:5432/lantern_deploy \
        -e OPENAI_API_KEY=... -e LANTERN_ENV=development -e LANTERN_AUTH=dev lantern:local
    .venv/bin/python tools/smoke_live.py --base http://localhost:8090

## Taking it down
Railway -> project -> Settings -> **Delete Project** (removes the app and its database). Then remove the address
from the three Auth0 URL lists.
