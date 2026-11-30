// Internal: the labels next to Lantern's output, per case, from the committed scorecards.
import { useState } from 'react'
import { SCORECARDS, pct, setDiff, tiles, verdict, type ScoreCase, type Scorecard } from './scorecards'
import './internal.css'

const VERDICT_LABEL = { exact: 'Exact', under: 'UNDER-CALLED', over: 'Over-called', 'n/a': '—' } as const

function ListDiff({ want, got }: { want?: string[]; got?: string[] }) {
  const { missed, extra } = setDiff(want, got)
  if (!missed.length && !extra.length) return <span className="ok">match</span>
  return (
    <span className="diff">
      {missed.length > 0 && <span className="missed">missed {missed.join(', ')}</span>}
      {extra.length > 0 && <span className="extra">extra {extra.join(', ')}</span>}
    </span>
  )
}

function CaseRow({ c }: { c: ScoreCase }) {
  const v = verdict(c)
  const notes = (c.warnings?.length ?? 0) + (c.problems?.length ?? 0)
  return (
    <tr className={`v-${v}`}>
      <th scope="row"><a href={`#/cards/${encodeURIComponent(c.case_id)}`}>{c.case_id}</a></th>
      <td>{c.reason?.replace(/_/g, ' ')}</td>
      <td>{c.status}</td>
      <td>
        <span className="pair">{c.want ?? '—'} → {c.got ?? '—'}</span>
        <span className={`verdict verdict-${v}`}>{VERDICT_LABEL[v]}</span>
        <span className="muted small">floor {c.floor ?? '—'}{c.set_by === 'model' ? ', raised by model' : ''}</span>
      </td>
      <td><ListDiff want={c.tests_want} got={c.tests_got} /></td>
      <td><ListDiff want={c.options_want} got={c.options_got} /></td>
      <td>{c.fit_ok ? <span className="ok">{c.fit_got}</span> : <span className="missed">{c.fit_want} → {c.fit_got ?? '—'}</span>}</td>
      <td>{c.citations_ok === false ? <span className="missed">invalid</span> : <span className="ok">ok</span>}</td>
      <td>
        <details>
          <summary>{notes > 0 ? `${notes} note${notes === 1 ? '' : 's'}` : 'details'}</summary>
          <div className="case-detail">
            <p><strong>Decision facts:</strong> <ListDiff want={c.facts_want} got={c.facts_got} /></p>
            {c.chart_dependent && (
              <p><strong>Chart-only finding:</strong>{' '}
                {Object.entries(c.hooks_caught ?? {}).map(([k, ok]) => `${k.replace(/_/g, ' ')} ${ok ? 'caught' : 'MISSED'}`).join(', ') || '—'}
              </p>
            )}
            {(c.warnings ?? []).map((w, i) => <p key={`w${i}`} className="muted">warning: {w}</p>)}
            {(c.problems ?? []).map((p, i) => <p key={`p${i}`} className="missed">problem: {p}</p>)}
          </div>
        </details>
      </td>
    </tr>
  )
}

function Run({ sc }: { sc: Scorecard }) {
  const [onlyMisses, setOnlyMisses] = useState(false)
  const man = sc.manifest ?? {}
  const labels = Object.entries(sc.label_status ?? {})
  const unreviewed = labels.some(([k]) => /unreviewed|draft/i.test(k))
  const cases = (sc.cases ?? []).filter((c) => {
    if (!onlyMisses) return true
    const d = [setDiff(c.tests_want, c.tests_got), setDiff(c.options_want, c.options_got)]
    return verdict(c) !== 'exact' || !c.fit_ok || c.citations_ok === false || d.some((x) => x.missed.length > 0)
  })

  return (
    <>
      <p className="run-meta muted">
        {[man.model, man.pathway_version && `pathway ${String(man.pathway_version)}`, man.contract_version && `contract ${String(man.contract_version)}`,
          man.created_at && String(man.created_at).replace('T', ' '), `${sc.scored ?? sc.cases?.length ?? 0} cases scored`]
          .filter(Boolean).join(' · ')}
      </p>
      {(!sc.final || unreviewed) && (
        <p className="banner banner-warn" role="status">
          {!sc.final && <><strong>Not a final run.</strong> </>}
          {unreviewed && <>Label status: {labels.map(([k, n]) => `${n} marked “${k}”`).join(', ')}. They haven’t been clinically reviewed yet.</>}
        </p>
      )}

      <section aria-labelledby="targets-h">
        <h2 id="targets-h" className="panel-h">Targets</h2>
        <ul className="tiles">
          {tiles(sc).map((t) => (
            <li key={t.key} className={`tile ${t.met === false ? 'tile-miss' : 'tile-met'}`}>
              <span className="tile-label">{t.label}</span>
              <span className="tile-value">{t.value}</span>
              {t.detail && <span className="tile-detail">{t.detail}</span>}
              <span className="tile-met-text">{t.met === false ? '✗ below target' : '✓ target met'}</span>
            </li>
          ))}
        </ul>
      </section>

      {sc.by_reason && (
        <section aria-labelledby="reason-h" className="panel table-wrap">
          <h2 id="reason-h" className="panel-h">By referral reason</h2>
          <table className="score-table">
            <thead>
              <tr><th scope="col">Reason</th><th scope="col">Cases</th><th scope="col">Urgency exact</th><th scope="col">Under</th>
                <th scope="col">Over</th><th scope="col">Tests recall</th><th scope="col">Facts recall</th><th scope="col">Options recall</th><th scope="col">Fit correct</th></tr>
            </thead>
            <tbody>
              {Object.entries(sc.by_reason).map(([reason, r]) => (
                <tr key={reason} className={r.under ? 'v-under' : ''}>
                  <th scope="row">{reason.replace(/_/g, ' ')}</th>
                  <td>{r.cases}</td><td>{r.urgency_exact}</td>
                  <td className={r.under ? 'missed' : ''}>{r.under}</td><td>{r.over}</td>
                  <td>{pct(r.tests_recall)}</td><td>{pct(r.facts_recall)}</td><td>{pct(r.options_recall)}</td>
                  <td>{r.fit_correct} / {r.cases}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <section aria-labelledby="cases-h" className="panel table-wrap">
        <div className="cases-head">
          <h2 id="cases-h" className="panel-h">Cases: label vs Lantern</h2>
          <label className="only-misses">
            <input type="checkbox" checked={onlyMisses} onChange={(e) => setOnlyMisses(e.target.checked)} /> Only cases with a difference
          </label>
        </div>
        <table className="score-table">
          <thead>
            <tr><th scope="col">Case</th><th scope="col">Reason</th><th scope="col">Engine</th><th scope="col">Urgency (label → Lantern)</th>
              <th scope="col">Tests</th><th scope="col">Options</th><th scope="col">Fit</th><th scope="col">Citations</th><th scope="col">More</th></tr>
          </thead>
          <tbody>{cases.map((c) => <CaseRow key={c.case_id} c={c} />)}</tbody>
        </table>
        {cases.length === 0 && <p className="muted">No differences.</p>}
      </section>
    </>
  )
}

export function InternalPage() {
  const [runId, setRunId] = useState(SCORECARDS[0]?.run_id ?? '')
  const sc = SCORECARDS.find((s) => s.run_id === runId)
  return (
    <div className="internal">
      <p className="eyebrow">Internal –</p>
      <div className="internal-head">
        <h1 className="queue-title">Evaluation</h1>
        {SCORECARDS.length > 1 && (
          <label className="user-picker">
            Run
            <select value={runId} onChange={(e) => setRunId(e.target.value)}>
              {SCORECARDS.map((s) => <option key={s.run_id} value={s.run_id}>{s.run_id}</option>)}
            </select>
          </label>
        )}
      </div>
      <p className="muted">Training cases only. Held-out results are never in the repo.</p>
      {sc ? <Run key={sc.run_id} sc={sc} /> : <div className="empty-state"><p>No scorecards committed yet.</p></div>}
    </div>
  )
}
