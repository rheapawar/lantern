import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useAutoRefresh } from '../ui/useAutoRefresh'
import { api, ApiError } from '../api/client'
import type { QueueRow, QueueState, QueueView, User } from '../api/schema'
import { QueueList } from './QueueList'
import { splitPinned } from './format'
import './queue.css'

const VIEW_LABEL: Record<QueueView, string> = {
  mine: 'Mine',
  tagged: 'Tagged',
  unassigned: 'Unassigned',
  all: 'All',
}
const STATES: { id: QueueState; label: string }[] = [
  { id: 'open', label: 'Open' },
  { id: 'sent', label: 'Sent' },
  { id: 'any', label: 'Everything' },
]

// 'unassigned' and 'all' are for triage leads only (README; others get 403), so others don't see the tabs.
function viewsFor(me: User): QueueView[] {
  return me.role === 'triage_lead' ? ['mine', 'tagged', 'unassigned', 'all'] : ['mine', 'tagged']
}

type Load =
  | { kind: 'loading' }
  | { kind: 'ok'; rows: QueueRow[] }
  | { kind: 'error'; message: string }

export function QueueScreen({ me }: { me: User }) {
  const views = viewsFor(me)
  const [view, setView] = useState<QueueView>(me.role === 'triage_lead' ? 'unassigned' : 'mine')
  const [state, setState] = useState<QueueState>('open')
  const [load, setLoad] = useState<Load>({ kind: 'loading' })
  const tabRefs = useRef<Partial<Record<QueueView, HTMLButtonElement | null>>>({})
  // re-fetch every few seconds and when the tab comes back, so new referrals show up without a reload
  const tick = useAutoRefresh()
  const [manual, setManual] = useState(0)
  const shown = useRef<string | null>(null)          // which view+state the rows on screen belong to

  useEffect(() => {
    let live = true
    const key = `${view}|${state}`
    const fresh = shown.current !== key               // a different list: show "Loading…" and log the view
    if (fresh) setLoad({ kind: 'loading' })
    api.queue(view, state).then(
      (rows) => {
        if (!live) return
        setLoad({ kind: 'ok', rows })
        shown.current = key
        if (fresh) api.event({ type: 'queue_viewed', at: new Date().toISOString() }).catch(() => {})
      },
      (e: unknown) => {
        if (!live) return
        if (!fresh) return                            // a background refresh failed: keep the rows on screen
        const msg = e instanceof ApiError ? `${e.message} (${e.status})` : 'Could not reach the server.'
        setLoad({ kind: 'error', message: msg })
      },
    )
    return () => { live = false }
  }, [view, state, tick, manual])

  // arrow keys move between tabs (WAI-ARIA tabs pattern)
  function onTabKey(e: KeyboardEvent<HTMLButtonElement>) {
    const i = views.indexOf(view)
    let next: QueueView | undefined
    if (e.key === 'ArrowRight') next = views[(i + 1) % views.length]
    else if (e.key === 'ArrowLeft') next = views[(i - 1 + views.length) % views.length]
    else if (e.key === 'Home') next = views[0]
    else if (e.key === 'End') next = views[views.length - 1]
    if (!next) return
    e.preventDefault()
    setView(next)
    tabRefs.current[next]?.focus()
  }

  const { pinned, rest } = load.kind === 'ok' ? splitPinned(load.rows) : { pinned: [], rest: [] }
  const count = pinned.length + rest.length

  return (
    <div className="queue">
      <div className="queue-head">
        <div>
          <p className="eyebrow">Specialist queue –</p>
          <h1 className="queue-title">Referrals</h1>
        </div>
        <div className="seg" role="group" aria-label="Show">
          {STATES.map((s) => (
            <button
              key={s.id}
              type="button"
              className="seg-btn"
              aria-pressed={state === s.id}
              onClick={() => setState(s.id)}
            >
              {s.label}
            </button>
          ))}
        </div>
        <button type="button" className="btn" onClick={() => setManual((m) => m + 1)}>Refresh</button>
      </div>

      <div role="tablist" aria-label="Queue" className="tabs">
        {views.map((v) => (
          <button
            key={v}
            ref={(el) => { tabRefs.current[v] = el }}
            role="tab"
            id={`tab-${v}`}
            aria-selected={view === v}
            aria-controls="queue-panel"
            tabIndex={view === v ? 0 : -1}
            className="tab"
            onClick={() => setView(v)}
            onKeyDown={onTabKey}
          >
            {VIEW_LABEL[v]}
          </button>
        ))}
      </div>

      <div id="queue-panel" role="tabpanel" aria-labelledby={`tab-${view}`} className="queue-panel">
        {load.kind === 'loading' && <p className="queue-note" aria-live="polite">Loading…</p>}
        {load.kind === 'error' && <p className="error-box" role="alert">{load.message}</p>}
        {load.kind === 'ok' && count === 0 && (
          <div className="empty-state"><p>Nothing here right now.</p></div>
        )}
        {load.kind === 'ok' && count > 0 && (
          <>
            <p className="queue-note">{count} {count === 1 ? 'referral' : 'referrals'}</p>
            <QueueList pinned={pinned} rest={rest} />
          </>
        )}
      </div>
    </div>
  )
}
