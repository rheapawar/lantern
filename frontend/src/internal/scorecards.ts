// Committed evaluation scorecards (scorecards/*.json, training cases only - held-out results are never in
// the repo). Not an API shape, so not in the generated types: this describes only the fields the page reads,
// and every one is optional so a newer scorecard with fewer/more fields still renders.
export interface ScoreCase {
  case_id: string
  reason?: string
  status?: string
  want?: string | null
  got?: string | null
  floor?: string | null
  set_by?: string | null
  under?: boolean
  over?: boolean
  citations_ok?: boolean
  chart_dependent?: boolean
  hooks_caught?: Record<string, boolean>
  tests_want?: string[]
  tests_got?: string[]
  facts_want?: string[]
  facts_got?: string[]
  options_want?: string[]
  options_got?: string[]
  fit_want?: string | null
  fit_got?: string | null
  fit_ok?: boolean
  warnings?: string[]
  problems?: string[]
}

export interface Scorecard {
  run_id: string
  final?: boolean
  manifest?: Record<string, unknown>
  scored?: number
  label_status?: Record<string, number>
  metrics?: Record<string, unknown>
  targets?: Record<string, boolean>
  by_reason?: Record<string, Record<string, number>>
  cases?: ScoreCase[]
}

const files = import.meta.glob<Scorecard>('../../../scorecards/*.json', { eager: true, import: 'default' })

// newest first by manifest.created_at, then run id
export const SCORECARDS: Scorecard[] = Object.values(files).sort((a, b) => {
  const ta = String(a.manifest?.created_at ?? '')
  const tb = String(b.manifest?.created_at ?? '')
  return tb.localeCompare(ta) || b.run_id.localeCompare(a.run_id)
})

export function setDiff(want: string[] = [], got: string[] = []): { missed: string[]; extra: string[] } {
  return { missed: want.filter((x) => !got.includes(x)), extra: got.filter((x) => !want.includes(x)) }
}

export type Verdict = 'exact' | 'under' | 'over' | 'n/a'
export function verdict(c: ScoreCase): Verdict {
  if (c.under) return 'under'
  if (c.over) return 'over'
  if (c.want && c.got) return c.want === c.got ? 'exact' : 'n/a'
  return 'n/a'
}

export const pct = (x: unknown) => (typeof x === 'number' ? `${Math.round(x * 1000) / 10}%` : '—')
const ids = (x: unknown) => (Array.isArray(x) ? (x as unknown[]).filter((v) => typeof v === 'string') as string[] : [])
const num = (x: unknown) => (typeof x === 'number' ? x : null)

// One tile per target the scorecard declares, in its own order; known ones get a readable value.
export interface Tile { key: string; label: string; value: string; detail: string | null; met: boolean | null }

export function tiles(sc: Scorecard): Tile[] {
  const m = sc.metrics ?? {}
  const known: Record<string, () => Omit<Tile, 'key' | 'met'>> = {
    emergent_missed: () => ({
      label: 'Emergent cases missed', value: `${ids(m.emergent_missed).length} of ${num(m.emergent_cases) ?? '?'}`,
      detail: ids(m.emergent_missed).join(', ') || null,
    }),
    urgent_under_called: () => ({
      label: 'Urgent cases under-called', value: `${ids(m.urgent_under_called).length} of ${num(m.urgent_cases) ?? '?'}`,
      detail: ids(m.urgent_under_called).join(', ') || null,
    }),
    over_called_rate: () => ({ label: 'Over-called', value: pct(m.over_called_rate), detail: ids(m.over_called).join(', ') || null }),
    citations_valid_rate: () => ({ label: 'Citations valid', value: pct(m.citations_valid_rate), detail: null }),
    chart_dependent_caught_rate: () => ({
      label: 'Chart-only findings caught', value: pct(m.chart_dependent_caught_rate),
      detail: `${ids(m.chart_dependent_caught).length} of ${num(m.chart_dependent_cases) ?? '?'}`,
    }),
    tests_first_recall: () => ({
      label: 'Tests-first recall', value: pct(m.tests_first_recall),
      detail: m.tests_first_precision != null ? `precision ${pct(m.tests_first_precision)}` : null,
    }),
    decision_facts_recall: () => ({ label: 'Decision facts recall', value: pct(m.decision_facts_recall), detail: null }),
    options_recall: () => ({ label: 'Options recall', value: pct(m.options_recall), detail: null }),
    fit_correct_rate: () => ({ label: 'Right specialist (fit)', value: pct(m.fit_correct_rate), detail: null }),
  }
  return Object.entries(sc.targets ?? {}).map(([key, met]) => {
    const k = known[key]
    const t = k ? k() : { label: key.replace(/_/g, ' '), value: String(m[key] ?? '—'), detail: null }
    return { key, met, ...t }
  })
}
