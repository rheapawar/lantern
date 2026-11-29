// Send: the owner's decision goes back to the PCP. Shown only when view.can_edit.
// request_info -> waiting_on_pcp (still editable, can send again); anything else locks the card.
// The checklist below is a reading aid; the API is the authority and its 422 text is shown as-is.
import { useState } from 'react'
import { api, ApiError } from '../api/client'
import type { CardView, Outcome, SpecialistInput } from '../api/schema'
import { TIER_LABEL } from '../queue/format'
import { missingForSend } from './send'

const OUTCOMES: { id: Outcome; label: string; hint: string }[] = [
  { id: 'book_visit', label: 'Book a visit', hint: 'The patient is seen in clinic.' },
  { id: 'econsult_answer', label: 'Answer as an eConsult', hint: 'No visit; your interim plan is the answer.' },
  { id: 'redirect', label: 'Redirect', hint: 'Send to a different service.' },
  { id: 'request_info', label: 'Ask the PCP for information', hint: 'The card stays open until they reply.' },
]

interface Props {
  view: CardView
  draft: SpecialistInput
  flush: () => Promise<void>
  setView: (v: CardView) => void
}

export function SendPanel({ view, draft, flush, setView }: Props) {
  const { card } = view
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const [redirectTo, setRedirectTo] = useState(draft.chosen_fit ?? '')
  const [question, setQuestion] = useState('')
  const [message, setMessage] = useState('')
  const [reviewing, setReviewing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const missing = missingForSend(view, draft, outcome, redirectTo, question)
  const id = card.case_id

  const send = async () => {
    if (!outcome) return
    setBusy(true)
    setError(null)
    try {
      await flush() // the server sends what it has saved, so save the latest edits first
      const v = await api.send(id, {
        outcome,
        redirect_to: outcome === 'redirect' ? redirectTo : null,
        question: outcome === 'request_info' ? question.trim() : null,
        message: message.trim() || null,
      })
      setReviewing(false)
      setQuestion('')
      setMessage('')
      setOutcome(null)
      setView(v)
    } catch (e) {
      setError(e instanceof ApiError ? `Not sent: ${e.message} (${e.status})` : 'Not sent: could not reach the server.')
    } finally {
      setBusy(false)
    }
  }

  const tests = (draft.selected_tests ?? []).map((t) => card.tests.find((x) => x.id === t)?.name ?? t)
  const options = (draft.selected_options ?? []).map((o) => card.options.find((x) => x.id === o)?.text ?? o)

  return (
    <section className="panel send-panel" aria-labelledby="send-h">
      <h2 id="send-h" className="panel-h">Send to the PCP</h2>

      <fieldset className="send-outcomes" disabled={reviewing}>
        <legend className="sub-h">Outcome</legend>
        {OUTCOMES.map((o) => (
          <label key={o.id} className={`send-opt${outcome === o.id ? ' is-on' : ''}`}>
            <input type="radio" name={`outcome-${id}`} checked={outcome === o.id} onChange={() => setOutcome(o.id)} />
            <span><strong>{o.label}</strong><span className="muted"> {o.hint}</span></span>
          </label>
        ))}
      </fieldset>

      {outcome === 'redirect' && (
        <p className="send-field">
          <label htmlFor={`redirect-${id}`}>Redirect to</label>
          <select id={`redirect-${id}`} value={redirectTo} disabled={reviewing} onChange={(e) => setRedirectTo(e.target.value)}>
            <option value="">Choose…</option>
            {Object.entries(card.fit.choices).map(([fid, text]) => <option key={fid} value={fid}>{text}</option>)}
          </select>
        </p>
      )}
      {outcome === 'request_info' && (
        <p className="send-field">
          <label htmlFor={`question-${id}`}>Question for the PCP</label>
          <textarea id={`question-${id}`} className="plan-box" rows={2} value={question} disabled={reviewing}
            onChange={(e) => setQuestion(e.target.value)} />
        </p>
      )}
      <p className="send-field">
        <label htmlFor={`message-${id}`}>Cover note to the PCP <span className="muted">(optional)</span></label>
        <textarea id={`message-${id}`} className="plan-box" rows={2} value={message} disabled={reviewing}
          onChange={(e) => setMessage(e.target.value)} />
      </p>

      {missing.length > 0 && (
        <div className="send-missing">
          <p className="sub-h">Before sending</p>
          <ul>{missing.map((m) => <li key={m}>{m}</li>)}</ul>
        </div>
      )}

      {!reviewing ? (
        <button type="button" className="btn btn-primary" disabled={missing.length > 0} onClick={() => setReviewing(true)}>
          Review and send
        </button>
      ) : (
        <div className="send-review" role="region" aria-label="Check before sending">
          <p className="sub-h">You are sending</p>
          <dl className="urg-facts">
            <dt>Outcome</dt>
            <dd>
              {OUTCOMES.find((o) => o.id === outcome)?.label}
              {outcome === 'redirect' && <> to {card.fit.choices[redirectTo]}</>}
            </dd>
            {outcome === 'request_info' && <><dt>Question</dt><dd>{question.trim()}</dd></>}
            <dt>Urgency</dt>
            <dd>
              {draft.urgency_confirmed && TIER_LABEL[draft.urgency_confirmed]}
              {draft.urgency_note?.trim() && <span className="muted"> — {draft.urgency_note.trim()}</span>}
            </dd>
            <dt>Tests</dt><dd>{tests.length ? tests.join(', ') : <span className="muted">none</span>}</dd>
            <dt>Options</dt><dd>{options.length ? options.join('; ') : <span className="muted">none</span>}</dd>
            <dt>Interim plan</dt><dd className="pre">{draft.interim_plan_text.trim() || <span className="muted">none</span>}</dd>
            {message.trim() && <><dt>Cover note</dt><dd className="pre">{message.trim()}</dd></>}
          </dl>
          <p className="muted send-lock">
            {outcome === 'request_info'
              ? 'The card stays open; you can edit and send again after the PCP replies.'
              : 'Sending locks the card. Comments and tags still work afterwards.'}
          </p>
          <div className="sugg-actions">
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void send()}>
              {busy ? 'Sending…' : 'Confirm and send'}
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => setReviewing(false)}>Back</button>
          </div>
        </div>
      )}
      {error && <p className="error-box" role="alert">{error}</p>}
    </section>
  )
}
