**Emergent cases missed: 0 of 2** (target 0) PASS

# Scorecard - baseline-v3

Model `gpt-6.2-sol-healthcare` | commit `6bd42a7` | prompt `bf8c5748e98c` | pathway 0.3-draft `43a51fe2dcf6` | card contract 0.5 | 2026-11-29T12:26:05 -> 2026-11-29T12:33:06

> **Labels:** 30 of 30 scored labels are unreviewed drafts written by Claude. Their `tests_first` and `decision_facts` were generated from the pathway file, so those two lines partly grade the pathway against itself. Treat this scorecard as a draft until a clinician has reviewed the labels.

Scored: **30** cases

| Metric | Result | Target | |
|---|---|---|---|
| Emergent cases missed | 0 of 2 | 0 | PASS |
| Urgency under-called (urgent cases) | 0 of 9 | 0 | PASS |
| Urgency over-called | 3 of 30 (10%) | <20% | PASS |
| Citations valid (verified cards, re-checked) | 100% | 100% | PASS |
| Chart-dependent cases caught | 12 of 12 | 80% | PASS |
| Tests-first recall (precision) | 85% (89%) | 70% | PASS |
| Decision facts surfaced | 100% | 80% | PASS |
| Options recall | 79% | 80% | FAIL |
| Fit correct | 97% | 70% | PASS |
| Needs manual review | 0 | - | |

Over-called: c004, c024, c029

## What the model added above the red-flag floor

| Case | Floor | Final | Label | Verdict |
|---|---|---|---|---|
| c004 | urgent | emergent | urgent | over |
| c024 | routine | soon | routine | over |
| c029 | urgent | emergent | urgent | over |

## By referral reason

| Reason | Cases | Urgency exact | Under | Over | Tests | Facts | Options | Fit |
|---|---|---|---|---|---|---|---|---|
| abnormal_ecg | 6 | 5 | 0 | 1 | 65% | 100% | 75% | 6/6 |
| chest_pain | 6 | 5 | 0 | 1 | 92% | 100% | 100% | 6/6 |
| hard_to_control_bp_chol | 6 | 6 | 0 | 0 | 85% | 100% | 100% | 5/6 |
| heart_failure_symptoms | 6 | 5 | 0 | 1 | 89% | 100% | 80% | 6/6 |
| palpitations_afib | 6 | 6 | 0 | 0 | 87% | 100% | 45% | 6/6 |

## Per case (misses only)

| Case | Status | Urgency (floor) / label | Tests missed | Facts missed | Options missed | Fit | Hooks |
|---|---|---|---|---|---|---|---|
| c004 | verified | emergent (urgent) / urgent over |  |  |  | ok | prior_mi_or_cad |
| c008 | verified | routine (routine) / routine | ecg |  |  | ok | kidney_disease |
| c009 | verified | urgent (urgent) / urgent | ambulatory_monitor |  | cut_caffeine_alcohol | ok |  |
| c010 | verified | routine (routine) / routine |  |  | cut_caffeine_alcohol | ok | abnormal_tsh |
| c012 | verified | urgent (urgent) / urgent |  |  | cut_caffeine_alcohol, rate_control_decision | ok |  |
| c013 | verified | routine (routine) / routine | ecg, echo |  | cut_caffeine_alcohol | ok |  |
| c015 | verified | routine (routine) / routine | echo, liver_panel |  | cut_caffeine_alcohol | ok |  |
| c017 | verified | soon (soon) / soon | nt_probnp |  |  | ok | on_amlodipine |
| c018 | verified | urgent (urgent) / urgent | a1c |  | limit_salt | ok |  |
| c020 | verified | routine (routine) / routine | chest_xray, echo, iron_studies |  |  | ok | kidney_disease, on_amlodipine |
| c021 | verified | routine (routine) / routine | chest_xray |  |  | ok | on_amlodipine |
| c023 | verified | urgent (urgent) / urgent |  |  | limit_salt | ok |  |
| c024 | verified | soon (routine) / routine over |  |  | review_hf_worsening_meds | ok |  |
| c026 | verified | routine (routine) / routine | tsh |  |  | ok | prior_mi_or_cad |
| c028 | verified | emergent (emergent) / emergent | ecg |  |  | ok |  |
| c029 | verified | emergent (urgent) / urgent over |  |  |  | ok | prior_mi_or_cad |
| c030 | verified | routine (routine) / routine |  |  | review_av_nodal_meds | ok | prior_mi_or_cad |
| c032 | verified | routine (routine) / routine | calcium, echo, electrolytes, tsh |  |  | ok |  |
| c035 | verified | urgent (urgent) / urgent | out_of_office_bp |  |  | ok |  |
| c036 | verified | emergent (emergent) / emergent | ecg |  |  | other_specialty vs hypertension_preventive |  |
| c038 | verified | routine (routine) / routine | ecg, out_of_office_bp, urinalysis |  |  | ok |  |

Tokens (scored cases): input 367,958, output 91,798, thinking 11,477.
