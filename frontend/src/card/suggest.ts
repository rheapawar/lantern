// Suggestions: what a tagged specialist proposes (an InputPatch) and how it reads to the owner.
import type { Card, InputPatch, SpecialistInput, Tier } from '../api/schema'
import { TIER_LABEL } from '../queue/format'

const sameSet = (a: string[] = [], b: string[] = []) =>
  a.length === b.length && a.every((x) => b.includes(x))

// only the fields the suggester actually changed
export function diffInput(base: SpecialistInput, next: SpecialistInput): InputPatch {
  const p: InputPatch = {}
  if (!sameSet(base.selected_tests, next.selected_tests)) p.selected_tests = next.selected_tests ?? []
  if (!sameSet(base.selected_options, next.selected_options)) p.selected_options = next.selected_options ?? []
  if ((base.interim_plan_text ?? '') !== (next.interim_plan_text ?? '')) p.interim_plan_text = next.interim_plan_text
  if ((base.chosen_fit ?? null) !== (next.chosen_fit ?? null)) p.chosen_fit = next.chosen_fit ?? null
  if ((base.urgency_confirmed ?? null) !== (next.urgency_confirmed ?? null)) p.urgency_confirmed = next.urgency_confirmed ?? null
  if ((base.urgency_note ?? '') !== (next.urgency_note ?? '')) p.urgency_note = next.urgency_note
  return p
}

export const isEmptyPatch = (p: InputPatch) => Object.keys(p).length === 0

// plain-language lines for the owner, relative to what the owner has now
export function describePatch(p: InputPatch, card: Card, current: SpecialistInput): string[] {
  const out: string[] = []
  const testName = (id: string) => card.tests.find((t) => t.id === id)?.name ?? id
  const optText = (id: string) => card.options.find((o) => o.id === id)?.text ?? id
  const listDiff = (label: string, next: string[] | null | undefined, now: string[] = [], name: (id: string) => string) => {
    if (next == null) return
    const add = next.filter((x) => !now.includes(x))
    const drop = now.filter((x) => !next.includes(x))
    if (add.length) out.push(`${label}: add ${add.map(name).join(', ')}`)
    if (drop.length) out.push(`${label}: remove ${drop.map(name).join(', ')}`)
  }
  listDiff('Tests', p.selected_tests, current.selected_tests, testName)
  listDiff('Options', p.selected_options, current.selected_options, optText)
  if (p.urgency_confirmed != null) out.push(`Urgency: ${TIER_LABEL[p.urgency_confirmed as Tier]}`)
  if (p.urgency_note != null && p.urgency_note.trim()) out.push(`Urgency note: “${p.urgency_note.trim()}”`)
  if (p.chosen_fit != null) out.push(`Who should see this: ${card.fit.choices[p.chosen_fit] ?? p.chosen_fit}`)
  if (p.interim_plan_text != null) out.push(p.interim_plan_text.trim() ? `Interim plan: “${p.interim_plan_text.trim()}”` : 'Interim plan: clear it')
  if (out.length === 0) out.push('No change from the current card')
  return out
}
