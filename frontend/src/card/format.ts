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
