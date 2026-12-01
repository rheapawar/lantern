import { useEffect, useState } from 'react'

// A counter that goes up every `everyMs` while the tab is visible, and as soon as the tab is shown or focused
// again. Put it in a data effect's dependencies so lists pick up changes made by other people (a new PCP
// referral, a colleague's send) without a reload. Hidden tabs don't poll.
export const AUTO_REFRESH_MS = 10_000

export function useAutoRefresh(everyMs: number = AUTO_REFRESH_MS): number {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const bump = () => { if (document.visibilityState === 'visible') setTick((t) => t + 1) }
    const id = window.setInterval(bump, everyMs)
    document.addEventListener('visibilitychange', bump)
    window.addEventListener('focus', bump)
    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', bump)
      window.removeEventListener('focus', bump)
    }
  }, [everyMs])
  return tick
}
