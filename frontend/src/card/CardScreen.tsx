import { useCallback, useEffect, useState } from 'react'
import { api, ApiError } from '../api/client'
import type { CardView } from '../api/schema'
import { track } from '../events'
import { STATE_LABEL, ageSex, daysLabel, statusLabel } from '../queue/format'
import { StatusChip } from '../ui/badges'
import { CardTop } from './CardTop'
import { ChartPanel } from './ChartPanel'
import { PlanPanel } from './PlanPanel'
import { useDraft, type SaveState } from './useDraft'
import './card.css'

type Load = { kind: 'loading' } | { kind: 'ok'; view: CardView } | { kind: 'error'; message: string }

const OUTCOME_LABEL = {
  book_visit: 'Book a visit',
  econsult_answer: 'eConsult answer',
  redirect: 'Redirected',
  request_info: 'Asked the PCP for information',
} as const

export function CardScreen({ id }: { id: string }) {
  const [load, setLoad] = useState<Load>({ kind: 'loading' })

  useEffect(() => {
    let live = true
    setLoad({ kind: 'loading' })
    api.card(id).then(
      (view) => { if (live) setLoad({ kind: 'ok', view }) },
      (e: unknown) => {
        if (!live) return
        const msg = e instanceof ApiError
          ? (e.status === 403 ? 'You can’t open this card. Ask the owner or a triage lead to tag you.' : `${e.message} (${e.status})`)
          : 'Could not reach the server.'
        setLoad({ kind: 'error', message: msg })
      },
    )
    return () => { live = false }
  }, [id])

  // card_opened / card_closed, including when the tab is closed
  useEffect(() => {
    if (load.kind !== 'ok') return
    track('card_opened', id)
    const onHide = () => track('card_closed', id)
    window.addEventListener('pagehide', onHide)
    return () => {
      window.removeEventListener('pagehide', onHide)
      track('card_closed', id)
    }
  }, [id, load.kind])

  const setView = useCallback((view: CardView) => setLoad({ kind: 'ok', view }), [])
  // A save got 409: the card was sent elsewhere. Reload it in place, and keep the notice here because the
  // reloaded (sent) card remounts and would otherwise lose it.
  const [lockedNotice, setLockedNotice] = useState<string | null>(null)
  const onLocked = useCallback(() => {
    setLockedNotice('This card was sent while you were editing, so it is locked. Your last change was not saved.')
    api.card(id).then(setView, () => {})
  }, [id, setView])

  if (load.kind === 'loading') return <p className="muted" aria-live="polite">Loading card…</p>
  if (load.kind === 'error') {
    return (
      <div>
        <p><a href="#/">← Back to queue</a></p>
        <p className="error-box" role="alert">{load.message}</p>
      </div>
    )
  }
  // a new key when the card becomes sent resets the draft to the frozen copy
  return (
    <LoadedCard
      key={load.view.sent ? 'sent' : 'open'}
      view={load.view}
      setView={setView}
      onLocked={onLocked}
      lockedNotice={lockedNotice}
    />
  )
}

function SaveBar({ save, retry }: { save: SaveState; retry: () => void }) {
  if (save.kind === 'error') {
    return (
      <div className="error-box save-error" role="alert">
        <span>{save.message}</span>
        {save.status !== 409 && <button type="button" className="btn" onClick={retry}>Retry save</button>}
      </div>
    )
  }
  const text =
    save.kind === 'pending' ? 'Unsaved changes…'
    : save.kind === 'saving' ? 'Saving…'
    : save.kind === 'saved' ? `Saved ${save.at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
    : 'Changes save automatically.'
  const cls = save.kind === 'saved' ? ' is-saved' : save.kind === 'pending' || save.kind === 'saving' ? ' is-busy' : ''
  return <p className={`savebar${cls}`} aria-live="polite"><span className="dot" aria-hidden="true" />{text}</p>
}

interface LoadedProps {
  view: CardView
  setView: (v: CardView) => void
  onLocked: () => void
  lockedNotice: string | null
}

function LoadedCard({ view, setView, onLocked, lockedNotice }: LoadedProps) {
  const { card } = view
  const verified = card.status === 'verified'
  const cited = new Set(verified ? (card.cited_facts ?? []).map((f) => f.fact) : [])
  const editable = view.can_edit
  const { draft, update, save, retry } = useDraft(view, setView, onLocked)
  const edit = { view, verified, draft, editable, update }

  return (
    <article className="card-screen">
      <p className="crumb"><a href="#/">← Queue</a></p>
      <header className="card-head">
        <div>
          <p className="eyebrow">{card.specialty} · <span className="case-id">{card.case_id}</span></p>
          <h1 className="card-title">{card.reason_label}</h1>
          <p className="card-sub">
            {[ageSex(card), `${daysLabel(view.days_waiting)} waiting`].filter(Boolean).join(' · ')}
          </p>
        </div>
        <dl className="card-meta">
          <div><dt>Owner</dt><dd>{view.owner?.name ?? <em>Unassigned</em>}</dd></div>
          <div><dt>State</dt><dd>{STATE_LABEL[view.state]}</dd></div>
          <div><dt>Engine</dt><dd><StatusChip status={card.status} /></dd></div>
        </dl>
      </header>

      {lockedNotice && <p className="error-box" role="alert">{lockedNotice}</p>}
      {editable
        ? <SaveBar save={save} retry={() => void retry()} />
        : !view.sent && <p className="readonly-note">Read only. Only the card’s owner can change it.</p>}

      {!verified && (
        <div className="banner banner-warn" role="status">
          <strong>{statusLabel(card.status)}.</strong> The model’s output did not pass checks, so this card shows
          only what plain code produced: the checklist floor and flags, pathway tests and options, and the chart.
          {card.problems && card.problems.length > 0 && (
            <ul>{card.problems.map((p, i) => <li key={i}>{p}</li>)}</ul>
          )}
        </div>
      )}

      {view.sent && (
        <div className="banner banner-sent" role="status">
          <strong>Sent</strong> {new Date(view.sent.at).toLocaleString()} by {view.sent.by.name}:{' '}
          {OUTCOME_LABEL[view.sent.outcome]}
          {view.sent.redirect_to && <> to {card.fit.choices[view.sent.redirect_to] ?? view.sent.redirect_to}</>}
          {view.sent.question && <> — “{view.sent.question}”</>}
          . The card is locked.
        </div>
      )}

      <CardTop {...edit} />

      <div className="card-cols">
        <ChartPanel caseId={card.case_id} chart={card.chart} chartGroups={card.chart_groups} citedIds={cited} />
        <PlanPanel {...edit} />
      </div>
    </article>
  )
}
