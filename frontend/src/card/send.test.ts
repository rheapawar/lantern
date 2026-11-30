import { describe, expect, it } from 'vitest'
import type { CardView, SpecialistInput } from '../api/schema'
import { missingForSend } from './send'

const view = { card: { urgency: { floor: 'urgent' } } } as unknown as CardView
const d = (x: Partial<SpecialistInput> = {}): SpecialistInput => ({
  selected_tests: [], selected_options: [], interim_plan_text: '', chosen_fit: null,
  urgency_confirmed: 'urgent', urgency_note: '', ...x,
})

describe('missingForSend', () => {
  it('asks for an outcome and a confirmed urgency', () => {
    expect(missingForSend(view, d({ urgency_confirmed: null }), null, '', '')).toEqual([
      'Choose an outcome.', 'Confirm the urgency (top of the card).',
    ])
  })
  it('needs a note only when below the red-flag floor', () => {
    expect(missingForSend(view, d({ urgency_confirmed: 'emergent' }), 'book_visit', '', '')).toEqual([])
    expect(missingForSend(view, d({ urgency_confirmed: 'routine' }), 'book_visit', '', '')).toHaveLength(1)
    expect(missingForSend(view, d({ urgency_confirmed: 'routine', urgency_note: 'why' }), 'book_visit', '', '')).toEqual([])
  })
  it('checks each outcome’s own requirement', () => {
    expect(missingForSend(view, d(), 'econsult_answer', '', '')).toHaveLength(1)
    expect(missingForSend(view, d({ interim_plan_text: 'plan' }), 'econsult_answer', '', '')).toEqual([])
    expect(missingForSend(view, d(), 'redirect', '', '')).toHaveLength(1)
    expect(missingForSend(view, d(), 'redirect', 'interventional', '')).toEqual([])
    expect(missingForSend(view, d(), 'request_info', '', '  ')).toHaveLength(1)
  })
})
