import { describe, expect, it } from 'vitest'
import { SCORECARDS, setDiff, tiles, verdict } from './scorecards'

describe('scorecards', () => {
  it('loads the committed scorecards, each with cases', () => {
    expect(SCORECARDS.length).toBeGreaterThan(0)
    for (const sc of SCORECARDS) expect(sc.cases?.length ?? 0).toBeGreaterThan(0)
  })

  it('one tile per declared target, flagged when below target', () => {
    const sc = { run_id: 'x', targets: { emergent_missed: true, tests_first_recall: false, new_metric: true },
      metrics: { emergent_missed: [], emergent_cases: 2, tests_first_recall: 0.689, tests_first_precision: 0.84, new_metric: 3 } }
    expect(tiles(sc).map((t) => [t.label, t.value, t.met])).toEqual([
      ['Emergent cases missed', '0 of 2', true],
      ['Tests-first recall', '68.9%', false],
      ['new metric', '3', true],
    ])
  })

  it('diffs and verdicts', () => {
    expect(setDiff(['a', 'b'], ['b', 'c'])).toEqual({ missed: ['a'], extra: ['c'] })
    expect(verdict({ case_id: 'x', under: true, want: 'urgent', got: 'soon' })).toBe('under')
    expect(verdict({ case_id: 'x', want: 'soon', got: 'soon' })).toBe('exact')
  })
})
