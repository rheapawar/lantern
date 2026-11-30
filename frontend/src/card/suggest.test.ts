import { describe, expect, it } from 'vitest'
import type { Card, SpecialistInput } from '../api/schema'
import { describePatch, diffInput, isEmptyPatch } from './suggest'

const base: SpecialistInput = {
  selected_tests: ['ecg', 'lipids'], selected_options: [], interim_plan_text: '', chosen_fit: null,
  urgency_confirmed: null, urgency_note: '',
}
const card = {
  tests: [{ id: 'ecg', name: '12-lead ECG' }, { id: 'lipids', name: 'Lipid panel' }, { id: 'echo', name: 'Echo' }],
  options: [{ id: 'er', text: 'ER precautions' }],
  fit: { choices: { general_cardiology: 'General cardiology' } },
} as unknown as Card

describe('suggestions', () => {
  it('diffs only what changed, order-insensitive for lists', () => {
    expect(isEmptyPatch(diffInput(base, { ...base, selected_tests: ['lipids', 'ecg'] }))).toBe(true)
    expect(diffInput(base, { ...base, selected_tests: ['ecg', 'echo'], chosen_fit: 'general_cardiology' })).toEqual({
      selected_tests: ['ecg', 'echo'], chosen_fit: 'general_cardiology',
    })
  })

  it('reads as plain changes against what the owner has now', () => {
    const lines = describePatch(
      { selected_tests: ['ecg', 'echo'], selected_options: ['er'], urgency_confirmed: 'soon', interim_plan_text: 'Echo first.' },
      card, base,
    )
    expect(lines).toEqual([
      'Tests: add Echo', 'Tests: remove Lipid panel', 'Options: add ER precautions', 'Urgency: Soon',
      'Interim plan: “Echo first.”',
    ])
    expect(describePatch({ selected_tests: ['ecg', 'lipids'] }, card, base)).toEqual(['No change from the current card'])
  })
})
