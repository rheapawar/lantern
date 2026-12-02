// The card is worked through in four steps (sidebar). Each step has its own address, #/cards/<id>/<step>,
// so refresh keeps your place and the browser's back button returns to the step you were on before.
export const STEPS = [
  { id: 'chart', label: 'Chart Context' },
  { id: 'tests', label: 'Suggested Tests' },
  { id: 'plan', label: 'Interim Plan' },
  { id: 'send', label: 'Routing & Send' },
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
