# Contract requests

Fields or behaviour the frontend would like from the API. Each notes what the frontend does meanwhile.

## Resolved in contract 0.5 (see docs/CONTRACT_REQUESTS_REPLY.md)

1. **Pathway group on `ChartFact`** - done: `ChartFact.group` and ordered `Card.chart_groups` (`{group, why, facts}`).
   The card will render in `chart_groups` order (brief v2 step 3); `groupChart` stays as the fallback for
   cards made before 0.5 (`chart_groups: []`).
2. **Starting value of `selected_tests`** - done: the server seeds new cards with the pathway pre-ticks.
   The frontend's `state == "new"` workaround is removed; ticks always come from `specialist.selected_tests`.

## Open

None.
