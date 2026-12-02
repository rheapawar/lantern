// The card is worked through in four steps (sidebar). Each step has its own address, #/cards/<id>/<step>,
// so refresh keeps your place and the browser's back button returns to the step you were on before.
export const STEPS = [
  { id: 'chart', label: 'Chart context', hint: 'Who the patient is and what the chart says' },
  { id: 'tests', label: 'Suggested tests', hint: 'What to do before the visit' },
  { id: 'plan', label: 'Interim plan', hint: 'Options and your plan' },
  { id: 'send', label: 'Who else & send', hint: 'Fit, missing info, team, send' },
] as const

export type StepId = (typeof STEPS)[number]['id']
export const FIRST_STEP: StepId = 'chart'

export function isStep(s: string | undefined | null): s is StepId {
  return STEPS.some((x) => x.id === s)
}

export function stepHref(caseId: string, step: StepId): string {
  return `#/cards/${encodeURIComponent(caseId)}/${step}`
}

export function neighbours(step: StepId): { prev: (typeof STEPS)[number] | null; next: (typeof STEPS)[number] | null } {
  const i = STEPS.findIndex((x) => x.id === step)
  return { prev: i > 0 ? STEPS[i - 1] : null, next: i < STEPS.length - 1 ? STEPS[i + 1] : null }
}
