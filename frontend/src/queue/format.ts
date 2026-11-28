// Display helpers for queue rows. Pure functions, no permission logic.
import type { QueueRow, Tier } from '../api/schema'

export const TIER_LABEL: Record<Tier, string> = {
  emergent: 'Emergent',
  urgent: 'Urgent',
  soon: 'Soon',
  routine: 'Routine',
}

export const STATE_LABEL: Record<QueueRow['state'], string> = {
  new: 'New',
  in_progress: 'In progress',
  waiting_on_pcp: 'Waiting on PCP',
  sent: 'Sent',
}

// engine status is a free string in the spec; known values get friendly labels
export function statusLabel(status: string): string {
  if (status === 'verified') return 'Verified'
  if (status === 'needs_manual_review') return 'Needs manual review'
  if (status === 'error') return 'Engine error'
  return status
}

export function ageSex(r: Pick<QueueRow, 'age' | 'sex'>): string {
  return [r.age != null ? String(r.age) : null, r.sex ?? null].filter(Boolean).join(' · ')
}

export function daysLabel(n: number): string {
  if (n <= 0) return 'Today'
  return n === 1 ? '1 day' : `${n} days`
}

const isPinned = (r: QueueRow) => r.tier === 'emergent' || r.advise_er

// Emergent rows go on top; everything else keeps the order the API returned.
export function splitPinned(rows: QueueRow[]): { pinned: QueueRow[]; rest: QueueRow[] } {
  return { pinned: rows.filter(isPinned), rest: rows.filter((r) => !isPinned(r)) }
}
