import type { User } from '../api/schema'

// Placeholder for the PCP app (brief v2 step 7): new referral + my referrals.
// A PCP never sees specialist cards, so nothing here links to them.
export function PcpHome({ me }: { me: User }) {
  return (
    <div className="empty-state">
      <h2>Hello, {me.name}</h2>
      <p>The referral form and “My referrals” arrive in a later step.</p>
    </div>
  )
}
