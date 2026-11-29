import { useEffect, useState } from 'react'
import { api, ApiError } from '../api/client'
import type { CardView } from '../api/schema'
import { track } from '../events'
import { STATE_LABEL, ageSex, daysLabel, statusLabel } from '../queue/format'
import { StatusChip } from '../ui/badges'
import { CardTop } from './CardTop'
import { ChartPanel } from './ChartPanel'
import { PlanPanel } from './PlanPanel'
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

  if (load.kind === 'loading') return <p className="muted" aria-live="polite">Loading card…</p>
  if (load.kind === 'error') {
    return (
      <div>
        <p><a href="#/">← Back to queue</a></p>
        <p className="error-box" role="alert">{load.message}</p>
      </div>
    )
  }

  const { view } = load
  const { card } = view
  const verified = card.status === 'verified'
  const cited = new Set(verified ? (card.cited_facts ?? []).map((f) => f.fact) : [])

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

      <CardTop view={view} verified={verified} />

      <div className="card-cols">
        <ChartPanel caseId={card.case_id} chart={card.chart} citedIds={cited} />
        <PlanPanel view={view} verified={verified} />
      </div>
    </article>
  )
}
