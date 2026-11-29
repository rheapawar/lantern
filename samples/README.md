# Samples (generated - do not edit by hand)

Rebuild: `.venv/bin/python tools/make_samples.py` (no API calls). `tests/test_samples.py` fails when these no longer match the contract.

Real API responses from the in-memory store, dev sign-in, example users (`config/users.yaml`). Training cases only. `days_waiting` / dates are relative to when they were generated.

| Case | Status | Shows | Views |
|---|---|---|---|
| c001 | verified | chest pain, urgent; assigned, tagged, comment + pending suggestion | dr-okafor, dr-haddad, lead-rivera |
| c002 | verified | chest pain, routine; sent as request_info -> waiting_on_pcp | dr-chen |
| c004 | verified | chest pain; the model RAISED urgency above the floor (urgent -> emergent) | lead-rivera |
| c005 | needs_manual_review | model failed the checks twice: code parts only | lead-rivera |
| c009 | verified | palpitations; PCP requested dr-lindqvist, who owns it; edits in progress | dr-lindqvist |
| c017 | verified | heart failure, soon; unassigned | lead-rivera |
| c023 | error | the API failed: code parts only, rerun | lead-rivera |
| c028 | verified | abnormal ECG, emergent floor; advise ER; sent book_visit | dr-lindqvist |

Also: `queue/` (mine / tagged / unassigned / all, state=any), `pcp/` (patients, a finished job, my referrals before and after the specialist's eConsult reply), `views/live__dr-haddad.json` (the PCP-submitted card, referred_by set, sent).
