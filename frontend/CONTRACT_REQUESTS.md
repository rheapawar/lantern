# Contract requests

Fields or behaviour the frontend would like from the API. None of these block current work; each
notes what the frontend does in the meantime.

## 1. A pathway group on `ChartFact`

**Ask:** add `group: string` to `ChartFact` (e.g. "History", "Kidney and electrolytes", "Blood pressure",
"Medications"), taken from the pathway, in display order.

**Why:** the brief asks for chart facts grouped. A cardiology chart has ~55 facts, and the pathway
already knows the clinically sensible groups (it uses them for `OptionRow.decision_facts`).

**Meanwhile:** the card groups facts by the FHIR resource type of their newest item (Patient,
referral note, Condition, Observation, Medication*), and puts facts with no items in a collapsed
"Not found in the chart" list. See `src/card/format.ts` `groupChart`.

## 2. Starting value of `SpecialistInput.selected_tests`

**Question:** should a new card's `specialist.selected_tests` start as the pathway pre-ticks
(`tests[].prechecked`), or empty?

**Why:** the brief says pathway pre-ticks are shown ticked. If the server starts the list empty, the
first autosave (step 4) has to decide whether to copy the pre-ticks in, and an untouched card and a
card where the specialist unticked everything look the same.

**Meanwhile:** the read-only card shows pre-ticks while `state == "new"` and the saved selection
otherwise. Preferred fix: the server seeds `selected_tests` with the pre-ticks when it creates the card.
