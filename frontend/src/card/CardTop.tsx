import type { CardView, SpecialistInput, Tier } from '../api/schema'
import { TierBadge } from '../ui/badges'
import { TIER_LABEL } from '../queue/format'
import { Source } from './Source'

const TIERS: Tier[] = ['emergent', 'urgent', 'soon', 'routine']
const rank = (t: Tier) => TIERS.indexOf(t)

interface Props {
  view: CardView
  verified: boolean
  draft: SpecialistInput
  editable: boolean
  update: (patch: Partial<SpecialistInput>) => void
}

// The specialist confirms urgency by picking a tier. Any tier is allowed (the specialist decides);
// below the checklist floor gets a plain note, not a block.
function ConfirmUrgency({ view, draft, editable, update }: Props) {
  const u = view.card.urgency
  const confirmed = draft.urgency_confirmed ?? null
  const below = confirmed !== null && rank(confirmed) > rank(u.floor)
  const noteId = `urgency-note-${view.card.case_id}`
  if (!editable) {
    if (!confirmed) return <span className="muted">Not confirmed yet. The owner confirms urgency before sending.</span>
    return (
      <>
        <strong>Confirmed {TIER_LABEL[confirmed]}</strong>
        {below && draft.urgency_note && (
          <p className="confirm-note">Below the red-flag floor because: {draft.urgency_note}</p>
        )}
      </>
    )
  }
  return (
    <fieldset className="confirm">
      <legend className="sr-only">Confirm urgency</legend>
      <div className="confirm-opts">
        {TIERS.map((t) => (
          <label key={t} className={`confirm-opt confirm-${t}${confirmed === t ? ' is-on' : ''}`}>
            <input
              type="radio"
              name={`urgency-${view.card.case_id}`}
              checked={confirmed === t}
              onChange={() => update({ urgency_confirmed: t })}
            />
            {TIER_LABEL[t]}{t === u.final && <span className="confirm-k"> (card)</span>}
          </label>
        ))}
      </div>
      {!confirmed && <p className="confirm-note muted">Pick a tier to confirm. Needed before sending.</p>}
      {below && (
        <div className="urgency-note">
          <p className="confirm-note confirm-below" role="status">
            <span aria-hidden="true">!</span> {TIER_LABEL[confirmed]} is below the red-flag floor ({TIER_LABEL[u.floor]}).
            The checklist flags are listed below.
          </p>
          <label htmlFor={noteId} className="urgency-note-label">
            Why below the red-flag floor? <span className="muted">(needed to send)</span>
          </label>
          <textarea
            id={noteId}
            className="plan-box urgency-note-box"
            rows={2}
            value={draft.urgency_note}
            onChange={(e) => update({ urgency_note: e.target.value })}
          />
        </div>
      )}
    </fieldset>
  )
}

// PCP note in their own words, then the urgency decision and where it came from.
export function CardTop(props: Props) {
  const { view, verified } = props
  const { card } = view
  const u = card.urgency

  return (
    <div className="card-top">
      <section className="panel note-panel" aria-labelledby="note-h">
        <h2 id="note-h" className="panel-h">The PCP’s note</h2>
        <blockquote className="pcp-note">{card.note.trim()}</blockquote>
        <p className="panel-foot">
          Referred {card.referral_date}
          {view.referred_by && <> by {view.referred_by.name}</>}
          {view.requested_specialist && <> · asked for {view.requested_specialist.name}</>}
          {' · '}
          <Source caseId={card.case_id} src={{ ref: card.note_ref, date: card.referral_date, from_note: true, value: 'Referral note' }}>
            source
          </Source>
        </p>
      </section>

      <section className={`panel urgency-panel tierline-${u.final}`} aria-labelledby="urg-h">
        <h2 id="urg-h" className="panel-h">Urgency</h2>
        {u.advise_er && (
          <p className="er-banner" role="alert"><span aria-hidden="true">⚠</span> Advise ER now</p>
        )}
        <div className="urg-final">
          <TierBadge tier={u.final} />
          <span className="urg-setby">
            {u.set_by === 'model'
              ? <>Raised by the model above the checklist floor ({TIER_LABEL[u.floor]})</>
              : <>Set by the checklist floor</>}
          </span>
        </div>
        <dl className="urg-facts">
          <dt>Checklist floor</dt>
          <dd>{TIER_LABEL[u.floor]} <span className="muted">(plain-code red flags, never lowered)</span></dd>
          {verified && u.model && (
            <>
              <dt>Model suggested</dt>
              <dd>{TIER_LABEL[u.model]}</dd>
            </>
          )}
          <dt>{verified ? 'Model’s reason' : 'Reason'}</dt>
          <dd>{u.reason}</dd>
          <dt>Specialist</dt>
          <dd><ConfirmUrgency {...props} /></dd>
        </dl>

        {u.checklist_flags && u.checklist_flags.length > 0 && (
          <div className="flags">
            <h3 className="sub-h">Checklist flags</h3>
            <ul>
              {u.checklist_flags.map((f) => (
                <li key={f.id}>
                  <TierBadge tier={f.tier} /> <span>{f.text}</span>
                  {f.why && f.why.length > 0 && <span className="flag-why">matched {f.why.join('; ')}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </div>
  )
}
