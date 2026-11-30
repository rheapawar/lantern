import { describe, expect, it } from 'vitest'
import type { CardView } from '../api/schema'
import { initialDraft } from './useDraft'

const view = (state: CardView['state'], selected: string[]): CardView => ({
  state,
  can_assign: false,
  can_edit: true,
  days_waiting: 0,
  my_relation: 'owner',
  received_at: '2026-11-01T00:00:00Z',
  specialist: {
    interim_plan_text: 'x', selected_tests: selected, selected_options: ['o1'], chosen_fit: null,
    urgency_confirmed: 'soon', urgency_note: 'why',
  },
  card: {
    tests: [
      { id: 'ecg', name: 'ECG', prechecked: true, status: 'not_done' },
      { id: 'echo', name: 'Echo', prechecked: false, status: 'not_done' },
    ],
  } as CardView['card'],
})

describe('initialDraft', () => {
  it('ticks exactly what the server saved, even on a new card (server seeds the pre-ticks)', () => {
    expect(initialDraft(view('new', ['ecg'])).selected_tests).toEqual(['ecg'])
    // "specialist unticked everything" stays unticked; no client-side re-seeding
    expect(initialDraft(view('new', [])).selected_tests).toEqual([])
    expect(initialDraft(view('in_progress', ['echo'])).selected_tests).toEqual(['echo'])
  })

  it('carries every field, including the urgency note, so a full-replace save never drops one', () => {
    expect(initialDraft(view('in_progress', []))).toEqual({
      selected_tests: [], selected_options: ['o1'], interim_plan_text: 'x', chosen_fit: null,
      urgency_confirmed: 'soon', urgency_note: 'why',
    })
  })
})
