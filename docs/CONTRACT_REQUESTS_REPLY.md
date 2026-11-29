# Reply to frontend/CONTRACT_REQUESTS.md

Both are done (card contract 0.5, `schemas/openapi.json` regenerated, samples refreshed).

## 1. Pathway group on ChartFact - done, plus ordered groups
- `ChartFact.group: string | null` - the fact's group for this card's referral reason, from the pathway's
  `decision_facts`. A fact in several groups gets the first one in pathway order. `null` = in no group: show it
  under "Other chart facts".
- `Card.chart_groups: {group, why, facts}[]` - the groups in display order, each with a one-line `why`
  (e.g. "Coronary CT uses contrast dye, which can harm weak kidneys") to show as the group's subheading.
- Cards made before 0.5 have `chart_groups: []` and `group: null` everywhere: keep `groupChart` as the fallback.

## 2. Starting value of selected_tests - the server seeds it
- A new card's `specialist.selected_tests` starts as the pathway pre-ticks (`tests[].prechecked`). Options are
  never pre-ticked (`selected_options` starts empty).
- An untouched card and "specialist unticked everything" are now different saved states. Always render ticks
  from `specialist.selected_tests`; drop the `state == "new"` workaround.
- Cards already in Postgres were seeded by a data migration (only those still `new` with nothing ticked).

Also new since your requests: `GET /referrals/reasons` (PCP form dropdown), `urgency_note`, `referred_by`,
`requested_specialist`, the `pcp` role and the PCP routes. See `docs/FRONTEND_BRIEF_v2.md`.
