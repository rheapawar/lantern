// Mock records: every samples/cards/*.json wrapped with workflow defaults, plus hand-made variants
// for states the samples don't cover. Viewer-dependent fields (my_relation, can_edit, can_assign)
// are computed per request in handlers.ts.
import type { Card, Comment, CardState, SpecialistInput, Suggestion, Tag, Tier } from '../api/schema'
import type { CardView } from '../api/schema'
import { ref } from './users'

export type MockRecord = Omit<CardView, 'my_relation' | 'can_edit' | 'can_assign' | 'days_waiting'>
  & Required<Pick<CardView, 'tags' | 'comments' | 'suggestions' | 'tag_suggestions'>>

const samples = import.meta.glob<Card>('../../../samples/cards/*.json', { eager: true, import: 'default' })

const DAY = 86_400_000
const now = Date.now()
const iso = (msAgo: number) => new Date(now - msAgo).toISOString()

export const emptyInput = (): SpecialistInput => ({
  selected_tests: [], selected_options: [], interim_plan_text: '', chosen_fit: null, urgency_confirmed: null,
})

const clone = <T,>(x: T): T => structuredClone(x)

function base(card: Card, daysAgo: number, extra: Partial<MockRecord> = {}): MockRecord {
  return {
    card,
    received_at: iso(daysAgo * DAY + 3 * 3_600_000),
    owner: card.requested_specialist ? ref(card.requested_specialist) : null,
    requested_specialist: card.requested_specialist ? ref(card.requested_specialist) : null,
    specialist: card.specialist ? clone(card.specialist) : emptyInput(),
    state: 'new',
    sent: null,
    tags: [],
    comments: [],
    suggestions: [],
    tag_suggestions: [],
    ...extra,
  }
}

// Strip everything the model produced, as the engine does when the model output didn't verify.
function withoutModel(card: Card, status: 'needs_manual_review' | 'error', problems: string[]): Card {
  const c = clone(card)
  c.status = status
  c.summary = null
  c.cited_facts = []
  c.missing_info = []
  c.warnings = []
  c.problems = problems
  c.urgency = {
    ...c.urgency,
    model: null,
    model_flags: [],
    final: c.urgency.floor,
    set_by: 'floor',
    advise_er: c.urgency.floor === 'emergent',
    reason: c.urgency.checklist_flags?.length
      ? `Checklist: ${c.urgency.checklist_flags.map((f) => f.text).join('; ')}`
      : 'No checklist flags matched.',
  }
  c.tests = c.tests.map((t) => ({ ...t, include: null, why: null }))
  c.options = c.options.map((o) => ({ ...o, relevant: null, why: null }))
  c.fit = { ...c.fit, suggested: null, reason: null }
  return c
}

function sample(id: string): Card {
  const c = Object.entries(samples).find(([path]) => path.endsWith(`/${id}.json`))?.[1]
  if (!c) throw new Error(`mock: samples/cards/${id}.json not found`)
  return clone(c)
}

const RANK: Tier[] = ['routine', 'soon', 'urgent', 'emergent']

function build(): MockRecord[] {
  const out: MockRecord[] = []

  // --- the samples as-is (c009 aside), unassigned unless the PCP named someone
  const days: Record<string, number> = { c001: 2, c002: 9, c017: 5, c028: 0 }
  for (const [path, card] of Object.entries(samples)) {
    const id = path.split('/').pop()!.replace('.json', '')
    if (id === 'c009') continue
    out.push(base(clone(card), days[id] ?? 3))
  }

  // --- c009: PCP asked for Dr. Lindqvist, so she owns it
  const c009 = sample('c009')
  c009.requested_specialist = 'dr-lindqvist'
  out.push(base(c009, 4))

  // --- engine status variants: all model fields null/empty, code parts kept
  out.push(base(withoutModel({ ...sample('c002'), case_id: 'c002-review' }, 'needs_manual_review',
    ["fit.suggested 'general_cardiology' cites a fact not in the chart", 'urgency_reason quotes words not in the note']), 6))
  out.push(base(withoutModel({ ...sample('c017'), case_id: 'c017-error' }, 'error',
    ['model call failed after 3 attempts: timeout']), 1))

  // --- model raised urgency above the checklist floor
  const raised = { ...sample('c002'), case_id: 'c002-raised' }
  const up = RANK[RANK.indexOf(raised.urgency.floor) + 1] ?? raised.urgency.floor
  raised.urgency = {
    ...raised.urgency,
    model: up,
    final: up,
    set_by: 'model',
    advise_er: up === 'emergent',
    reason: 'Symptoms described as progressing over the past week; earlier review than the checklist floor is reasonable.',
  }
  out.push(base(raised, 3, { owner: ref('dr-okafor') }))

  // --- a sent card (book_visit), owned by Dr. Haddad
  const sentCard = { ...sample('c017'), case_id: 'c017-sent' }
  const sentInput: SpecialistInput = {
    selected_tests: sentCard.tests.filter((t) => t.prechecked).map((t) => t.id),
    selected_options: sentCard.options.slice(0, 1).map((o) => o.id),
    interim_plan_text: 'Please arrange the tests ticked above before the visit. We will see the patient in clinic.',
    chosen_fit: sentCard.fit.suggested ?? Object.keys(sentCard.fit.choices)[0],
    urgency_confirmed: sentCard.urgency.final,
  }
  out.push(base(sentCard, 12, {
    owner: ref('dr-haddad'),
    specialist: clone(sentInput),
    state: 'sent' as CardState,
    sent: {
      at: iso(DAY), by: ref('dr-haddad'), outcome: 'book_visit', message: 'Booked into next available HF clinic.',
      question: null, redirect_to: null, specialist: clone(sentInput),
    },
  }))

  // --- collaboration: tags + comments + a pending suggestion, owned by Dr. Okafor
  const collab = { ...sample('c001'), case_id: 'c001-collab' }
  const firstUnticked = collab.tests.find((t) => !t.prechecked)?.id
  const tags: Tag[] = [{ user: ref('dr-moreau'), by: ref('dr-okafor'), at: iso(DAY), note: 'Worth a look for invasive route?' }]
  const comments: Comment[] = [
    { id: 'cm1', author: ref('dr-okafor'), at: iso(DAY), text: 'Leaning towards CCTA before the visit.' },
    { id: 'cm2', author: ref('dr-moreau'), at: iso(DAY / 2), text: 'Agree, and confirm kidney function first.' },
  ]
  const suggestions: Suggestion[] = [{
    id: 'sg1', author: ref('dr-moreau'), at: iso(DAY / 2), status: 'pending', note: 'Add this before the visit.',
    changes: { selected_tests: firstUnticked ? [firstUnticked] : [] }, decided_at: null, decided_by: null,
  }]
  out.push(base(collab, 2, {
    owner: ref('dr-okafor'),
    state: 'in_progress',
    tags, comments, suggestions,
    tag_suggestions: [{
      subspecialty: 'interventional', reason: "'interventional' is one of this card's fit choices",
      candidates: [ref('dr-moreau')],
    }],
  }))

  return out
}

export const records = new Map<string, MockRecord>(build().map((r) => [r.card.case_id, r]))
