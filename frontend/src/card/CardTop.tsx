import type { CardView } from '../api/schema'
import { TierBadge } from '../ui/badges'
import { TIER_LABEL } from '../queue/format'
import { Source } from './Source'

// PCP note in their own words, then the urgency decision and where it came from.
export function CardTop({ view, verified }: { view: CardView; verified: boolean }) {
  const { card } = view
  const u = card.urgency
  const confirmed = view.specialist.urgency_confirmed

  return (
    <div className="card-top">
      <section className="panel note-panel" aria-labelledby="note-h">
        <h2 id="note-h" className="panel-h">The PCP’s note</h2>
        <blockquote className="pcp-note">{card.note.trim()}</blockquote>
        <p className="panel-foot">
          Referred {card.referral_date}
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
          <dd>
            {confirmed
              ? <strong>Confirmed {TIER_LABEL[confirmed]}</strong>
              : <span className="muted">Not confirmed yet — the specialist confirms urgency before sending.</span>}
          </dd>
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
