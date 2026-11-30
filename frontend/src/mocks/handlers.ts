// Mock API (contract 0.5). Permission rules follow the who-can-do-what table in lantern/api/README.md;
// status codes go 401 -> 404 (unknown card, before permission) -> 403 -> 409 (sent) -> 422.
// Cards come from the recorded API responses in samples/ (see data.ts). State lives in memory and
// resets on page reload.
import { http, HttpResponse, type DefaultBodyType, type StrictRequest } from 'msw'
import { API_BASE_URL } from '../config'
import type {
  CardView, CommentIn, EventIn, InputPatch, Job, PcpReferral, QueueRow, QueueState, QueueView, ReferralIn, SendIn,
  SpecialistInput, SuggestionIn, TagIn, Tier, User,
} from '../api/schema'
import { emptyInput, records, recorded, type MockRecord } from './data'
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
const isPcp = (me: User) => me.role === 'pcp'
const isSent = (r: MockRecord) => r.state === 'sent'
const canOpen = (r: MockRecord, me: User) => isLead(me) || relation(r, me) !== 'none'
const daysWaiting = (r: MockRecord) => Math.max(0, Math.floor((Date.now() - Date.parse(r.received_at)) / 86_400_000))

function view(r: MockRecord, me: User): CardView {
  const rel = relation(r, me)
  return structuredClone({
    ...r,
    days_waiting: daysWaiting(r),
    my_relation: rel,
    can_edit: rel === 'owner' && !isSent(r),
    can_assign: isLead(me),
  })
}

// when the model failed, the API's summary is the note's first sentence, cut at a word under 200 chars
function fallbackSummary(note: string): string {
  const first = (note.trim().split(/(?<=\.)\s/)[0] ?? note).trim()
  if (first.length <= 200) return first
  const cut = first.slice(0, 200)
  return `${cut.slice(0, cut.lastIndexOf(' ')).trimEnd()}…`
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
    summary: c.summary ?? fallbackSummary(c.note),
    status: c.status,
    state: r.state,
    days_waiting: daysWaiting(r),
    owner: r.owner ?? null,
    requested_specialist: r.requested_specialist ?? null,
    referred_by: r.referred_by ?? null,
    tagged: r.tags.map((t) => t.user),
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
  if (isSent(ctx.r)) return fail(409, 'This card was already sent and is locked')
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
  if (p.chosen_fit != null) s.chosen_fit = p.chosen_fit
  if (p.urgency_confirmed != null) s.urgency_confirmed = p.urgency_confirmed
  if (p.urgency_note != null) s.urgency_note = p.urgency_note
  if (r.state === 'new') r.state = 'in_progress'
}

const isClinician = (id: string) => {
  const usr = findUser(id)
  return !!usr && usr.role !== 'pcp'
}

export const handlers = [
  http.get(u('/me'), ({ request }) => {
    const me = whoami(request)
    return me ? HttpResponse.json(me) : fail(401, 'Not signed in')
  }),

  // clinicians only: PCPs can't be tagged or assigned
  http.get(u('/specialists'), ({ request }) =>
    whoami(request) ? HttpResponse.json(USERS.filter((x) => x.role !== 'pcp')) : fail(401, 'Not signed in')),

  http.get(u('/queue'), ({ request }) => {
    const me = whoami(request)
    if (!me) return fail(401, 'Not signed in')
    if (isPcp(me)) return fail(403, 'PCPs don’t have a queue')
    const q = new URL(request.url).searchParams
    const v = (q.get('view') ?? 'mine') as QueueView
    const st = (q.get('state') ?? 'open') as QueueState
    if ((v === 'unassigned' || v === 'all') && !isLead(me)) return fail(403, `Only triage leads see '${v}'`)
    const rows = [...records.values()]
      .filter((r) => st === 'any' || (st === 'sent' ? isSent(r) : !isSent(r)))
      .filter((r) => {
        const rel = relation(r, me)
        if (v === 'mine') return rel === 'owner'
        if (v === 'tagged') return rel === 'tagged'
        if (v === 'unassigned') return !r.owner
        return true
      })
      .map((r) => row(r, me))
      .sort((a, b) => RANK[a.tier] - RANK[b.tier] || b.days_waiting - a.days_waiting)
    return HttpResponse.json(rows)
  }),

  http.get(u('/cards/:id'), ({ request, params }) =>
    withCard(request, params.id as string, ({ me, r }) => HttpResponse.json(view(r, me)))),

  http.post(u('/cards/:id/assign'), ({ request, params }) =>
    withCard(request, params.id as string, async ({ me, r }) => {
      if (!isLead(me)) return fail(403, 'Only triage leads can assign')
      if (isSent(r)) return fail(409, 'This card was already sent and is locked')
      const { user_id } = (await request.json()) as { user_id: string }
      if (!isClinician(user_id)) return fail(422, `'${user_id}' is not a specialist`)
      r.owner = ref(user_id)
      r.tags = r.tags.filter((t) => t.user.id !== user_id) // the new owner is dropped from the tags
      return HttpResponse.json(view(r, me))
    })),

  // still allowed after sending
  http.post(u('/cards/:id/comments'), ({ request, params }) =>
    withCard(request, params.id as string, async ({ me, r }) => {
      const { text } = (await request.json()) as CommentIn
      if (!text?.trim()) return fail(422, 'Comment text is empty')
      r.comments.push({ id: nextId('cm'), author: ref(me.id), at: new Date().toISOString(), text })
      return HttpResponse.json(view(r, me))
    })),

  // still allowed after sending; tagging the owner is refused; re-tagging is a no-op
  http.post(u('/cards/:id/tags'), ({ request, params }) =>
    withCard(request, params.id as string, async ({ me, r }) => {
      if (!isLead(me) && relation(r, me) !== 'owner') return fail(403, 'Only the owner or a triage lead can tag')
      const { user_id, note } = (await request.json()) as TagIn
      if (!isClinician(user_id)) return fail(422, `'${user_id}' is not a specialist`)
      if (r.owner?.id === user_id) return fail(422, 'The owner can’t be tagged')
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
      return HttpResponse.json(view(r, me))
    })),

  // PUT replaces the whole input; a draft may lack the urgency note (send checks it)
  http.put(u('/cards/:id/specialist'), ({ request, params }) =>
    withCard(request, params.id as string, async (ctx) => {
      const denied = ownerEdit(ctx)
      if (denied) return denied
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
      if (isSent(r)) return fail(409, 'This card was already sent and is locked')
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
      const s = r.specialist
      const b = (await request.json()) as SendIn
      if (!s.urgency_confirmed) return fail(422, 'Confirm the urgency before sending')
      if (RANK[s.urgency_confirmed] > RANK[r.card.urgency.floor] && !s.urgency_note?.trim()) {
        return fail(422, 'Urgency is below the red-flag floor: add an urgency note saying why')
      }
      if (b.outcome === 'econsult_answer' && !s.interim_plan_text.trim()) {
        return fail(422, 'An eConsult answer needs interim plan text')
      }
      if (b.outcome === 'redirect' && !(b.redirect_to && b.redirect_to in r.card.fit.choices)) {
        return fail(422, 'Redirect needs redirect_to set to one of the fit choices')
      }
      if (b.outcome === 'request_info' && !b.question?.trim()) return fail(422, 'Request info needs a question')
      r.sent = {
        at: new Date().toISOString(), by: ref(me.id), outcome: b.outcome, message: b.message ?? null,
        question: b.question ?? null, redirect_to: b.redirect_to ?? null, specialist: structuredClone(s),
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

  // ---- PCP side (thin stand-in for the EHR); served from samples/pcp/ ----
  http.get(u('/referrals/patients'), ({ request }) => {
    const me = whoami(request)
    if (!me) return fail(401, 'Not signed in')
    if (!isPcp(me) && !isLead(me)) return fail(403, 'PCPs and triage leads only')
    return HttpResponse.json(recorded.patients)
  }),

  // no recorded sample: the reasons on the cards we have, de-duplicated, in first-seen order
  http.get(u('/referrals/reasons'), ({ request }) => {
    const me = whoami(request)
    if (!me) return fail(401, 'Not signed in')
    if (!isPcp(me) && !isLead(me)) return fail(403, 'PCPs and triage leads only')
    const seen = new Map<string, string>()
    for (const r of records.values()) seen.set(r.card.reason_id, r.card.reason_label)
    return HttpResponse.json([...seen].map(([id, label]) => ({ id, label })))
  }),

  // computed from the cards, so a specialist's reply in this session shows up for the PCP
  http.get(u('/referrals/mine'), ({ request }) => {
    const me = whoami(request)
    if (!me) return fail(401, 'Not signed in')
    if (!isPcp(me)) return fail(403, 'PCPs only')
    const mine = [...records.values()]
      .filter((r) => r.referred_by?.id === me.id)
      .sort((a, b) => Date.parse(b.received_at) - Date.parse(a.received_at))
      .map((r): PcpReferral => ({
        case_id: r.card.case_id,
        reason_label: r.card.reason_label,
        submitted_at: r.received_at,
        state: r.state,
        requested_specialist: r.requested_specialist ?? null,
        handled_by: r.owner ?? null,
        reply: r.sent ? {
          outcome: r.sent.outcome, at: r.sent.at, by: r.sent.by,
          urgency: r.sent.specialist.urgency_confirmed ?? null,
          question: r.sent.question ?? null, message: r.sent.message ?? null, redirect_to: r.sent.redirect_to ?? null,
          plan_text: r.sent.specialist.interim_plan_text,
          tests_requested: (r.sent.specialist.selected_tests ?? []).map((t) => r.card.tests.find((x) => x.id === t)?.name ?? t),
          options_chosen: (r.sent.specialist.selected_options ?? []).map((o) => r.card.options.find((x) => x.id === o)?.text ?? o),
        } : null,
      }))
    return HttpResponse.json(mine)
  }),

  // A job moves queued -> running -> done one step per poll. When done, a card appears in the queue,
  // made from a recorded sample card with the same reason (the mock has no engine), with the PCP's note.
  http.post(u('/referrals'), async ({ request }) => {
    const me = whoami(request)
    if (!me) return fail(401, 'Not signed in')
    if (!isPcp(me)) return fail(403, 'PCPs only')
    const b = (await request.json()) as ReferralIn
    const len = b.note?.trim().length ?? 0
    if (len < 20 || len > 4000) return fail(422, 'note: 20-4000 characters')
    if (!recorded.patients.some((p) => p.patient_id === b.patient_id)) return fail(422, `Unknown patient '${b.patient_id}'`)
    if (b.requested_specialist && !isClinician(b.requested_specialist)) {
      return fail(422, `'${b.requested_specialist}' is not a specialist`)
    }
    const job: Job = {
      job_id: nextId('job'), status: 'queued', case_id: null, error: null,
      reason: b.reason, submitted_by: ref(me.id), submitted_at: new Date().toISOString(),
    }
    jobs.set(job.job_id, job)
    pendingReferrals.set(job.job_id, b)
    return HttpResponse.json(job, { status: 202 })
  }),

  http.get(u('/referrals/:job'), ({ request, params }) => {
    const me = whoami(request)
    if (!me) return fail(401, 'Not signed in')
    const job = jobs.get(params.job as string)
    if (!job) return fail(404, `No job ${params.job as string}`)
    if (!isLead(me) && job.submitted_by.id !== me.id) return fail(403, 'Not your referral')
    if (job.status === 'queued') job.status = 'running'
    else if (job.status === 'running') finishJob(job)
    return HttpResponse.json(job)
  }),
]

const jobs = new Map<string, Job>(recorded.jobDone ? [[recorded.jobDone.job_id, recorded.jobDone]] : [])
const pendingReferrals = new Map<string, ReferralIn>()

function finishJob(job: Job) {
  const b = pendingReferrals.get(job.job_id)
  pendingReferrals.delete(job.job_id)
  const template = [...records.values()].find((r) => r.card.reason_id === b?.reason)
  if (!b || !template) {
    job.status = 'failed'
    job.error = `No pathway for reason '${b?.reason ?? '?'}'`
    return
  }
  const case_id = `live-${job.job_id}`
  const card = structuredClone(template.card)
  card.case_id = case_id
  card.note = b.note
  card.requested_specialist = b.requested_specialist ?? null
  const owner = b.requested_specialist ? ref(b.requested_specialist) : null
  records.set(case_id, {
    card,
    received_at: new Date().toISOString(),
    owner,
    requested_specialist: owner,
    referred_by: job.submitted_by,
    specialist: { ...emptyInput(), selected_tests: card.tests.filter((t) => t.prechecked).map((t) => t.id) },
    state: 'new',
    sent: null,
    tags: [], comments: [], suggestions: [], tag_suggestions: [],
  })
  job.status = 'done'
  job.case_id = case_id
}
