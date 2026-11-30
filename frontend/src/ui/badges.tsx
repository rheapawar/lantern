import type { Tier } from '../api/schema'
import { TIER_LABEL, statusLabel } from '../queue/format'
import './badges.css'

// Tier is always written out; colour only reinforces it.
export function TierBadge({ tier }: { tier: Tier }) {
  return <span className={`tier tier-${tier}`}>{TIER_LABEL[tier]}</span>
}

export function StatusChip({ status }: { status: string }) {
  const kind = status === 'verified' ? 'ok' : status === 'error' ? 'bad' : 'warn'
  return (
    <span className={`status status-${kind}`} title="Engine status">
      <span aria-hidden="true">{kind === 'ok' ? '✓' : '!'}</span> {statusLabel(status)}
    </span>
  )
}
