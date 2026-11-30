// Mock records, built from the RECORDED API responses in samples/views/ (contract 0.5), one per case.
// A recorded view is what GET /cards/{id} returned for one user; the workflow part (owner, tags, comments,
// suggestions, input, state, sent) is the same for everyone, so any view of a case gives its record.
// Viewer-dependent fields (my_relation, can_edit, can_assign) and days_waiting are computed per request.
// Every state the brief asks for is covered by a sample now (see samples/README.md), so there are no
// hand-made variants; a card in samples/cards/ without a recorded view gets plain workflow defaults.
import type { Card, CardView, PcpReferral, DemoPatient, Job, SpecialistInput } from '../api/schema'
import { ref } from './users'

export type MockRecord = Omit<CardView, 'my_relation' | 'can_edit' | 'can_assign' | 'days_waiting'>
  & Required<Pick<CardView, 'tags' | 'comments' | 'suggestions' | 'tag_suggestions'>>

const views = import.meta.glob<CardView>('../../../samples/views/*.json', { eager: true, import: 'default' })
const cards = import.meta.glob<Card>('../../../samples/cards/*.json', { eager: true, import: 'default' })

export const recorded = {
  views: Object.fromEntries(
    Object.entries(views).map(([path, v]) => [path.split('/').pop()!.replace('.json', ''), v]),
  ) as Record<string, CardView>, // key: "<case>__<user>"
  queues: Object.fromEntries(
    Object.entries(import.meta.glob<unknown>('../../../samples/queue/*.json', { eager: true, import: 'default' }))
      .map(([path, v]) => [path.split('/').pop()!.replace('.json', ''), v]),
  ), // key: "<view>__<user>"
  patients: Object.values(import.meta.glob<DemoPatient[]>('../../../samples/pcp/patients.json', { eager: true, import: 'default' }))[0] ?? [],
  // the recorded live card is already sent, so this is the one the mock must reproduce
  myReferralsWithReply: Object.values(import.meta.glob<PcpReferral[]>('../../../samples/pcp/my_referrals_with_reply.json', { eager: true, import: 'default' }))[0] ?? [],
  jobDone: Object.values(import.meta.glob<Job>('../../../samples/pcp/job_done.json', { eager: true, import: 'default' }))[0],
}

export const emptyInput = (): SpecialistInput => ({
  selected_tests: [], selected_options: [], interim_plan_text: '', chosen_fit: null,
  urgency_confirmed: null, urgency_note: '',
})

function fromView(v: CardView): MockRecord {
  const rest: Partial<CardView> = structuredClone(v)
  delete rest.my_relation
  delete rest.can_edit
  delete rest.can_assign
  delete rest.days_waiting
  return {
    ...(rest as Omit<CardView, 'my_relation' | 'can_edit' | 'can_assign' | 'days_waiting'>),
    tags: rest.tags ?? [],
    comments: rest.comments ?? [],
    suggestions: rest.suggestions ?? [],
    tag_suggestions: rest.tag_suggestions ?? [],
  }
}

// fallback for a card with no recorded view: what the API does for a new card
function fromCard(card: Card): MockRecord {
  const owner = card.requested_specialist ? ref(card.requested_specialist) : null
  return {
    card: structuredClone(card),
    received_at: new Date().toISOString(),
    owner,
    requested_specialist: owner,
    referred_by: null,
    specialist: { ...emptyInput(), selected_tests: card.tests.filter((t) => t.prechecked).map((t) => t.id) },
    state: 'new',
    sent: null,
    tags: [], comments: [], suggestions: [], tag_suggestions: [],
  }
}

function build(): Map<string, MockRecord> {
  const out = new Map<string, MockRecord>()
  for (const v of Object.values(recorded.views)) {
    if (!out.has(v.card.case_id)) out.set(v.card.case_id, fromView(v))
  }
  for (const c of Object.values(cards)) {
    if (!out.has(c.case_id)) out.set(c.case_id, fromCard(c))
  }
  return out
}

export let records = build()

// tests reset between cases so one test's edits don't leak into the next
export function resetRecords(): void {
  records = build()
}
