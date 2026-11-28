# Frontend brief (for the frontend Claude Code agent)

Build the specialist-side web app for Lantern in `frontend/` (Vite + React + TypeScript).
Work ONLY inside `frontend/`. Never edit anything else (lantern/, schemas/, tests/, samples/). If you need a
field or endpoint that doesn't exist, write it in `frontend/CONTRACT_REQUESTS.md` and stop - don't invent it.

## Contract
- API spec: `schemas/openapi.json`. Generate types:
  `npx openapi-typescript ../schemas/openapi.json -o src/api/types.ts`.
  Use only those types. Read `lantern/api/README.md` for who-can-do-what; don't read other Python.
- Data: the real API is mostly unimplemented (returns 501), so build a mock layer (Mock Service Worker)
  serving every endpoint from `samples/cards/*.json`, wrapping each Card in a CardView with workflow defaults.
  Also make mock variants for:
  - status `needs_manual_review` and `error` (all model fields null/empty)
  - a card raised above its floor
  - a sent card
  - a card with tags + comments + a pending suggestion
  - c009 with `requested_specialist: "dr-lindqvist"`, owned by her
  Switch with `VITE_API_MODE=mock|live`; live base URL `http://localhost:8000`.
- Auth: put sign-in behind one module exposing `getToken()`. Dev mode = a user picker sending
  `Authorization: Bearer dev:<user id>` (ids from `config/users.yaml`). Real sign-in (hosted OIDC) comes later
  and must only replace that module.

## Screens
1. **Queue**: tabs mine / tagged / all, plus unassigned for triage leads. Sorted as the API returns.
   Row: tier badge, age/sex, reason, days waiting, one-line summary, engine status chip, owner, tagged people,
   state. Emergent rows pinned at top in red with "Advise ER now".
2. **Card**:
   - Top: the PCP's note in their words; final urgency with floor, who set it, reason, checklist flags;
     the specialist confirms urgency.
   - Left: chart facts grouped; hovering a value shows its source (value, unit, date, how long ago, display, ref).
   - Right: tests (pathway pre-ticks shown ticked; model include/why shown as a suggestion beside it; last
     result), interim options (NEVER pre-ticked; show each option's decision facts with their chart values next
     to it; model "relevant" only highlights), a BLANK interim-plan box the specialist writes, fit choices with
     the model's suggestion and routing notes, hints, missing info, verifier warnings.
   - Collaboration: owner, tags + tag suggestions, comments; tagged users see "suggest changes", owners see
     pending suggestions with accept/reject.
   - Bottom: Send with outcome book_visit / econsult_answer / redirect (pick a fit) / request_info (question).
3. Use `can_edit`, `can_assign`, `my_relation` from CardView to show/hide actions. Never re-derive permissions.

## Rules
- If status isn't `verified`, show a banner and render from the code parts only (floor, flags, tests, chart).
- Never present model text as the decision; the specialist decides and writes the plan.
- Autosave specialist input (debounced PUT). Show 409 (already sent) and 422 messages plainly.
- Send events: queue_viewed, card_opened, card_closed, source_viewed (debounced).
- Readable at laptop width; keyboard reachable; colour is never the only signal for urgency.
- Commit in small steps: scaffold + types + mocks, then queue, then card read-only, then editing,
  then collaboration, then send. Report after each step.
