import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { api, ApiError } from '../api/client'
import type { CardView, SpecialistInput } from '../api/schema'
import { track } from '../events'
import { STATE_LABEL, ageSex, daysLabel, statusLabel } from '../queue/format'
import { StatusChip } from '../ui/badges'
import { CardTop, MiniBar } from './CardTop'
import { ChartPanel } from './ChartPanel'
import { Fit, Notes, Options, PlanBox, Tests } from './PlanPanel'
import { STEPS, stepHref, type StepId } from './steps'
import { Collab } from './Collab'
import { SendPanel } from './SendPanel'
import { diffInput, isEmptyPatch } from './suggest'
import { initialDraft, useDraft, type SaveState } from './useDraft'
import './card.css'

type Load = { kind: 'loading' } | { kind: 'ok'; view: CardView } | { kind: 'error'; message: string }

const OUTCOME_LABEL = {
  book_visit: 'Book a visit',
  econsult_answer: 'eConsult answer',
  redirect: 'Redirected',
  request_info: 'Asked the PCP for information',
} as const

export function CardScreen({ id, meId, step }: { id: string; meId: string; step: StepId }) {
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
  // a new key when the card is locked by sending resets the draft to the frozen copy
  return (
    <LoadedCard
      key={load.view.state === 'sent' ? 'sent' : 'open'}
      meId={meId}
      step={step}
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
  meId: string
  step: StepId
  view: CardView
  setView: (v: CardView) => void
  onLocked: () => void
  lockedNotice: string | null
}

// A tagged specialist proposes changes by editing a private copy of the card's input; only what they
// changed is sent, as a suggestion the owner accepts or rejects.
function useSuggestMode(view: CardView, setView: (v: CardView) => void) {
  const [on, setOn] = useState(false)
  const [copy, setCopy] = useState<SpecialistInput>(() => initialDraft(view))
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const start = () => { setCopy(initialDraft(view)); setNote(''); setError(null); setOn(true) }
  const cancel = () => { setOn(false); setError(null) }
  const update = (p: Partial<SpecialistInput>) => setCopy((c) => ({ ...c, ...p }))
  const patch = diffInput(initialDraft(view), copy)
  const submit = async () => {
    if (isEmptyPatch(patch)) { setError('Change something on the card first.'); return }
    setBusy(true); setError(null)
    try {
      setView(await api.suggest(view.card.case_id, { changes: patch, note: note.trim() || null }))
      setOn(false)
    } catch (e) {
      setError(e instanceof ApiError ? `${e.message} (${e.status})` : 'Could not reach the server.')
    } finally {
      setBusy(false)
    }
  }
  return { on, copy, update, note, setNote, error, busy, start, cancel, submit, changed: !isEmptyPatch(patch) }
}

function LoadedCard({ meId, step, view, setView, onLocked, lockedNotice }: LoadedProps) {
  const { card } = view
  const verified = card.status === 'verified'
  const cited = new Set(verified ? (card.cited_facts ?? []).map((f) => f.fact) : [])
  const { draft, update, save, retry, flush, replace } = useDraft(view, setView, onLocked)
  const sug = useSuggestMode(view, setView)
  const canSuggest = view.my_relation === 'tagged' && view.state !== 'sent'
  const edit = sug.on
    ? { view, verified, draft: sug.copy, editable: true, update: sug.update }
    : { view, verified, draft, editable: view.can_edit, update }
  const pending = (view.suggestions ?? []).filter((x) => x.status === 'pending').length
  const facts = new Map(card.chart.map((f) => [f.id, f]))

  // The note + urgency panels sit at the top of every step. Once they scroll out of view, a slim bar sticks
  // to the top instead; the sidebar sticks just below whatever is pinned.
  const screen = useRef<HTMLElement>(null)
  const top = useRef<HTMLDivElement>(null)
  const bar = useRef<HTMLDivElement>(null)
  const [topVisible, setTopVisible] = useState(true)
  useEffect(() => {
    const el = top.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(([e]) => setTopVisible(e.isIntersecting), { threshold: 0 })
    io.observe(el)
    return () => io.disconnect()
  }, [])
  useLayoutEffect(() => {
    const el = bar.current
    const set = (h: number) => screen.current?.style.setProperty('--pinned-h', `${h}px`)
    if (!el || topVisible) { set(0); return }
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => set(el.offsetHeight))
    ro.observe(el)
    return () => ro.disconnect()
  }, [topVisible])
  // Changing step: if you're above the steps (note + urgency in view), nothing moves. If you'd scrolled down
  // into a step, glide to the start of the new one, just under the slim bar - never back to the page top.
  const stepsArea = useRef<HTMLDivElement>(null)
  const firstStep = useRef(true)
  useEffect(() => {
    if (firstStep.current) { firstStep.current = false; return }
    const el = stepsArea.current
    if (!el) return
    const barH = parseFloat(getComputedStyle(screen.current ?? el).getPropertyValue('--pinned-h')) || 64
    const target = el.getBoundingClientRect().top + window.scrollY - barH - 12
    if (window.scrollY <= target) return
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    window.scrollTo({ top: target, behavior: reduce ? 'auto' : 'smooth' })
  }, [step])

  return (
    <article ref={screen} className={`card-screen${sug.on ? ' is-suggesting' : ''}`}>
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
      {view.can_edit && <SaveBar save={save} retry={() => void retry()} />}
      {!view.can_edit && view.state !== 'sent' && !sug.on && (
        <div className="readonly-row">
          <p className="readonly-note">Read only. Only the card’s owner can change it.</p>
          {canSuggest && <button type="button" className="btn" onClick={sug.start}>Suggest changes</button>}
        </div>
      )}
      {sug.on && (
        <div className="suggest-bar" role="region" aria-label="Suggesting changes">
          <p><strong>Suggesting changes.</strong> Edit the card below; the owner sees only what you change and decides.</p>
          <label htmlFor="sugg-note" className="sr-only">Note for the owner</label>
          <input id="sugg-note" className="text-in" placeholder="Note for the owner (optional)"
            value={sug.note} onChange={(e) => sug.setNote(e.target.value)} />
          <button type="button" className="btn btn-primary" disabled={sug.busy || !sug.changed} onClick={() => void sug.submit()}>
            Send suggestion
          </button>
          <button type="button" className="btn" onClick={sug.cancel}>Cancel</button>
          {sug.error && <p className="error-box" role="alert">{sug.error}</p>}
        </div>
      )}
      {view.can_edit && pending > 0 && (
        <p className="banner banner-info">
          {pending === 1 ? 'A colleague suggested changes.' : `${pending} suggestions from colleagues.`}{' '}
          <a href={stepHref(card.case_id, 'send')} onClick={() => {
            // suggestions live in the last step: go there, then bring them into view
            window.setTimeout(() => document.getElementById(`suggestions-${card.case_id}`)
              ?.scrollIntoView({ behavior: 'smooth' }), 50)
          }}>Review them</a>
        </p>
      )}

      <div ref={top}>
        <CardTop {...edit} />
      </div>
      {/* zero-height sticky anchor: the bar floats over the content, so showing it never shifts the page */}
      <div className="pinned" aria-hidden={topVisible}>
        {!topVisible && (
          <div ref={bar} className="pinned-bar">
            <MiniBar view={view} draft={edit.draft} onTop={() => window.scrollTo({ top: 0, behavior: 'smooth' })} />
          </div>
        )}
      </div>

      {!verified && (
        <div className="banner banner-warn" role="status">
          <strong>{statusLabel(card.status)}.</strong>{' '}
          {card.status === 'error'
            ? 'The model call failed (no answer to check)'
            : 'The model’s output did not pass checks'}, so this card shows only what plain code produced: the
          checklist floor and flags, pathway tests and options, and the chart.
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
          {view.state === 'sent'
            ? '. The card is locked.'
            : '. Waiting for the PCP; the card stays editable and can be sent again.'}
        </div>
      )}

      <div ref={stepsArea} className="steps-layout">
        <nav className="step-nav" aria-label="Card steps">
          <ol>
            {STEPS.map((s, i) => (
              <li key={s.id}>
                <a href={stepHref(card.case_id, s.id)} aria-current={step === s.id ? 'step' : undefined}>
                  <span className="step-n">{i + 1}</span>
                  <span className="step-label">{s.label}</span>
                </a>
              </li>
            ))}
          </ol>
        </nav>

        <div className="step-body" aria-label={STEPS.find((s) => s.id === step)?.label}>
          {step === 'chart' && (
            <ChartPanel caseId={card.case_id} chart={card.chart} chartGroups={card.chart_groups} citedIds={cited}
              profileIds={view.profile_facts ?? []} />
          )}
          {step === 'tests' && <Tests {...edit} />}
          {step === 'plan' && (
            // options (with the chart facts each depends on) on the left; the plan box stays in view on the right
            <div className="plan-split">
              <Options {...edit} facts={facts} />
              <div className="plan-box-col"><PlanBox {...edit} /></div>
            </div>
          )}
          {step === 'send' && (
            <>
              <Fit {...edit} />
              <Notes view={view} verified={verified} />
              <Collab
                meId={meId}
                view={view}
                setView={setView}
                beforeDecide={flush}
                afterDecide={(v) => replace(v.specialist)}
              />
              {view.can_edit && !sug.on && <SendPanel view={view} draft={draft} flush={flush} setView={setView} />}
            </>
          )}
        </div>
      </div>
    </article>
  )
}
