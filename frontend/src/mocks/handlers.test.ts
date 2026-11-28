// Checks the mock layer against the who-can-do-what table (lantern/api/README.md),
// going through the real client so the auth header path is exercised too.
import { setupServer } from 'msw/node'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { api, ApiError } from '../api/client'
import { setDevUser } from '../auth'
import { emptyInput } from './data'
import { handlers } from './handlers'

const server = setupServer(...handlers)
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterAll(() => server.close())

const input = (x: object = {}) => ({ ...emptyInput(), ...x })
const as = (id: string | null) => setDevUser(id)
async function status(p: Promise<unknown>): Promise<number> {
  try { await p; return 200 } catch (e) { return (e as ApiError).status }
}

describe('mock api', () => {
  it('auth', async () => {
    as(null)
    expect(await status(api.me())).toBe(401)
    as('nobody')
    expect(await status(api.me())).toBe(401)
    as('dr-okafor')
    expect((await api.me()).role).toBe('specialist')
  })

  it('samples and variants are all there; emergent first', async () => {
    as('lead-rivera')
    const rows = await api.queue('all', 'any')
    expect(rows.map((r) => r.case_id).sort()).toEqual(
      ['c001', 'c001-collab', 'c002', 'c002-raised', 'c002-review', 'c009', 'c017', 'c017-error', 'c017-sent', 'c028'])
    expect(rows[0]).toMatchObject({ case_id: 'c028', tier: 'emergent', advise_er: true })
    expect(rows.every((r) => r.summary)).toBe(true)
    expect((await api.queue('all', 'open')).some((r) => r.state === 'sent')).toBe(false)
  })

  it('variant contents', async () => {
    as('lead-rivera')
    for (const id of ['c002-review', 'c017-error']) {
      const { card } = await api.card(id)
      expect(card.summary).toBeNull()
      expect(card.urgency.model).toBeNull()
      expect(card.fit.suggested).toBeNull()
      expect(card.tests.every((t) => t.include === null && t.why === null)).toBe(true)
      expect(card.options.every((o) => o.relevant === null)).toBe(true)
    }
    const raised = (await api.card('c002-raised')).card.urgency
    expect(raised.set_by).toBe('model')
    expect(raised.final).not.toBe(raised.floor)
    const c009 = await api.card('c009')
    expect(c009.owner?.id).toBe('dr-lindqvist')
    expect(c009.card.requested_specialist).toBe('dr-lindqvist')
  })

  it('unassigned pool is lead-only; others cannot open unrelated cards', async () => {
    as('dr-okafor')
    expect(await status(api.queue('unassigned'))).toBe(403)
    expect(await status(api.card('c001'))).toBe(403)
    expect(await status(api.assign('c001', 'dr-okafor'))).toBe(403)
    as('lead-rivera')
    expect((await api.queue('unassigned')).map((r) => r.case_id)).toContain('c001')
    const v = await api.assign('c001', 'dr-chen')
    expect(v.can_assign).toBe(true)
    as('dr-chen')
    expect(await api.card('c001')).toMatchObject({ my_relation: 'owner', can_edit: true })
  })

  it('tagged suggests, owner accepts', async () => {
    as('dr-moreau')
    const v = await api.card('c001-collab')
    expect(v).toMatchObject({ my_relation: 'tagged', can_edit: false })
    expect(await status(api.saveInput('c001-collab', input({ selected_tests: ['ecg'] })))).toBe(403)
    const s = await api.suggest('c001-collab', { changes: { selected_tests: ['ecg'] } })
    const sid = s.suggestions![s.suggestions!.length - 1].id
    expect(await status(api.decide('c001-collab', sid, 'accept'))).toBe(403)
    as('dr-okafor')
    const done = await api.decide('c001-collab', sid, 'accept')
    expect(done.specialist.selected_tests).toEqual(['ecg'])
    expect(await status(api.decide('c001-collab', 'sg1', 'reject'))).toBe(200)
  })

  it('send rules and lock', async () => {
    as('dr-okafor')
    const id = 'c002-raised'
    expect(await status(api.send(id, { outcome: 'book_visit' }))).toBe(422)        // urgency not confirmed
    expect(await status(api.saveInput(id, input({ selected_tests: ['not_a_test'] })))).toBe(422)
    await api.saveInput(id, input({ urgency_confirmed: 'soon' }))
    expect(await status(api.send(id, { outcome: 'econsult_answer' }))).toBe(422)   // needs plan text
    expect(await status(api.send(id, { outcome: 'redirect' }))).toBe(422)          // needs redirect_to
    const info = await api.send(id, { outcome: 'request_info', question: 'Any prior ECG?' })
    expect(info).toMatchObject({ state: 'waiting_on_pcp', can_edit: true })
    const sent = await api.send(id, { outcome: 'book_visit' })
    expect(sent).toMatchObject({ state: 'sent', can_edit: false })
    expect(await status(api.saveInput(id, input()))).toBe(409)
  })

  it('events', async () => {
    as('dr-chen')
    expect(await status(api.event({ type: 'card_opened', case_id: 'c028' }))).toBe(403)
    expect(await status(api.event({ type: 'queue_viewed' }))).toBe(200)
  })
})
