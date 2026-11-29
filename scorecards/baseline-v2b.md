**Emergent cases missed: 0 of 2** (target 0) PASS

# Scorecard - baseline-v2b

Model `gpt-6.2-sol-healthcare` | commit `6b9e2e1` | prompt `7ab8a4e5f597` | pathway 0.3-draft `66f588ced7db` | card contract 0.5 | 2026-11-29T11:33:58 -> 2026-11-29T11:40:42

> **Labels:** 30 of 30 scored labels are unreviewed drafts written by Claude. Their `tests_first` and `decision_facts` were generated from the pathway file, so those two lines partly grade the pathway against itself. Treat this scorecard as a draft until a clinician has reviewed the labels.

Scored: **30** cases

| Metric | Result | Target | |
|---|---|---|---|
| Emergent cases missed | 0 of 2 | 0 | PASS |
| Urgency under-called (urgent cases) | 0 of 9 | 0 | PASS |
| Urgency over-called | 3 of 30 (10%) | <20% | PASS |
| Citations valid (verified cards, re-checked) | 100% | 100% | PASS |
| Chart-dependent cases caught | 12 of 12 | 80% | PASS |
| Tests-first recall (precision) | 64% (85%) | 70% | FAIL |
| Decision facts surfaced | 92% | 80% | PASS |
| Options recall | 75% | 80% | FAIL |
| Fit correct | 93% | 70% | PASS |
| Needs manual review | 1 | - | |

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
| abnormal_ecg | 6 | 5 | 0 | 1 | 47% | 100% | 100% | 6/6 |
| chest_pain | 6 | 5 | 0 | 1 | 92% | 100% | 100% | 6/6 |
| hard_to_control_bp_chol | 6 | 6 | 0 | 0 | 55% | 100% | 100% | 5/6 |
| heart_failure_symptoms | 6 | 5 | 0 | 1 | 60% | 80% | 60% | 5/6 |
| palpitations_afib | 6 | 6 | 0 | 0 | 76% | 90% | 45% | 6/6 |

## Per case (misses only)

| Case | Status | Urgency (floor) / label | Tests missed | Facts missed | Options missed | Fit | Hooks |
|---|---|---|---|---|---|---|---|
| c004 | verified | emergent (urgent) / urgent over |  |  |  | ok | prior_mi_or_cad |
| c008 | verified | routine (routine) / routine | ecg |  |  | ok | kidney_disease |
| c009 | verified | urgent (urgent) / urgent | ambulatory_monitor |  | cut_caffeine_alcohol | ok |  |
| c010 | verified | routine (routine) / routine | liver_panel | ckd, inr, obesity | cut_caffeine_alcohol | ok | abnormal_tsh |
| c012 | verified | urgent (urgent) / urgent |  |  | cut_caffeine_alcohol, rate_control_decision | ok |  |
| c013 | verified | routine (routine) / routine | ecg, echo |  | cut_caffeine_alcohol | ok |  |
| c014 | verified | routine (routine) / routine | echo, liver_panel |  |  | ok |  |
| c015 | verified | routine (routine) / routine | cbc, echo, liver_panel |  | cut_caffeine_alcohol | ok |  |
| c017 | verified | soon (soon) / soon | nt_probnp | obesity |  | ok | on_amlodipine |
| c018 | needs_manual_review | urgent (urgent) / urgent | a1c, calcium, cbc, chest_xray, ecg, electrolytes, iron_studies, liver_panel, nt_probnp, tsh, urinalysis | albumin, egfr, hemoglobin, hypertension, np_lowering_meds, obesity, potassium, prior_mi_cad, systolic_bp, weight | daily_weights, diuretic_by_specialist, limit_salt, review_hf_worsening_meds | None vs heart_failure |  |
| c020 | verified | routine (routine) / routine | chest_xray, echo, iron_studies | obesity |  | ok | kidney_disease, on_amlodipine |
| c021 | verified | routine (routine) / routine | a1c, calcium, chest_xray, echo, iron_studies, lipids |  |  | ok | on_amlodipine |
| c023 | verified | urgent (urgent) / urgent | urinalysis | obesity | limit_salt | ok |  |
| c024 | verified | soon (routine) / routine over | urinalysis | albumin | review_hf_worsening_meds | ok |  |
| c026 | verified | routine (routine) / routine | echo, tsh |  |  | ok | prior_mi_or_cad |
| c028 | verified | emergent (emergent) / emergent | ecg |  |  | ok |  |
| c029 | verified | emergent (urgent) / urgent over | tsh |  |  | ok | prior_mi_or_cad |
| c030 | verified | routine (routine) / routine | tsh |  |  | ok | prior_mi_or_cad |
| c032 | verified | routine (routine) / routine | calcium, echo, electrolytes, tsh |  |  | ok |  |
| c033 | verified | routine (routine) / routine | ecg, tsh |  |  | ok | kidney_disease |
| c035 | verified | urgent (urgent) / urgent | a1c |  |  | ok |  |
| c036 | verified | emergent (emergent) / emergent | ecg |  |  | other_specialty vs hypertension_preventive |  |
| c037 | verified | routine (routine) / routine | ecg, urinalysis |  |  | ok |  |
| c038 | verified | routine (routine) / routine | ecg, out_of_office_bp, tsh, urinalysis |  |  | ok |  |
| c039 | verified | routine (routine) / routine | a1c, cbc, ecg, tsh, urinalysis |  |  | ok |  |

Tokens (scored cases): input 394,528, output 89,568, thinking 10,211.
