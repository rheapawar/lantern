# Frontend brief v2 (for the frontend Claude Code agent)

This replaces `frontend/FRONTEND_BRIEF.md`. You've already built the scaffold (types, dev auth, MSW mocks) and the
queue. Since then the backend was finished. This brief says what changed and what to build next.

## What changed since v1
- **Every API route the screens use is built** and works against an in-memory store or Postgres. Only the two
  "live demo" routes from v1 changed shape (see PCP app below). Prefer `VITE_API_MODE=live` from now on; keep
  mocks for states that are awkward to reproduce. Not built yet on the backend: tag suggestions (the card
  always returns `tag_suggestions: []` - show the section empty), and a PCP replying to `request_info`.
- **Card contract is now 0.6** (`lantern/card.py`, `schemas/openapi.json`):
  - `Card.chart_groups` (ordered `{group, why, facts}`) and `ChartFact.group` - pathway groups for this referral
    reason (your contract request 1). `group: null` = in no group.
  - `SpecialistInput.urgency_note` - required to SEND when `urgency_confirmed` is below `card.urgency.floor`.
  - `Card.requested_specialist` - the PCP asked for this user id; they own the card from the start.
  - New cards start with `specialist.selected_tests` = the pathway pre-ticks (your contract request 2).
  - 0.6: `TestRow.missing_parts` - a multi-part test (electrolytes, CBC, liver panel, iron studies) counts as done
    only when every part has a recent result; otherwise `status` is `not_done`/`out_of_date` and this lists
    what's missing, e.g. `"magnesium: never measured"`. Empty for single-result tests.
- **Workflow additions** (`lantern/api/models.py`): `referred_by` on `CardView` and `QueueRow` (the PCP who
  submitted it; null for imported cases); a third role `pcp`; referral/job/patient/reply shapes.
- **Real sign-in exists on the API side** (hosted OIDC; the project uses Auth0).
- **Samples are regenerated** for contract 0.5 and now include real API responses for every state (see below).

## Step 0 - get the new contract (do this first)
Rhea merges `db-postgres` into `frontend` before giving you this brief. Then, inside `frontend/`:
1. Regenerate types: `npx openapi-typescript ../schemas/openapi.json -o src/api/types.ts` (or your existing
   script). Fix what no longer compiles; that is exactly the contract change.
2. Update the mocks to the new samples (layout below). Prefer serving the recorded API responses in
   `samples/views/`, `samples/queue/`, `samples/pcp/` over hand-wrapping cards; keep hand-made variants only
   for states the samples don't cover.
3. Remove the `state == "new"` pre-tick workaround: always show `specialist.selected_tests`.
4. Update `DEV_USERS` to every user in `config/users.yaml`, including the PCPs (`pcp-nguyen`, `pcp-adeyemi`).
   There may also be a gitignored `config/users.local.yaml` with real emails - never read or copy it.

## Ground rules (unchanged)
Work ONLY inside `frontend/`. Never edit `lantern/`, `schemas/`, `samples/`, `tests/`, `config/`,
`pathways/`, `docs/`. If you need a field or endpoint that doesn't exist, add it to
`frontend/CONTRACT_REQUESTS.md` and keep going with a stand-in. Don't invent API fields. Use only the generated
types. Read `lantern/api/README.md` for who can do what (permission table + status codes); don't read other
Python. Never re-derive permissions: use `can_edit`, `can_assign`, `my_relation` from `CardView`.

## Running the real API locally
```bash
cd <repo root>
docker compose up -d                                         # Postgres 16
.venv/bin/alembic upgrade head                               # tables
.venv/bin/python -m lantern.db.import_run runs/baseline-openai-v1   # 30 cards (if not already imported)
LANTERN_STORE=postgres LANTERN_AUTH=dev .venv/bin/uvicorn lantern.api.app:app --reload   # :8000
```
CORS allows `http://localhost:5173`. Docs UI: http://localhost:8000/docs. Without Postgres, drop
`LANTERN_STORE=postgres` (in-memory, empty unless `LANTERN_RUN=runs/<run_id>`).

## Status codes (checked in this order) - show the API's `detail` text plainly
- 401: not signed in / token bad or expired - send the user to sign in again.
- 403: not allowed (and, with real sign-in, "signed in but not on Lantern's user list").
- 404: no such card / suggestion / job.
- 409: the card was sent; it's locked (only comments and tag/untag still work).
- 422: bad input (e.g. a test id not on this card, below-floor urgency without a note, `econsult_answer` without
  plan text, a PCP named as requested specialist).
- 429: too many referrals being processed (PCP form).

## Sign-in: one module, two modes
Keep everything behind `src/auth` and `getToken()`; nothing else knows how sign-in works.
- `VITE_AUTH_MODE=dev` (default): your current user picker -> `Authorization: Bearer dev:<user id>`.
- `VITE_AUTH_MODE=oidc`: Auth0's single-page-app SDK (`@auth0/auth0-react`). Config from Vite env, kept in
  `frontend/.env.local` (gitignored, never committed): `VITE_OIDC_DOMAIN`, `VITE_OIDC_CLIENT_ID`,
  `VITE_OIDC_AUDIENCE` (must equal the API's `OIDC_AUDIENCE`). Redirect/logout URL `http://localhost:5173`.
  `getToken()` = `getAccessTokenSilently()`. The API reads the email from the access token and maps it to a
  user; roles come from the API (`GET /me`), never from the token.
- After sign-in, call `GET /me`: `role == "pcp"` -> the PCP app; otherwise the specialist app.

## Specialist app
1. **Queue** (built - update): tabs mine / tagged, plus all + unassigned for triage leads (others get 403 there,
   so don't show those tabs). New row fields: `referred_by`, `status`. Emergent rows pinned in red with
   "Advise ER now" from `advise_er` (not from any model text). PCPs never see the queue.
2. **Card**:
   - Top: the PCP's note in their words; `referred_by` if set; final urgency with floor, `set_by`, reason,
     checklist flags. `urgency.reason` explains WHY (the model is not allowed to write instructions); the
     ER banner comes only from `advise_er`. The specialist confirms urgency; if the confirmed tier is below the
     floor, show an `urgency_note` box ("why below the red-flag floor?") - sending without it is a 422.
   - Left: chart facts in `chart_groups` order, the group's `why` as a one-line subheading; facts with
     `group: null` under "Other chart facts"; `found: false` collapsed as "Not in the chart". Hover/focus a value
     -> its source (value, unit, date, how long ago, display, ref) and send `source_viewed`. Cards without
     `chart_groups` (older runs) fall back to your current grouping.
   - Right: tests (ticked = `specialist.selected_tests`; model include/why shown as a suggestion beside each;
     last result with "how long ago"; when `missing_parts` isn't empty, show it under the status, e.g.
     "Potassium 14 days ago - magnesium never measured", so "not done" next to a recent result makes sense),
     interim options (NEVER pre-ticked; each option's decision facts with their
     chart values; model `relevant` only highlights), a BLANK interim-plan box, fit choices with the model's
     suggestion and routing notes, hints, missing info, verifier warnings.
   - Collaboration: owner, tags + tag suggestions (empty list for now), comments; tagged users see "suggest
     changes"; owners see pending suggestions with accept/reject. Tag pickers use `GET /specialists`
     (clinicians only - PCPs can't be tagged or assigned).
   - Bottom: Send - `book_visit` / `econsult_answer` (needs plan text) / `redirect` (pick one of the card's fit
     choices) / `request_info` (question). `request_info` -> `waiting_on_pcp`, still editable and can be sent
     again; anything else locks the card (`can_edit` false).
3. If `status` isn't `verified`, show a banner and render from the code parts only (floor, flags, tests,
   chart). Never present model text as the decision; the specialist decides and writes the plan.

## PCP app (thin stand-in for the EHR)
In the real product the PCP never opens Lantern; this is a demo stand-in. Keep it plain.
- **New referral**: pick a patient (`GET /referrals/patients`: age, sex, conditions, the chart's cutoff date),
  a reason (`GET /referrals/reasons` dropdown), optionally a specialist (`GET /specialists`), write the note
  (20-4000 chars). `POST /referrals` -> 202 with a job; poll `GET /referrals/{job_id}` every ~2 s until `done`
  (then "Sent to cardiology") or `failed` (show `error`). Show 429 plainly. Mention the chart is synthetic.
- **My referrals** (`GET /referrals/mine`): state, who's handling it, and the reply once sent - outcome,
  confirmed urgency, plan text, tests requested (names), options chosen, question (request_info), message.
  A `request_info` reply carries only the question, message and urgency: plan text, tests and options are
  empty (the card is still a draft), so show just the question there.
- A PCP never sees specialist cards (403) - don't link to them.

## Internal page (last)
Labels next to Lantern's output, per case, from the committed scorecards: `import.meta.glob` on
`../scorecards/*.json` (each has per-case rows with expected vs got). Training cases only - held-out results are
never in the repo; don't look for them.

## Samples (`samples/README.md` lists which shows what)
- `samples/cards/*.json` - Cards (contract 0.5): verified, raised above floor (c004), needs_manual_review
  (c005), error (c023), requested specialist (c009), emergent sent (c028), waiting_on_pcp (c002).
- `samples/views/<case>__<user>.json` - `GET /cards/{id}` as that user (owner / tagged / lead see different
  `can_*`), incl. `live__dr-haddad.json` (PCP-submitted, `referred_by` set, sent).
- `samples/queue/<view>__<user>.json`, `samples/pcp/*.json` (patients, a finished job, my referrals before/after
  the reply).
They are regenerated by the backend (`tools/make_samples.py`); don't edit them.

## Rules (unchanged, plus two)
- Autosave specialist input (debounced PUT); show 409/422 plainly.
- Events: `queue_viewed`, `card_opened`, `card_closed`, `source_viewed` (debounced).
- Readable at laptop width; keyboard reachable; colour is never the only signal for urgency.
- New: no `localStorage` for anything but UI conveniences (the API is the record).
- New: never show raw tokens or emails in the UI beyond the signed-in user's own name.

## Order (commit after each, report after each)
0. Merge + types + samples/mocks refresh (above)  ->  1. Auth switch (dev | oidc) + role routing  ->
2. Queue updates  ->  3. Card read-only (groups, sources)  ->  4. Editing (ticks, plan, fit, urgency + note,
autosave)  ->  5. Collaboration  ->  6. Send  ->  7. PCP app  ->  8. Internal page.
