// What still stands between the owner and Send - a reading aid; the API's 422 is the authority.
import type { CardView, Outcome, SpecialistInput, Tier } from '../api/schema'

const TIERS: Tier[] = ['emergent', 'urgent', 'soon', 'routine']

export function missingForSend(
  view: CardView, d: SpecialistInput, outcome: Outcome | null, redirectTo: string, question: string,
): string[] {
  const out: string[] = []
  if (!outcome) out.push('Choose an outcome.')
  if (!d.urgency_confirmed) out.push('Confirm the urgency (top of the card).')
  else if (TIERS.indexOf(d.urgency_confirmed) > TIERS.indexOf(view.card.urgency.floor) && !d.urgency_note?.trim()) {
    out.push('Say why the urgency is below the red-flag floor (top of the card).')
  }
  if (outcome === 'econsult_answer' && !d.interim_plan_text.trim()) out.push('Write the interim plan: it is the answer.')
  if (outcome === 'redirect' && !redirectTo) out.push('Pick where to redirect.')
  if (outcome === 'request_info' && !question.trim()) out.push('Write the question for the PCP.')
  return out
}
