import { describe, expect, it } from 'vitest'
import { FIRST_STEP, STEPS, isStep, neighbours, stepHref } from './steps'

describe('card steps', () => {
  it('are the four agreed steps, in order', () => {
    expect(STEPS.map((s) => s.id)).toEqual(['chart', 'tests', 'plan', 'send'])
    expect(FIRST_STEP).toBe('chart')
  })

  it('recognise only real step names', () => {
    expect(isStep('plan')).toBe(true)
    expect(isStep('bogus')).toBe(false)
    expect(isStep(undefined)).toBe(false)
  })

  it('build an address per step, with the case id encoded', () => {
    expect(stepHref('c012', 'tests')).toBe('#/cards/c012/tests')
    expect(stepHref('a/b', 'plan')).toBe('#/cards/a%2Fb/plan')
  })

  it('know the step before and after', () => {
    expect(neighbours('chart').prev).toBeNull()
    expect(neighbours('chart').next?.id).toBe('tests')
    expect(neighbours('send').next).toBeNull()
  })
})
