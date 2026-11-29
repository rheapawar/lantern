// Checks the mock layer against the recorded API responses (samples/) and the who-can-do-what table
// (lantern/api/README.md), going through the real client so the auth header path is exercised too.
import { setupServer } from 'msw/node'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { api, ApiError } from '../api/client'
import type { QueueRow, QueueView } from '../api/schema'
import { setDevUser } from '../auth'
import { emptyInput, recorded, resetRecords } from './data'
import { handlers } from './handlers'

const server = setupServer(...handlers)
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterAll(() => server.close())
beforeEach(() => resetRecords())

const input = (x: object = {}) => ({ ...emptyInput(), ...x })
const as = (id: string | null) => setDevUser(id)
async function status(p: Promise<unknown>): Promise<number> {
  try { await p; return 200 } catch (e) { return (e as ApiError).status }
}
// days_waiting depends on today's date; everything else must match the recording exactly
const noDays = <T extends { days_waiting: number }>(x: T) => ({ ...x, days_waiting: 0 })

describe('mock api matches the recorded API', () => {
  it('every recorded card view, as the user it was recorded for', async () => {
    const entries = Object.entries(recorded.views)
    expect(entries.length).toBeGreaterThanOrEqual(10)
    for (const [key, want] of entries) {
      as(key.split('__')[1])
      const got = await api.card(want.card.case_id)
      expect(noDays(got), key).toEqual(noDays(want))
    }
  })

  it('every recorded queue (state=any)', async () => {
    for (const [key, want] of Object.entries(recorded.queues) as [string, QueueRow[]][]) {
      const [view, user] = key.split('__')
      as(user)
      const got = await api.queue(view as QueueView, 'any')
      const byId = new Map(got.map((r) => [r.case_id, r]))
      for (const w of want) expect(noDays(byId.get(w.case_id)!), `${key} ${w.case_id}`).toEqual(noDays(w))
      // the only extra row allowed is the PCP-submitted card, which was recorded in a separate run
      const extra = got.filter((r) => !want.some((w) => w.case_id === r.case_id)).map((r) => r.case_id)
      expect(extra.every((id) => id.startsWith('live-')), key).toBe(true)
    }
  })

  it('new cards come with the pathway pre-ticks saved, options never pre-ticked', async () => {
    as('lead-rivera')
    const v = await api.card('c017')
    expect(v.state).toBe('new')
    expect(v.specialist.selected_tests).toEqual(v.card.tests.filter((t) => t.prechecked).map((t) => t.id))
    expect(v.specialist.selected_options).toEqual([])
  })
})

describe('mock api permissions (README table)', () => {
  it('auth', async () => {
    as(null)
    expect(await status(api.me())).toBe(401)
    as('nobody')
    expect(await status(api.me())).toBe(401)
    as('pcp-nguyen')
    expect((await api.me()).role).toBe('pcp')
  })

  it('queue: all + unassigned are lead-only; PCPs have no queue', async () => {
    as('dr-okafor')
    expect(await status(api.queue('all'))).toBe(403)
    expect(await status(api.queue('unassigned'))).toBe(403)
    expect(await status(api.queue('mine'))).toBe(200)
    as('pcp-nguyen')
    expect(await status(api.queue('mine'))).toBe(403)
    expect(await status(api.card('c001'))).toBe(403)
    as('lead-rivera')
    const all = await api.queue('all', 'any')
    expect(all[0]).toMatchObject({ tier: 'emergent', advise_er: true })
  })

  it('unknown card is 404 before permission', async () => {
    as('dr-chen')
    expect(await status(api.card('nope'))).toBe(404)
    expect(await status(api.card('c001'))).toBe(403)
  })

  it('assign: lead only, clinicians only, not after sending; the new owner leaves the tags', async () => {
    as('dr-okafor')
    expect(await status(api.assign('c017', 'dr-okafor'))).toBe(403)
    as('lead-rivera')
    expect(await status(api.assign('c017', 'pcp-nguyen'))).toBe(422)
    expect(await status(api.assign('c028', 'dr-chen'))).toBe(409)
    const v = await api.assign('c001', 'dr-haddad') // dr-haddad was tagged on c001
    expect(v.owner?.id).toBe('dr-haddad')
    expect(v.tags?.some((t) => t.user.id === 'dr-haddad')).toBe(false)
  })

  it('tags: owner/lead; not the owner, not a PCP; re-tag is a no-op; allowed after sending', async () => {
    as('dr-okafor')
    expect(await status(api.tag('c001', { user_id: 'dr-okafor' }))).toBe(422)
    expect(await status(api.tag('c001', { user_id: 'pcp-nguyen' }))).toBe(422)
    const once = await api.tag('c001', { user_id: 'dr-haddad' })
    expect(once.tags?.filter((t) => t.user.id === 'dr-haddad')).toHaveLength(1)
    as('dr-lindqvist')
    expect((await api.tag('c028', { user_id: 'dr-chen' })).tags?.map((t) => t.user.id)).toContain('dr-chen')
    expect((await api.comment('c028', { text: 'after send' })).comments?.slice(-1)[0]?.text).toBe('after send')
  })

  it('tagged suggests, owner accepts', async () => {
    as('dr-haddad')
    const v = await api.card('c001')
    expect(v).toMatchObject({ my_relation: 'tagged', can_edit: false })
    expect(await status(api.saveInput('c001', input({ selected_tests: ['ecg'] })))).toBe(403)
    const s = await api.suggest('c001', { changes: { selected_tests: ['ecg'] } })
    const sid = s.suggestions!.slice(-1)[0].id
    expect(await status(api.decide('c001', sid, 'accept'))).toBe(403)
    as('dr-okafor')
    const done = await api.decide('c001', sid, 'accept')
    expect(done.specialist.selected_tests).toEqual(['ecg'])
    expect(await status(api.decide('c001', sid, 'reject'))).toBe(409)
  })

  it('send: urgency, below-floor note, outcome rules; request_info stays editable; then locked', async () => {
    as('dr-okafor')
    const id = 'c001' // urgent floor
    expect(await status(api.send(id, { outcome: 'book_visit' }))).toBe(422)          // urgency not confirmed
    expect(await status(api.saveInput(id, input({ selected_tests: ['not_a_test'] })))).toBe(422)
    await api.saveInput(id, input({ urgency_confirmed: 'routine' }))                   // below floor, no note
    expect(await status(api.send(id, { outcome: 'book_visit' }))).toBe(422)
    await api.saveInput(id, input({ urgency_confirmed: 'routine', urgency_note: 'Symptoms settled on review' }))
    expect(await status(api.send(id, { outcome: 'econsult_answer' }))).toBe(422)     // needs plan text
    expect(await status(api.send(id, { outcome: 'redirect' }))).toBe(422)            // needs redirect_to
    const info = await api.send(id, { outcome: 'request_info', question: 'Any prior ECG?' })
    expect(info).toMatchObject({ state: 'waiting_on_pcp', can_edit: true })
    const sent = await api.send(id, { outcome: 'book_visit' })
    expect(sent).toMatchObject({ state: 'sent', can_edit: false })
    expect(await status(api.saveInput(id, input()))).toBe(409)
  })

  it('specialists list excludes PCPs', async () => {
    as('dr-okafor')
    expect((await api.specialists()).some((x) => x.role === 'pcp')).toBe(false)
  })

  it('events need permission to open the card', async () => {
    as('dr-chen')
    expect(await status(api.event({ type: 'card_opened', case_id: 'c028' }))).toBe(403)
    expect(await status(api.event({ type: 'queue_viewed' }))).toBe(200)
  })
})

describe('mock PCP side', () => {
  it('my referrals match the recorded reply', async () => {
    as('pcp-nguyen')
    expect(await api.myReferrals()).toEqual(recorded.myReferralsWithReply)
    as('pcp-adeyemi')
    expect(await api.myReferrals()).toEqual([])
    as('dr-haddad')
    expect(await status(api.myReferrals())).toBe(403)
  })

  it('a referral goes queued -> running -> done and lands with the requested specialist', async () => {
    as('pcp-adeyemi')
    const patient = recorded.patients[0].patient_id
    expect(await status(api.refer({ patient_id: patient, reason: 'chest_pain', note: 'too short' }))).toBe(422)
    const job = await api.refer({
      patient_id: patient, reason: 'chest_pain', requested_specialist: 'dr-chen',
      note: 'Two weeks of exertional chest tightness, settles with rest.',
    })
    expect(job.status).toBe('queued')
    expect((await api.job(job.job_id)).status).toBe('running')
    const done = await api.job(job.job_id)
    expect(done.status).toBe('done')
    as('dr-chen')
    const mine = await api.queue('mine')
    expect(mine.some((r) => r.case_id === done.case_id && r.referred_by?.id === 'pcp-adeyemi')).toBe(true)
    as('pcp-nguyen')
    expect(await status(api.job(job.job_id))).toBe(403)
    as('pcp-adeyemi')
    expect((await api.myReferrals()).map((r) => r.case_id)).toEqual([done.case_id])
  })
})
