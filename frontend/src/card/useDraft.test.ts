import { describe, expect, it } from 'vitest'
import type { CardView } from '../api/schema'
import { initialDraft } from './useDraft'

const view = (state: CardView['state'], selected: string[] = []): CardView => ({
  state,
  can_assign: false,
  can_edit: true,
  days_waiting: 0,
  my_relation: 'owner',
  received_at: '2026-11-01T00:00:00Z',
  specialist: { interim_plan_text: 'x', selected_tests: selected, selected_options: ['o1'], chosen_fit: null, urgency_confirmed: null },
  card: {
    tests: [
      { id: 'ecg', name: 'ECG', prechecked: true, status: 'not_done' },
      { id: 'echo', name: 'Echo', prechecked: false, status: 'not_done' },
      { id: 'lipids', name: 'Lipids', prechecked: true, status: 'done' },
    ],
  } as CardView['card'],
})

describe('initialDraft', () => {
  it('copies the pathway pre-ticks into a new, untouched card', () => {
    expect(initialDraft(view('new')).selected_tests).toEqual(['ecg', 'lipids'])
  })

  it('keeps what the specialist saved once the card has been worked', () => {
    expect(initialDraft(view('in_progress', ['echo'])).selected_tests).toEqual(['echo'])
    expect(initialDraft(view('in_progress', [])).selected_tests).toEqual([])
  })

  it('never pre-ticks options and keeps the rest of the saved input', () => {
    const d = initialDraft(view('new'))
    expect(d.selected_options).toEqual(['o1'])
    expect(d.interim_plan_text).toBe('x')
  })
})
