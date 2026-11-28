// Mock API. Permission rules follow the who-can-do-what table in lantern/api/README.md.
// State lives in memory and resets on page reload.
import { http, HttpResponse, type DefaultBodyType, type StrictRequest } from 'msw'
import { API_BASE_URL } from '../config'
import type {
  CardView, CommentIn, EventIn, InputPatch, QueueRow, QueueState, QueueView, SendIn,
  SpecialistInput, SuggestionIn, TagIn, Tier, User,
} from '../api/schema'
import { emptyInput, records, type MockRecord } from './data'
import { USERS, findUser, ref } from './users'

const u = (p: string) => API_BASE_URL + p
const fail = (status: number, detail: string) => HttpResponse.json({ detail }, { status })
const RANK: Record<Tier, number> = { emergent: 0, urgent: 1, soon: 2, routine: 3 }
let seq = 100
const nextId = (p: string) => `${p}${++seq}`
export const events: (EventIn & { user: string })[] = []

function whoami(req: StrictRequest<DefaultBodyType>): User | undefined {
  const h = req.headers.get('Authorization') ?? ''
  const m = /^Bearer dev:(.+)$/.exec(h)
  return m ? findUser(m[1]) : undefined
}

function relation(r: MockRecord, me: User): CardView['my_relation'] {
  if (r.owner?.id === me.id) return 'owner'
  if (r.tags.some((t) => t.user.id === me.id)) return 'tagged'
  return 'none'
}

const isLead = (me: User) => me.role === 'triage_lead'
const canOpen = (r: MockRecord, me: User) => isLead(me) || relation(r, me) !== 'none'
const daysWaiting = (r: MockRecord) => Math.max(0, Math.floor((Date.now() - Date.parse(r.received_at)) / 86_400_000))

function view(r: MockRecord, me: User): CardView {
  const rel = relation(r, me)
  return structuredClone({
    ...r,
    days_waiting: daysWaiting(r),
    my_relation: rel,
    can_edit: rel === 'owner' && r.state !== 'sent',
    can_assign: isLead(me),
  })
}

function row(r: MockRecord, me: User): QueueRow {
  const c = r.card
  return {
    case_id: c.case_id,
    tier: c.urgency.final,
    advise_er: c.urgency.advise_er,
    age: c.age ?? null,
    sex: c.sex ?? null,
    reason_label: c.reason_label,
    days_waiting: daysWaiting(r),
    summary: c.summary ?? (c.note.split(/(?<=\.)\s/)[0] ?? c.note).trim(),
    status: c.status,
    owner: r.owner ?? null,
    requested_specialist: r.requested_specialist ?? null,
    tagged: r.tags.map((t) => t.user),
    state: r.state,
    my_relation: relation(r, me),
  }
}

type Ctx = { me: User; r: MockRecord }

// auth + card lookup + open permission, shared by every /cards/:id route
async function withCard(
  req: StrictRequest<DefaultBodyType>, id: string, fn: (ctx: Ctx) => Response | Promise<Response>,
): Promise<Response> {
  const me = whoami(req)
  if (!me) return fail(401, 'Not signed in')
  const r = records.get(id)
  if (!r) return fail(404, `No card ${id}`)
  if (!canOpen(r, me)) return fail(403, 'Only the owner, tagged specialists and triage leads can open this card')
  return fn({ me, r })
}

function ownerEdit(ctx: Ctx): Response | null {
  if (relation(ctx.r, ctx.me) !== 'owner') return fail(403, 'Only the owner can change this card')
  if (ctx.r.state === 'sent') return fail(409, 'This card was already sent and is locked')
  return null
}

function validate(r: MockRecord, p: InputPatch): string | null {
  const tests = new Set(r.card.tests.map((t) => t.id))
  const opts = new Set(r.card.options.map((o) => o.id))
  const bad = (p.selected_tests ?? []).find((t) => !tests.has(t))
  if (bad) return `selected_tests: unknown test '${bad}'`
  const badO = (p.selected_options ?? []).find((o) => !opts.has(o))
  if (badO) return `selected_options: unknown option '${badO}'`
  if (p.chosen_fit && !(p.chosen_fit in r.card.fit.choices)) return `chosen_fit: unknown fit '${p.chosen_fit}'`
  return null
}

// suggestions carry an InputPatch: apply only the keys present (null = not provided)
function apply(r: MockRecord, p: InputPatch) {
  const s = r.specialist
  if (p.selected_tests != null) s.selected_tests = [...p.selected_tests]
  if (p.selected_options != null) s.selected_options = [...p.selected_options]
  if (p.interim_plan_text != null) s.interim_plan_text = p.interim_plan_text
  if (p.chosen_fit !== undefined && p.chosen_fit !== null) s.chosen_fit = p.chosen_fit
  if (p.urgency_confirmed != null) s.urgency_confirmed = p.urgency_confirmed
  if (r.state === 'new') r.state = 'in_progress'
}

export const handlers = [
  http.get(u('/me'), ({ request }) => {
    const me = whoami(request)
    return me ? HttpResponse.json(me) : fail(401, 'Not signed in')
  }),

  http.get(u('/specialists'), ({ request }) =>
    whoami(request) ? HttpResponse.json(USERS) : fail(401, 'Not signed in')),

  http.get(u('/queue'), ({ request }) => {
    const me = whoami(request)
    if (!me) return fail(401, 'Not signed in')
    const q = new URL(request.url).searchParams
    const v = (q.get('view') ?? 'mine') as QueueView
    const st = (q.get('state') ?? 'open') as QueueState
    if (v === 'unassigned' && !isLead(me)) return fail(403, 'Only triage leads see the unassigned pool')
    const rows = [...records.values()]
      .filter((r) => st === 'any' || (st === 'sent' ? r.state === 'sent' : r.state !== 'sent'))
      .filter((r) => {
        const rel = relation(r, me)
        if (v === 'mine') return rel === 'owner'
        if (v === 'tagged') return rel === 'tagged'
        if (v === 'unassigned') return !r.owner
        return true
      })
      .map((r) => row(r, me))
      // mock ordering: tier, then longest waiting
      .sort((a, b) => RANK[a.tier] - RANK[b.tier] || b.days_waiting - a.days_waiting)
    return HttpResponse.json(rows)
  }),

  http.get(u('/cards/:id'), ({ request, params }) =>
    withCard(request, params.id as string, ({ me, r }) => HttpResponse.json(view(r, me)))),

  http.post(u('/cards/:id/assign'), ({ request, params }) =>
    withCard(request, params.id as string, async ({ me, r }) => {
      if (!isLead(me)) return fail(403, 'Only triage leads can assign')
      const { user_id } = (await request.json()) as { user_id: string }
      if (!findUser(user_id)) return fail(422, `Unknown user '${user_id}'`)
      r.owner = ref(user_id)
      return HttpResponse.json(view(r, me))
    })),

  http.post(u('/cards/:id/comments'), ({ request, params }) =>
    withCard(request, params.id as string, async ({ me, r }) => {
      const { text } = (await request.json()) as CommentIn
      if (!text?.trim()) return fail(422, 'Comment text is empty')
      r.comments.push({ id: nextId('cm'), author: ref(me.id), at: new Date().toISOString(), text })
      return HttpResponse.json(view(r, me))
    })),

  http.post(u('/cards/:id/tags'), ({ request, params }) =>
    withCard(request, params.id as string, async ({ me, r }) => {
      if (!isLead(me) && relation(r, me) !== 'owner') return fail(403, 'Only the owner or a triage lead can tag')
      const { user_id, note } = (await request.json()) as TagIn
      if (!findUser(user_id)) return fail(422, `Unknown user '${user_id}'`)
      if (!r.tags.some((t) => t.user.id === user_id)) {
        r.tags.push({ user: ref(user_id), by: ref(me.id), at: new Date().toISOString(), note: note ?? null })
      }
      return HttpResponse.json(view(r, me))
    })),

  http.delete(u('/cards/:id/tags/:uid'), ({ request, params }) =>
    withCard(request, params.id as string, ({ me, r }) => {
      const uid = params.uid as string
      const allowed = isLead(me) || relation(r, me) === 'owner' || uid === me.id
      if (!allowed) return fail(403, 'You can only untag yourself')
      r.tags = r.tags.filter((t) => t.user.id !== uid)
      // after untagging yourself you may no longer be able to open the card
      return HttpResponse.json(view(r, me))
    })),

  http.put(u('/cards/:id/specialist'), ({ request, params }) =>
    withCard(request, params.id as string, async (ctx) => {
      const denied = ownerEdit(ctx)
      if (denied) return denied
      // PUT replaces the whole input (SpecialistInput is a full object, not a patch)
      const body = (await request.json()) as SpecialistInput
      const err = validate(ctx.r, body)
      if (err) return fail(422, err)
      ctx.r.specialist = { ...emptyInput(), ...body }
      if (ctx.r.state === 'new') ctx.r.state = 'in_progress'
      return HttpResponse.json(view(ctx.r, ctx.me))
    })),

  http.post(u('/cards/:id/suggestions'), ({ request, params }) =>
    withCard(request, params.id as string, async ({ me, r }) => {
      if (relation(r, me) !== 'tagged') return fail(403, 'Only tagged specialists can suggest changes')
      if (r.state === 'sent') return fail(409, 'This card was already sent and is locked')
      const { changes, note } = (await request.json()) as SuggestionIn
      const err = validate(r, changes)
      if (err) return fail(422, err)
      r.suggestions.push({
        id: nextId('sg'), author: ref(me.id), at: new Date().toISOString(), changes, note: note ?? null,
        status: 'pending', decided_at: null, decided_by: null,
      })
      return HttpResponse.json(view(r, me))
    })),

  http.post(u('/cards/:id/suggestions/:sid/:decision'), ({ request, params }) =>
    withCard(request, params.id as string, (ctx) => {
      const denied = ownerEdit(ctx)
      if (denied) return denied
      const decision = params.decision as string
      if (decision !== 'accept' && decision !== 'reject') return fail(422, `Unknown decision '${decision}'`)
      const s = ctx.r.suggestions.find((x) => x.id === params.sid)
      if (!s) return fail(404, `No suggestion ${params.sid as string}`)
      if (s.status !== 'pending') return fail(409, 'Suggestion already decided')
      if (decision === 'accept') apply(ctx.r, s.changes)
      s.status = decision === 'accept' ? 'accepted' : 'rejected'
      s.decided_at = new Date().toISOString()
      s.decided_by = ref(ctx.me.id)
      return HttpResponse.json(view(ctx.r, ctx.me))
    })),

  http.post(u('/cards/:id/send'), ({ request, params }) =>
    withCard(request, params.id as string, async (ctx) => {
      const denied = ownerEdit(ctx)
      if (denied) return denied
      const { r, me } = ctx
      const b = (await request.json()) as SendIn
      if (!r.specialist.urgency_confirmed) return fail(422, 'Confirm the urgency before sending')
      if (b.outcome === 'econsult_answer' && !r.specialist.interim_plan_text.trim()) {
        return fail(422, 'An eConsult answer needs interim plan text')
      }
      if (b.outcome === 'redirect' && !(b.redirect_to && b.redirect_to in r.card.fit.choices)) {
        return fail(422, 'Redirect needs redirect_to set to one of the fit choices')
      }
      if (b.outcome === 'request_info' && !b.question?.trim()) return fail(422, 'Request info needs a question')
      r.sent = {
        at: new Date().toISOString(), by: ref(me.id), outcome: b.outcome, message: b.message ?? null,
        question: b.question ?? null, redirect_to: b.redirect_to ?? null, specialist: structuredClone(r.specialist),
      }
      r.state = b.outcome === 'request_info' ? 'waiting_on_pcp' : 'sent'
      return HttpResponse.json(view(r, me))
    })),

  http.post(u('/events'), async ({ request }) => {
    const me = whoami(request)
    if (!me) return fail(401, 'Not signed in')
    const e = (await request.json()) as EventIn
    if (e.case_id) {
      const r = records.get(e.case_id)
      if (!r || !canOpen(r, me)) return fail(403, 'Cannot log events for this card')
    }
    events.push({ ...e, user: me.id })
    return new HttpResponse(null, { status: 204 })
  }),

  // live demo endpoints are stubbed in the real API too
  http.post(u('/referrals'), () => fail(501, 'Not implemented')),
  http.get(u('/referrals/:job'), () => fail(501, 'Not implemented')),
]
