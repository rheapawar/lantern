import { describe, expect, it } from 'vitest'
import type { QueueRow } from '../api/schema'
import { ageSex, daysLabel, splitPinned, statusLabel } from './format'

const row = (id: string, tier: QueueRow['tier'], advise_er = false): QueueRow => ({
  case_id: id, tier, advise_er, days_waiting: 1, my_relation: 'none',
  reason_label: 'r', state: 'new', status: 'verified', summary: 's',
})

describe('queue format', () => {
  it('pins emergent rows and keeps API order otherwise', () => {
    const rows = [row('a', 'urgent'), row('b', 'emergent', true), row('c', 'routine'), row('d', 'soon', true)]
    const { pinned, rest } = splitPinned(rows)
    expect(pinned.map((r) => r.case_id)).toEqual(['b', 'd'])
    expect(rest.map((r) => r.case_id)).toEqual(['a', 'c'])
  })

  it('formats age/sex with missing parts', () => {
    expect(ageSex({ age: 70, sex: 'female' })).toBe('70 · female')
    expect(ageSex({ age: null, sex: 'male' })).toBe('male')
    expect(ageSex({})).toBe('')
  })

  it('labels days and statuses', () => {
    expect(daysLabel(0)).toBe('Today')
    expect(daysLabel(1)).toBe('1 day')
    expect(daysLabel(12)).toBe('12 days')
    expect(statusLabel('needs_manual_review')).toBe('Needs manual review')
    expect(statusLabel('something_new')).toBe('something_new')
  })
})
