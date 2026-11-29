import { describe, expect, it } from 'vitest'
import type { ChartFact } from '../api/schema'
import { agoLabel, formatValue, groupChart, prettyUnit } from './format'

const fact = (id: string, ref?: string, from_note = false): ChartFact => ({
  id, text: id, found: !!ref,
  items: ref ? [{ ref, from_note, value: 1 }] : [],
})

describe('card format', () => {
  it('prettifies UCUM units for display', () => {
    expect(prettyUnit('mm[Hg]')).toBe('mmHg')
    expect(prettyUnit('mL/min/{1.73_m2}')).toBe('mL/min/1.73 m²')
    expect(prettyUnit('kg/m2')).toBe('kg/m²')
    expect(prettyUnit('mg/dL')).toBe('mg/dL')
  })

  it('formats values and missing values', () => {
    expect(formatValue(5.12, 'mmol/L')).toBe('5.12 mmol/L')
    expect(formatValue(null)).toBe('—')
    expect(formatValue('female')).toBe('female')
  })

  it('labels how long ago', () => {
    expect(agoLabel(null)).toBeNull()
    expect(agoLabel(0)).toBe('today')
    expect(agoLabel(12)).toBe('12 days ago')
    expect(agoLabel(262)).toBe('9 months ago')
    expect(agoLabel(1100)).toBe('3 years ago')
  })

  it('groups chart facts by source and keeps unfound facts apart, in pathway order', () => {
    const { groups, notFound } = groupChart([
      fact('age', 'Patient/1'),
      fact('egfr', 'Observation/2'),
      fact('statin'),
      fact('family_history', 'ServiceRequest/r', true),
      fact('bp_meds', 'MedicationRequest/3'),
      fact('ldl', 'Observation/4'),
    ])
    expect(groups.map((g) => [g.id, g.facts.map((f) => f.id)])).toEqual([
      ['patient', ['age']],
      ['note', ['family_history']],
      ['observations', ['egfr', 'ldl']],
      ['medications', ['bp_meds']],
    ])
    expect(notFound.map((f) => f.id)).toEqual(['statin'])
  })
})
