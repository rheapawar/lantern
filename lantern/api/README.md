# Lantern API

    LANTERN_AUTH=dev LANTERN_RUN=runs/<run_id> .venv/bin/uvicorn lantern.api.app:app --reload
    curl -H "Authorization: Bearer dev:lead-rivera" "localhost:8000/queue?view=all"

Spec for the frontend: `schemas/openapi.json` (regenerate with `python3 tools/export_schemas.py`;
a test fails if it's stale). Docs UI: http://localhost:8000/docs

## Who can do what (the spec for the route bodies you're building)

| | triage lead | owner | tagged | others |
|---|---|---|---|---|
| queue `mine` / `tagged` | yes | yes | yes | yes |
| queue `all`, unassigned pool, assign | yes | | | |
| open card (`GET /cards/{id}`; anyone else gets 403), comment | yes | yes | yes | |
| see tag suggestions on the card | yes | yes | yes | |
| tag / untag | yes | yes | untag self | |
| edit ticks, plan, fit, urgency; send - until sent (`request_info` -> `waiting_on_pcp` stays editable) | | yes | | |
| suggest changes | | | yes | |
| accept / reject suggestions | | yes | | |

On the card: `can_edit` = you are the owner and the state is not `sent`; `can_assign` = you are a triage lead.
`my_relation` is `owner`, `tagged` or `none` (a triage lead who is neither sees `none`). Unknown case id -> 404,
checked before permission.

A referral that names a specialist (`cases/requested_specialists.yaml` -> meta.json -> card) goes straight to
them; everything else lands in the unassigned pool. Send outcomes: `book_visit`, `econsult_answer` (needs plan
text), `redirect` (needs `redirect_to`, a fit id), `request_info` (needs `question`; card stays editable).
Sending needs a confirmed urgency and locks the card.

## Storage: in memory or Postgres

In memory (default) is for tests and frontend work and resets on restart. Postgres keeps everything:

    docker compose up -d                                         # Postgres 16 in Docker, data in a named volume
    .venv/bin/alembic upgrade head                               # create / update the tables
    .venv/bin/python -m lantern.db.import_run runs/<run_id>      # load a run's cards (repeatable; keeps workflow)
    LANTERN_STORE=postgres LANTERN_AUTH=dev .venv/bin/uvicorn lantern.api.app:app --reload

Both stores have the same methods and pass the same route tests (`tests/test_api_routes.py` runs each class on
both; the Postgres runs use a separate `lantern_test` database and skip if Postgres isn't up). Tables:
`lantern/db/models.py`; item-level analysis: the `card_items` view (one row per fact / cited fact / test /
option, derived from the stored cards). Held-out runs and `label.json` never go into the database.

## Sign-in (hosted OIDC provider, e.g. Auth0)

1. In the provider, create an **API** (its identifier is `OIDC_AUDIENCE`) and a **single-page application**
   for the React app (callback/logout URL `http://localhost:5173`).
2. Make the access token carry the user's email (Auth0: a post-login Action adding a namespaced claim such as
   `https://lantern/email`), and set `OIDC_EMAIL_CLAIM` to that claim name.
3. Put the real emails in `config/users.yaml`. Only those can get in; roles come from that file.
4. Run with `LANTERN_AUTH=oidc OIDC_ISSUER=https://<tenant>/ OIDC_AUDIENCE=<api id>`.

Switching provider later = new env vars, no code change. In a hospital this becomes its SSO or a SMART on FHIR
launch (also OAuth 2 / OIDC). `LANTERN_AUTH=dev` refuses to start when `LANTERN_ENV=production`.

## Not built yet
- Route bodies are built (tests: `tests/test_api_routes.py`), except the live demo below. Status codes: unknown card
  or suggestion -> 404, not allowed -> 403, card already sent -> 409, bad input -> 422; checked in that order.
  After sending, only comments and tag/untag still work. Confirming an urgency below the card's red-flag floor
  needs `urgency_note` to send (contract 0.4).
- Real sign-in (`auth.py` TODO) - steps above.
- `POST /referrals` + `GET /referrals/{job}` (live demo) return 501; the shapes are fixed.
- Assignment suggestions (match the card's fit to a subspecialty, then fewest open cards) - later.
