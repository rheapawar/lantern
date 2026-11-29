# Lantern API

    LANTERN_AUTH=dev LANTERN_RUN=runs/<run_id> .venv/bin/uvicorn lantern.api.app:app --reload
    curl -H "Authorization: Bearer dev:lead-rivera" "localhost:8000/queue?view=all"

Spec for the frontend: `schemas/openapi.json` (regenerate with `python3 tools/export_schemas.py`;
a test fails if it's stale). Docs UI: http://localhost:8000/docs

## Who can do what (the spec for the route bodies you're building)

| | triage lead | owner | tagged | other specialists | PCP |
|---|---|---|---|---|---|
| queue `mine` / `tagged` | yes | yes | yes | yes | |
| queue `all`, unassigned pool, assign | yes | | | | |
| open card (`GET /cards/{id}`; anyone else gets 403), comment | yes | yes | yes | | |
| see tag suggestions on the card | yes | yes | yes | | |
| tag / untag | yes | yes | untag self | | |
| edit ticks, plan, fit, urgency; send - until sent (`request_info` -> `waiting_on_pcp` stays editable) | | yes | | | |
| suggest changes | | | yes | | |
| accept / reject suggestions | | yes | | | |
| demo patients (`GET /referrals/patients`) | yes | | | | yes |
| submit a referral (`POST /referrals`) | | | | | yes |
| referral job status (`GET /referrals/{job}`) | yes | | | | own only |
| my referrals + the specialist's reply (`GET /referrals/mine`) | | | | | own only |

On the card: `can_edit` = you are the owner and the state is not `sent`; `can_assign` = you are a triage lead.
`my_relation` is `owner`, `tagged` or `none` (a triage lead who is neither sees `none`). Unknown case id -> 404,
checked before permission.

A referral that names a specialist (`cases/requested_specialists.yaml` -> meta.json -> card) goes straight to
them; everything else lands in the unassigned pool. Send outcomes: `book_visit`, `econsult_answer` (needs plan
text), `redirect` (needs `redirect_to`, a fit id), `request_info` (needs `question`; card stays editable).
Sending needs a confirmed urgency and locks the card.

## The PCP side (a thin stand-in for the EHR)

In the real product a PCP never opens Lantern: they place a referral order in the EHR, which sends it to Lantern
(e.g. a FHIR ServiceRequest via SMART on FHIR / CDS Hooks), and the reply comes back to their inbox. For the demo,
PCP users (`role: pcp` in `config/users.yaml`) stand in for that:
`GET /referrals/patients` -> `POST /referrals` (note + reason, optional requested specialist) -> poll
`GET /referrals/{job}` -> the card appears in the specialists' queue -> `GET /referrals/mine` shows the reply.
Demo patients are the training cases' patients only (charts already cut at a date; held-out patients can't be
picked). Jobs run in the API process (`lantern/api/worker.py`, 2 at a time, 429 past 10 queued); a restart marks
unfinished jobs failed. PCPs can't see the queue or open specialist cards, and can't be assigned or tagged.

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
3. Put the real people in **`config/users.local.yaml`** (gitignored; same format and ids as `config/users.yaml`).
   Lantern uses it automatically when it exists, so real emails never go into git. Only listed emails get in;
   roles come from that file, never from the token.
4. Put the settings in `.env` (the API reads it at startup; see `.env.example`):

       LANTERN_AUTH=oidc
       OIDC_ISSUER=https://<tenant>.us.auth0.com/
       OIDC_AUDIENCE=<the API identifier from step 1>
       OIDC_EMAIL_CLAIM=https://lantern/email

   Then just start the API: `LANTERN_STORE=postgres .venv/bin/uvicorn lantern.api.app:app --reload`.
   A missing setting stops it at startup with a message. For local work without signing in, override on the
   command line: `LANTERN_AUTH=dev ...uvicorn ...` (a variable set on the command line wins over `.env`).

Checking the setup without a frontend: in Auth0, APIs -> your API -> **Test** gives a machine token; calling
`/me` with it should answer **401 "token has no '...email' claim"** (machine tokens have no email) - that message
means signature, issuer and audience all passed. Other 401 messages name the setting to fix.

What the API checks (`lantern/api/auth.py`): signature against the provider's published keys (found via
`<issuer>/.well-known/openid-configuration`, cached), issuer, audience, expiry (60 s leeway), RS256 only; then
email -> user list. Missing claim -> 401; signed in but not on the list -> 403.

Switching provider later = new env vars, no code change. In a hospital this becomes its SSO or a SMART on FHIR
launch (also OAuth 2 / OIDC). `LANTERN_AUTH=dev` refuses to start when `LANTERN_ENV=production`.

## Not built yet
- Route bodies are all built (tests: `tests/test_api_routes.py`). Status codes: unknown card
  or suggestion -> 404, not allowed -> 403, card already sent -> 409, bad input -> 422; checked in that order.
  After sending, only comments and tag/untag still work. Confirming an urgency below the card's red-flag floor
  needs `urgency_note` to send (contract 0.4).
- The frontend's login screen (the API side of sign-in is built and tested).
- Assignment suggestions (match the card's fit to a subspecialty, then fewest open cards) - later.
