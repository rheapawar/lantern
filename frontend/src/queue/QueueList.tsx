import type { QueueRow, UserRef } from '../api/schema'
import { StatusChip, TierBadge } from '../ui/badges'
import { STATE_LABEL, ageSex, daysLabel } from './format'

const names = (us: UserRef[]) => us.map((u) => u.name).join(', ')

function Row({ r, pinned }: { r: QueueRow; pinned: boolean }) {
  const who = ageSex(r)
  return (
    <li className={`qrow${pinned ? ' qrow-pinned' : ''}`}>
      {pinned && r.advise_er && (
        <p className="qrow-er"><span aria-hidden="true">⚠</span> Advise ER now</p>
      )}
      <div className="qrow-top">
        <TierBadge tier={r.tier} />
        <h3 className="qrow-title">
          {/* the link covers the whole row (see .qrow-link::after) */}
          <a className="qrow-link" href={`#/cards/${encodeURIComponent(r.case_id)}`}>
            {r.reason_label}
          </a>
        </h3>
        {who && <span className="qrow-who">{who}</span>}
        <span className="qrow-days" title="Days waiting">{daysLabel(r.days_waiting)} waiting</span>
      </div>
      <p className="qrow-summary">{r.summary}</p>
      <div className="qrow-meta">
        <StatusChip status={r.status} />
        <span className={`qstate qstate-${r.state}`}>{STATE_LABEL[r.state]}</span>
        <span>
          <span className="qlabel">Owner</span>{' '}
          {r.owner ? r.owner.name : <em>Unassigned</em>}
          {!r.owner && r.requested_specialist && <> (requested {r.requested_specialist.name})</>}
        </span>
        {r.referred_by && (
          <span><span className="qlabel">Referred by</span> {r.referred_by.name}</span>
        )}
        {r.tagged && r.tagged.length > 0 && (
          <span><span className="qlabel">Tagged</span> {names(r.tagged)}</span>
        )}
        {r.my_relation !== 'none' && (
          <span className="qrel">{r.my_relation === 'owner' ? 'Yours' : 'You’re tagged'}</span>
        )}
        <span className="qrow-id">{r.case_id}</span>
      </div>
    </li>
  )
}

export function QueueList({ pinned, rest }: { pinned: QueueRow[]; rest: QueueRow[] }) {
  return (
    <>
      {pinned.length > 0 && (
        <section aria-label="Emergent" className="qgroup">
          <ul className="qlist">{pinned.map((r) => <Row key={r.case_id} r={r} pinned />)}</ul>
        </section>
      )}
      {rest.length > 0 && (
        <ul className="qlist">{rest.map((r) => <Row key={r.case_id} r={r} pinned={false} />)}</ul>
      )}
    </>
  )
}
