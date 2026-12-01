// PCP app: a thin stand-in for the EHR (in the real product the PCP never opens Lantern).
// New referral -> poll the job -> "Sent to cardiology"; My referrals shows where each is and the reply.
// A PCP never sees specialist cards, so nothing here links to them.
import { useEffect, useRef, useState } from 'react'
import { useAutoRefresh } from '../ui/useAutoRefresh'
import { api, ApiError } from '../api/client'
import type { DemoPatient, Job, PcpReferral, ReasonOption, User } from '../api/schema'
import { STATE_LABEL, TIER_LABEL } from '../queue/format'
import '../queue/queue.css'
import '../card/card.css'
import './pcp.css'

const POLL_MS = 2000
const NOTE_MIN = 20
const NOTE_MAX = 4000
const errText = (e: unknown) => (e instanceof ApiError ? `${e.message} (${e.status})` : 'Could not reach the server.')
const when = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })

const OUTCOME: Record<string, string> = {
  book_visit: 'Booking a visit',
  econsult_answer: 'Answered as an eConsult (no visit needed)',
  redirect: 'Redirected',
  request_info: 'The specialist has a question',
}

function patientLabel(p: DemoPatient): string {
  const who = [p.sex ? p.sex[0].toUpperCase() + p.sex.slice(1) : null, p.age != null ? `${p.age}` : null].filter(Boolean).join(', ')
  const cond = (p.conditions ?? []).slice(0, 3).join(', ')
  return `${who || 'Patient'}${cond ? ` · ${cond}` : ''}`
}

function NewReferral({ onSent }: { onSent: () => void }) {
  const [patients, setPatients] = useState<DemoPatient[]>([])
  const [reasons, setReasons] = useState<ReasonOption[]>([])
  const [people, setPeople] = useState<User[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)
  const [patientId, setPatientId] = useState('')
  const [reason, setReason] = useState('')
  const [specialist, setSpecialist] = useState('')
  const [note, setNote] = useState('')
  const [job, setJob] = useState<Job | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => {
    Promise.all([api.patients(), api.reasons(), api.specialists()]).then(
      ([p, r, s]) => { setPatients(p); setReasons(r); setPeople(s) },
      (e: unknown) => setLoadError(errText(e)),
    )
    return () => clearTimeout(timer.current)
  }, [])

  // poll every ~2 s until done or failed
  const poll = (j: Job) => {
    setJob(j)
    if (j.status === 'done') { onSent(); return }
    if (j.status === 'failed') return
    timer.current = setTimeout(() => {
      api.job(j.job_id).then(poll, (e: unknown) => setError(`Lost track of the referral: ${errText(e)}`))
    }, POLL_MS)
  }

  const patient = patients.find((p) => p.patient_id === patientId)
  const len = note.trim().length
  const ready = !!patientId && !!reason && len >= NOTE_MIN && len <= NOTE_MAX
  const inFlight = job !== null && (job.status === 'queued' || job.status === 'running')

  const submit = async () => {
    setBusy(true)
    setError(null)
    try {
      const j = await api.refer({ patient_id: patientId, reason, note: note.trim(), requested_specialist: specialist || null })
      poll(j)
    } catch (e) {
      setError(e instanceof ApiError && e.status === 429
        ? `Too many referrals are being processed right now. Try again in a minute. (${e.message})`
        : errText(e))
    } finally {
      setBusy(false)
    }
  }

  const reset = () => { setJob(null); setNote(''); setPatientId(''); setReason(''); setSpecialist(''); setError(null) }

  if (loadError) return <p className="error-box" role="alert">{loadError}</p>

  if (job && !inFlight) {
    return (
      <div className="panel pcp-result">
        {job.status === 'done' ? (
          <>
            <h2 className="panel-h">Sent to cardiology</h2>
            <p>It’s in the specialists’ queue now. Their reply will appear under <strong>My referrals</strong>.</p>
          </>
        ) : (
          <>
            <h2 className="panel-h">The referral couldn’t be processed</h2>
            <p className="error-box" role="alert">{job.error ?? 'Unknown error.'}</p>
          </>
        )}
        <button type="button" className="btn" onClick={reset}>Write another referral</button>
      </div>
    )
  }

  return (
    <form
      className="panel pcp-form"
      onSubmit={(e) => { e.preventDefault(); if (ready && !busy && !inFlight) void submit() }}
    >
      <h2 className="panel-h">New referral to cardiology</h2>
      <p className="panel-hint">Demo: the patients and charts are synthetic.</p>

      <div className="pcp-field">
        <label htmlFor="pcp-patient">Patient</label>
        <select id="pcp-patient" value={patientId} disabled={inFlight} onChange={(e) => setPatientId(e.target.value)}>
          <option value="">Choose a patient…</option>
          {patients.map((p) => <option key={p.patient_id} value={p.patient_id}>{patientLabel(p)}</option>)}
        </select>
        {patient && (
          <p className="pcp-patient">
            {patientLabel(patient)}
            <span className="muted"> · chart as of {patient.referral_date}</span>
            {(patient.conditions ?? []).length > 3 && (
              <span className="muted"> · also {(patient.conditions ?? []).slice(3).join(', ')}</span>
            )}
          </p>
        )}
      </div>

      <div className="pcp-row">
        <div className="pcp-field">
          <label htmlFor="pcp-reason">Reason</label>
          <select id="pcp-reason" value={reason} disabled={inFlight} onChange={(e) => setReason(e.target.value)}>
            <option value="">Choose…</option>
            {reasons.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
          </select>
        </div>
        <div className="pcp-field">
          <label htmlFor="pcp-specialist">Specialist <span className="muted">(optional)</span></label>
          <select id="pcp-specialist" value={specialist} disabled={inFlight} onChange={(e) => setSpecialist(e.target.value)}>
            <option value="">Anyone (triage decides)</option>
            {people.filter((p) => p.role === 'specialist').map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
      </div>

      <div className="pcp-field">
        <label htmlFor="pcp-note">Your note</label>
        <textarea id="pcp-note" className="plan-box" rows={7} value={note} disabled={inFlight}
          placeholder="What’s going on, what you’ve done, and what you’d like from cardiology."
          onChange={(e) => setNote(e.target.value)} aria-describedby="pcp-note-count" />
        <p id="pcp-note-count" className={`pcp-count${len > 0 && (len < NOTE_MIN || len > NOTE_MAX) ? ' is-bad' : ''}`}>
          {len} / {NOTE_MAX} characters{len < NOTE_MIN ? ` (at least ${NOTE_MIN})` : ''}
        </p>
      </div>

      {inFlight ? (
        <p className="pcp-progress" role="status" aria-live="polite">
          <span className="dot" aria-hidden="true" />
          {job.status === 'queued' ? 'Queued…' : 'Reading the chart and checking for red flags…'}
        </p>
      ) : (
        <button type="submit" className="btn btn-primary" disabled={!ready || busy}>Send referral</button>
      )}
      {error && <p className="error-box" role="alert">{error}</p>}
    </form>
  )
}

function Reply({ r }: { r: NonNullable<PcpReferral['reply']> }) {
  return (
    <div className="pcp-reply">
      <p className="pcp-reply-head">
        <strong>{OUTCOME[r.outcome] ?? r.outcome}</strong>
        {r.redirect_to && <> to {r.redirect_to.replace(/_/g, ' ')}</>}
        <span className="muted"> · {r.by.name}, {when(r.at)}</span>
      </p>
      {r.question && <p className="pcp-question">“{r.question}”<span className="muted"> (replying here isn’t built yet)</span></p>}
      <dl className="urg-facts">
        {r.urgency && <><dt>Urgency</dt><dd>{TIER_LABEL[r.urgency]}</dd></>}
        {r.plan_text.trim() && <><dt>Plan while waiting</dt><dd className="pre">{r.plan_text}</dd></>}
        {(r.tests_requested ?? []).length > 0 && <><dt>Tests requested</dt><dd>{(r.tests_requested ?? []).join(', ')}</dd></>}
        {(r.options_chosen ?? []).length > 0 && <><dt>Also</dt><dd>{(r.options_chosen ?? []).join('; ')}</dd></>}
        {r.message && <><dt>Note</dt><dd className="pre">{r.message}</dd></>}
      </dl>
    </div>
  )
}

function MyReferrals({ refreshKey }: { refreshKey: number }) {
  const [rows, setRows] = useState<PcpReferral[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  const auto = useAutoRefresh()                      // replies show up without pressing Refresh

  useEffect(() => {
    let live = true
    api.myReferrals().then(
      (r) => { if (live) { setRows(r); setError(null) } },
      (e: unknown) => { if (live) setError(errText(e)) },
    )
    return () => { live = false }
  }, [refreshKey, tick, auto])

  return (
    <section className="pcp-list" aria-labelledby="mine-h">
      <div className="pcp-list-head">
        <h2 id="mine-h" className="panel-h">My referrals</h2>
        <button type="button" className="btn" onClick={() => setTick((t) => t + 1)}>Refresh</button>
      </div>
      {error && <p className="error-box" role="alert">{error}</p>}
      {rows && rows.length === 0 && <div className="empty-state"><p>No referrals yet.</p></div>}
      <ul className="qlist">
        {(rows ?? []).map((r) => (
          <li key={r.case_id} className="panel pcp-ref">
            <div className="pcp-ref-top">
              <h3 className="qrow-title">{r.reason_label}</h3>
              <span className={`qstate qstate-${r.state}`}>{STATE_LABEL[r.state]}</span>
            </div>
            <p className="muted pcp-ref-meta">
              Sent {when(r.submitted_at)}
              {' · '}
              {r.handled_by ? <>with {r.handled_by.name}</> : <>waiting for triage</>}
              {r.requested_specialist && r.requested_specialist.id !== r.handled_by?.id && <> (you asked for {r.requested_specialist.name})</>}
            </p>
            {r.reply ? <Reply r={r.reply} /> : <p className="muted">No reply yet.</p>}
          </li>
        ))}
      </ul>
    </section>
  )
}

export function PcpHome({ me }: { me: User }) {
  const [tab, setTab] = useState<'new' | 'mine'>('new')
  const [sent, setSent] = useState(0)
  return (
    <div className="pcp">
      <p className="eyebrow">{me.name} –</p>
      <h1 className="queue-title">Referrals</h1>
      <div className="tabs" role="tablist" aria-label="PCP">
        <button type="button" role="tab" className="tab" aria-selected={tab === 'new'} onClick={() => setTab('new')}>New referral</button>
        <button type="button" role="tab" className="tab" aria-selected={tab === 'mine'} onClick={() => setTab('mine')}>My referrals</button>
      </div>
      {/* both stay mounted so a referral in progress keeps polling while you look at the list */}
      <div hidden={tab !== 'new'}><NewReferral onSent={() => setSent((n) => n + 1)} /></div>
      <div hidden={tab !== 'mine'}><MyReferrals refreshKey={sent + (tab === 'mine' ? 1 : 0)} /></div>
    </div>
  )
}
