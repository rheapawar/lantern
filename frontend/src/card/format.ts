// Display helpers for the card screen. Pure functions; no permission or clinical logic.
import type { ChartFact, ChartItem, TestRow } from '../api/schema'

// UCUM codes as people write them: mm[Hg] -> mmHg, mL/min/{1.73_m2} -> mL/min/1.73 m², kg/m2 -> kg/m².
// Display only; the raw unit stays in the data.
export function prettyUnit(unit: string): string {
  return unit
    .replace(/\[([^\]]+)\]/g, '$1')
    .replace(/\{([^}]+)\}/g, '$1')
    .replace(/_/g, ' ')
    .replace(/m2\b/g, 'm²')
}

export function formatValue(value: unknown, unit?: string | null): string {
  if (value === null || value === undefined || value === '') return '—'
  const v = typeof value === 'object' ? JSON.stringify(value) : String(value)
  return unit ? `${v} ${prettyUnit(unit)}` : v
}

export function agoLabel(days?: number | null): string | null {
  if (days === null || days === undefined) return null
  if (days <= 0) return 'today'
  if (days === 1) return '1 day ago'
  if (days < 60) return `${days} days ago`
  const months = Math.round(days / 30.4)
  if (months < 24) return `${months} months ago`
  return `${Math.round(days / 365)} years ago`
}

// Multi-part tests (contract 0.6). "magnesium: never measured" -> "magnesium never measured".
export function missingPart(s: string): string {
  return s.replace(/^([^:]+):\s*/, '$1 ')
}

// the part a multi-part test's last result belongs to: "Potassium [Moles/volume] in Blood" -> "Potassium"
export function partName(display?: string | null): string | null {
  const name = display?.split(' [')[0]?.trim()
  return name ? name : null
}

export const TEST_STATUS_LABEL: Record<TestRow['status'], string> = {
  done: 'Done, in date',
  out_of_date: 'Out of date',
  not_done: 'Not done',
  not_recorded_in_source: 'Not recorded in source',
}

// Grouping by where the value came from. The spec has no pathway group on ChartFact yet
// (see CONTRACT_REQUESTS.md); this uses only the FHIR resource type of each fact's newest item.
export interface ChartGroup {
  id: string
  label: string
  facts: ChartFact[]
}

const GROUPS: { id: string; label: string }[] = [
  { id: 'patient', label: 'Patient' },
  { id: 'note', label: 'From the referral note' },
  { id: 'conditions', label: 'Conditions' },
  { id: 'observations', label: 'Labs, vitals and observations' },
  { id: 'medications', label: 'Medications' },
  { id: 'other', label: 'Other records' },
]

function groupOf(item: ChartItem): string {
  if (item.from_note) return 'note'
  const type = item.ref.split('/')[0]
  if (type === 'Patient') return 'patient'
  if (type === 'Condition') return 'conditions'
  if (type === 'Observation') return 'observations'
  if (type.startsWith('Medication')) return 'medications'
  return 'other'
}

export function groupChart(chart: ChartFact[]): { groups: ChartGroup[]; notFound: ChartFact[] } {
  const by = new Map<string, ChartFact[]>()
  const notFound: ChartFact[] = []
  for (const f of chart) {
    const first = f.items?.[0]
    if (!first) {
      notFound.push(f)
      continue
    }
    const g = groupOf(first)
    by.set(g, [...(by.get(g) ?? []), f])
  }
  const groups = GROUPS.filter((g) => by.has(g.id)).map((g) => ({ ...g, facts: by.get(g.id)! }))
  return { groups, notFound }
}

// Contract 0.5: the pathway's groups for this referral reason, in display order, each with a one-line why.
// Facts with group: null go under "Other chart facts". Returns null for older cards (chart_groups: []),
// which fall back to groupChart above.
export interface PathwayGroup {
  group: string
  why: string | null
  found: ChartFact[]
  missing: ChartFact[]
}

export function pathwayGroups(
  chart: ChartFact[],
  chartGroups: { group: string; why?: string | null; facts: string[] }[] | undefined,
): { groups: PathwayGroup[]; other: { found: ChartFact[]; missing: ChartFact[] } } | null {
  if (!chartGroups || chartGroups.length === 0) return null
  const split = (facts: ChartFact[]) => ({
    found: facts.filter((f) => f.found),
    missing: facts.filter((f) => !f.found),
  })
  const groups = chartGroups.map((g) => {
    const mine = chart.filter((f) => f.group === g.group)
    // the group's own fact order first, then any stragglers in chart order
    const pos = (f: ChartFact) => {
      const i = g.facts.indexOf(f.id)
      return i === -1 ? g.facts.length : i
    }
    const ordered = [...mine].sort((a, b) => pos(a) - pos(b))
    return { group: g.group, why: g.why ?? null, ...split(ordered) }
  })
  const known = new Set(chartGroups.map((g) => g.group))
  // group: null, or a group name the card doesn't list (shouldn't happen) - never drop a fact
  const other = split(chart.filter((f) => !f.group || !known.has(f.group)))
  return { groups, other }
}

// A note written as labelled lines ("Patient: 80 year old man." / "Background: ...") -> [[label, text], ...];
// null for an ordinary paragraph (or a single line), which is shown as written.
const LABELLED = /^([A-Z][A-Za-z /&-]{1,30}):\s+(.+)$/
export function labelledLines(note: string): [string, string][] | null {
  const lines = note.trim().split(/\n+/).map((l) => l.trim()).filter(Boolean)
  if (lines.length < 2) return null
  const parts = lines.map((l) => LABELLED.exec(l))
  return parts.every(Boolean) ? parts.map((m) => [m![1], m![2]] as [string, string]) : null
}

// Verifier warnings are machine-worded (kept stable for the scorecard and tests); the screen rewords the ones
// a specialist acts on, using the test's own name from the card. Anything unrecognised shows as written.
const SKIPPED_TEST = /^test '([^']+)' is (not done|out of date) but left unticked$/
export function warningText(w: string, tests: { id: string; name: string }[]): string {
  const m = SKIPPED_TEST.exec(w)
  if (!m) return w
  const name = tests.find((t) => t.id === m[1])?.name ?? m[1]
  const why = m[2] === 'not done' ? 'still undone' : 'last result out of date'
  return `Model suggested skipping: ${name}. Usually performed first and ${why}.`
}
