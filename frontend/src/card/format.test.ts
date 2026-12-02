import { describe, expect, it } from 'vitest'
import type { ChartFact } from '../api/schema'
import { agoLabel, formatValue, groupChart, missingPart, partName, pathwayGroups, prettyUnit } from './format'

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

describe('pathwayGroups', () => {
  const f = (id: string, group: string | null, found = true): ChartFact => ({
    id, text: id, found, group, items: found ? [{ ref: 'Observation/1', from_note: false, value: 1 }] : [],
  })

  it('returns null for cards made before 0.5, so the fallback grouping is used', () => {
    expect(pathwayGroups([f('a', null)], [])).toBeNull()
    expect(pathwayGroups([f('a', null)], undefined)).toBeNull()
  })

  it('keeps pathway group order and fact order; splits found / missing; ungrouped facts go to other', () => {
    const chart = [f('ldl', 'Lipids'), f('egfr', 'Kidney'), f('ckd', 'Kidney', false), f('tsh', null, false), f('hr', null)]
    const out = pathwayGroups(chart, [
      { group: 'Kidney', why: 'contrast dye', facts: ['ckd', 'egfr'] },
      { group: 'Lipids', why: null, facts: ['ldl'] },
    ])!
    expect(out.groups.map((g) => [g.group, g.why, g.found.map((x) => x.id), g.missing.map((x) => x.id)])).toEqual([
      ['Kidney', 'contrast dye', ['egfr'], ['ckd']],
      ['Lipids', null, ['ldl'], []],
    ])
    expect(out.other.found.map((x) => x.id)).toEqual(['hr'])
    expect(out.other.missing.map((x) => x.id)).toEqual(['tsh'])
  })

  it('never drops a fact whose group the card does not list', () => {
    const out = pathwayGroups([f('x', 'Unknown group')], [{ group: 'Kidney', facts: [] }])!
    expect(out.other.found.map((x) => x.id)).toEqual(['x'])
  })
})

describe('multi-part tests', () => {
  it('reads missing parts and names the part of the last result', () => {
    expect(missingPart('magnesium: never measured')).toBe('magnesium never measured')
    expect(missingPart('ALT: last 3 years ago')).toBe('ALT last 3 years ago')
    expect(partName('Potassium [Moles/volume] in Blood')).toBe('Potassium')
    expect(partName(null)).toBeNull()
  })
})

describe('labelledLines', () => {
  it('splits a labelled note into label + text', async () => {
    const { labelledLines } = await import('./format')
    const note = 'Patient: 80 year old man.\nBackground: Asthma on fluticasone.\nQuestion: Arrhythmia?\nDone so far: BP 124/85, HR 77.'
    expect(labelledLines(note)).toEqual([
      ['Patient', '80 year old man.'], ['Background', 'Asthma on fluticasone.'],
      ['Question', 'Arrhythmia?'], ['Done so far', 'BP 124/85, HR 77.'],
    ])
  })

  it('leaves ordinary paragraphs alone', async () => {
    const { labelledLines } = await import('./format')
    expect(labelledLines('60 year old woman with hyperlipidemia. Two weeks of breathlessness.')).toBeNull()
    expect(labelledLines('Patient: one line only')).toBeNull()
    // a time like "BP at 10:30" on an unlabelled line keeps it a paragraph
    expect(labelledLines('Seen today.\nBP at 10:30 was 150/90.')).toBeNull()
  })
})

describe('warningText', () => {
  it('rewords a skipped usual test with its name', async () => {
    const { warningText } = await import('./format')
    const tests = [{ id: 'ambulatory_monitor', name: 'Holter / event monitor' }, { id: 'cbc', name: 'Complete blood count' }]
    expect(warningText("test 'ambulatory_monitor' is not done but left unticked", tests))
      .toBe('Model suggested skipping: Holter / event monitor. Usually performed first and still undone.')
    expect(warningText("test 'cbc' is out of date but left unticked", tests))
      .toBe('Model suggested skipping: Complete blood count. Usually performed first and last result out of date.')
  })

  it('shows anything else as written', async () => {
    const { warningText } = await import('./format')
    const w = "checklist flag 'x' fired but is not in urgency_flags (the card shows it anyway)"
    expect(warningText(w, [])).toBe(w)
  })
})
