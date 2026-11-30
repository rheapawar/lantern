// Collaboration: owner + assign, tags + tag suggestions, pending suggestions, comments.
// What is shown comes only from can_assign / can_edit / my_relation on the CardView (never re-derived);
// the API enforces the rules and its messages are shown plainly.
import { useEffect, useState } from 'react'
import { api, ApiError } from '../api/client'
import type { CardView, Suggestion, User } from '../api/schema'
import { describePatch } from './suggest'

const when = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
const errText = (e: unknown) => (e instanceof ApiError ? `${e.message} (${e.status})` : 'Could not reach the server.')

interface Props {
  meId: string
  view: CardView
  setView: (v: CardView) => void
  // owner accepting a suggestion: save local edits first, then take the server's merged input
  beforeDecide: () => Promise<void>
  afterDecide: (v: CardView) => void
}

// one in-flight action at a time per section, with its error shown next to it
function useAction(setView: (v: CardView) => void) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = async (fn: () => Promise<CardView>, after?: (v: CardView) => void): Promise<boolean> => {
    setBusy(true)
    setError(null)
    try {
      const v = await fn()
      setView(v)
      after?.(v)
      return true
    } catch (e) {
      setError(errText(e))
      return false
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, run }
}

function Owner({ view, setView, people }: { view: CardView; setView: (v: CardView) => void; people: User[] }) {
  const [pick, setPick] = useState('')
  const { busy, error, run } = useAction(setView)
  const id = view.card.case_id
  return (
    <div className="collab-block">
      <h3 className="sub-h">Owner</h3>
      <p className="collab-line">
        {view.owner ? view.owner.name : <em>Unassigned</em>}
        {view.my_relation === 'owner' && <span className="qrel"> (you)</span>}
        {view.requested_specialist && view.requested_specialist.id !== view.owner?.id && (
          <span className="muted"> · the PCP asked for {view.requested_specialist.name}</span>
        )}
      </p>
      {view.can_assign && view.state !== 'sent' && (
        <form
          className="collab-form"
          onSubmit={(e) => {
            e.preventDefault()
            if (pick) void run(() => api.assign(id, pick), () => setPick(''))
          }}
        >
          <label htmlFor={`assign-${id}`} className="sr-only">Assign to</label>
          <select id={`assign-${id}`} value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">{view.owner ? 'Reassign to…' : 'Assign to…'}</option>
            {people.filter((p) => p.id !== view.owner?.id).map((p) => (
              <option key={p.id} value={p.id}>{p.name}{p.subspecialty ? ` · ${p.subspecialty.replace(/_/g, ' ')}` : ''}</option>
            ))}
          </select>
          <button type="submit" className="btn" disabled={!pick || busy}>Assign</button>
        </form>
      )}
      {error && <p className="error-box" role="alert">{error}</p>}
    </div>
  )
}

function Tags({ meId, view, setView, people }: { meId: string; view: CardView; setView: (v: CardView) => void; people: User[] }) {
  const [pick, setPick] = useState('')
  const [note, setNote] = useState('')
  const { busy, error, run } = useAction(setView)
  const id = view.card.case_id
  const tags = view.tags ?? []
  // README: the owner or a triage lead tags; a tagged person can untag themselves (also after sending)
  const canTag = view.can_assign || view.my_relation === 'owner'
  const tagged = new Set(tags.map((t) => t.user.id))
  const candidates = people.filter((p) => p.id !== view.owner?.id && !tagged.has(p.id))
  const suggestions = view.tag_suggestions ?? []

  const untag = (uid: string) =>
    run(() => api.untag(id, uid), () => {
      // a tagged specialist who untags themselves can no longer open the card
      if (uid === meId && !view.can_assign) window.location.hash = '#/'
    })

  return (
    <div className="collab-block">
      <h3 className="sub-h">Tagged</h3>
      {tags.length === 0 && <p className="collab-line muted">Nobody tagged.</p>}
      <ul className="tag-list">
        {tags.map((t) => {
          const mine = view.my_relation === 'tagged' && t.user.id === meId
          const mayRemove = canTag || mine
          return (
            <li key={t.user.id} className="tag-chip">
              <span>
                <strong>{t.user.name}</strong>
                <span className="muted"> · tagged by {t.by.name}, {when(t.at)}</span>
                {t.note && <span className="tag-note"> “{t.note}”</span>}
              </span>
              {mayRemove && (
                <button type="button" className="link-btn" disabled={busy} onClick={() => void untag(t.user.id)}>
                  {mine ? 'Untag me' : 'Remove'}
                </button>
              )}
            </li>
          )
        })}
      </ul>
      {canTag && (
        <form
          className="collab-form"
          onSubmit={(e) => {
            e.preventDefault()
            if (pick) void run(() => api.tag(id, { user_id: pick, note: note.trim() || null }), () => { setPick(''); setNote('') })
          }}
        >
          <label htmlFor={`tag-${id}`} className="sr-only">Tag a specialist</label>
          <select id={`tag-${id}`} value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">Tag a specialist…</option>
            {candidates.map((p) => (
              <option key={p.id} value={p.id}>{p.name}{p.subspecialty ? ` · ${p.subspecialty.replace(/_/g, ' ')}` : ''}</option>
            ))}
          </select>
          <label htmlFor={`tagnote-${id}`} className="sr-only">Note for the tagged specialist</label>
          <input id={`tagnote-${id}`} className="text-in" placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
          <button type="submit" className="btn" disabled={!pick || busy}>Tag</button>
        </form>
      )}

      <h3 className="sub-h">Tag suggestions</h3>
      {suggestions.length === 0 && <p className="collab-line muted">None right now.</p>}
      <ul className="tag-list">
        {suggestions.map((s) => (
          <li key={s.subspecialty} className="tag-chip">
            <span>
              <strong>{s.subspecialty.replace(/_/g, ' ')}</strong> <span className="muted">— {s.reason}</span>
            </span>
            {canTag && s.candidates.filter((c) => !tagged.has(c.id)).map((c) => (
              <button key={c.id} type="button" className="btn" disabled={busy}
                onClick={() => void run(() => api.tag(id, { user_id: c.id, note: s.reason }))}>
                Tag {c.name}
              </button>
            ))}
          </li>
        ))}
      </ul>
      {error && <p className="error-box" role="alert">{error}</p>}
    </div>
  )
}

function Suggestions({ view, setView, beforeDecide, afterDecide }: Props) {
  const { busy, error, run } = useAction(setView)
  const id = view.card.case_id
  const all = view.suggestions ?? []
  const pending = all.filter((s) => s.status === 'pending')
  const decided = all.filter((s) => s.status !== 'pending')
  if (all.length === 0) return null

  const decide = async (s: Suggestion, d: 'accept' | 'reject') => {
    await beforeDecide()
    await run(() => api.decide(id, s.id, d), afterDecide)
  }

  return (
    <div className="collab-block" id={`suggestions-${id}`}>
      <h3 className="sub-h">Suggested changes</h3>
      {pending.length === 0 && <p className="collab-line muted">Nothing pending.</p>}
      <ul className="sugg-list">
        {pending.map((s) => (
          <li key={s.id} className="sugg">
            <p className="sugg-head"><strong>{s.author.name}</strong> <span className="muted">suggested, {when(s.at)}</span></p>
            {s.note && <p className="sugg-note">“{s.note}”</p>}
            <ul className="sugg-changes">
              {describePatch(s.changes, view.card, view.specialist).map((line, i) => <li key={i}>{line}</li>)}
            </ul>
            {view.can_edit ? (
              <div className="sugg-actions">
                <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void decide(s, 'accept')}>Accept</button>
                <button type="button" className="btn" disabled={busy} onClick={() => void decide(s, 'reject')}>Reject</button>
              </div>
            ) : (
              <p className="muted sugg-wait">Waiting for the owner.</p>
            )}
          </li>
        ))}
      </ul>
      {decided.length > 0 && (
        <details className="sugg-history">
          <summary>Decided ({decided.length})</summary>
          <ul>
            {decided.map((s) => (
              <li key={s.id}>
                {s.author.name}’s suggestion — <strong>{s.status}</strong>
                {s.decided_by && <> by {s.decided_by.name}</>}{s.decided_at && <>, {when(s.decided_at)}</>}
              </li>
            ))}
          </ul>
        </details>
      )}
      {error && <p className="error-box" role="alert">{error}</p>}
    </div>
  )
}

function Comments({ view, setView }: { view: CardView; setView: (v: CardView) => void }) {
  const [text, setText] = useState('')
  const { busy, error, run } = useAction(setView)
  const id = view.card.case_id
  const comments = view.comments ?? []
  return (
    <div className="collab-block">
      <h3 className="sub-h">Comments</h3>
      {comments.length === 0 && <p className="collab-line muted">No comments yet.</p>}
      <ol className="comment-list">
        {comments.map((c) => (
          <li key={c.id} className="comment">
            <p className="comment-head"><strong>{c.author.name}</strong> <span className="muted">{when(c.at)}</span></p>
            <p className="comment-text">{c.text}</p>
          </li>
        ))}
      </ol>
      {/* anyone who can open the card can comment, also after sending */}
      <form
        className="comment-form"
        onSubmit={(e) => {
          e.preventDefault()
          if (text.trim()) void run(() => api.comment(id, { text: text.trim() }), () => setText(''))
        }}
      >
        <label htmlFor={`comment-${id}`} className="sr-only">Add a comment</label>
        <textarea id={`comment-${id}`} className="plan-box" rows={2} placeholder="Add a comment for the team"
          value={text} onChange={(e) => setText(e.target.value)} />
        <button type="submit" className="btn" disabled={!text.trim() || busy}>Comment</button>
      </form>
      {error && <p className="error-box" role="alert">{error}</p>}
    </div>
  )
}

export function Collab(props: Props) {
  const [people, setPeople] = useState<User[]>([])
  const { meId, view, setView } = props
  // tag / assign pickers: clinicians only (the API never lists PCPs)
  useEffect(() => {
    let live = true
    api.specialists().then((u) => { if (live) setPeople(u) }, () => {})
    return () => { live = false }
  }, [])
  return (
    <section className="panel collab" aria-labelledby="collab-h">
      <h2 id="collab-h" className="panel-h">Team</h2>
      <div className="collab-grid">
        <div>
          <Owner view={view} setView={setView} people={people} />
          <Tags meId={meId} view={view} setView={setView} people={people} />
        </div>
        <div>
          <Suggestions {...props} />
          <Comments view={view} setView={setView} />
        </div>
      </div>
    </section>
  )
}
