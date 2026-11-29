// Right column, read-only for now (editing arrives in step 4).
// Model output is always labelled as a suggestion; the specialist's own choices are the ticks.
import type { ReactNode } from 'react'
import type { CardView, ChartFact, TestRow } from '../api/schema'
import { Source } from './Source'
import { TEST_STATUS_LABEL, formatValue } from './format'

function Suggest({ children }: { children: ReactNode }) {
  return <span className="suggest"><span className="suggest-k">Model</span> {children}</span>
}

// Before anyone has worked the card, the ticks are the pathway's pre-ticks.
// Afterwards they are exactly what the specialist saved.
function testTicked(view: CardView, t: TestRow): boolean {
  return view.state === 'new' ? t.prechecked : (view.specialist.selected_tests ?? []).includes(t.id)
}

function Tests({ view, verified }: { view: CardView; verified: boolean }) {
  const { card } = view
  return (
    <section className="panel" aria-labelledby="tests-h">
      <h2 id="tests-h" className="panel-h">Tests before the visit</h2>
      <ul className="checklist">
        {card.tests.map((t) => (
          <li key={t.id} className="check-row">
            <label className="check-main">
              <input type="checkbox" checked={testTicked(view, t)} disabled readOnly />
              <span className="check-name">{t.name}</span>
            </label>
            <div className="check-detail">
              <span className={`tstatus tstatus-${t.status}`}>{TEST_STATUS_LABEL[t.status]}</span>
              {t.prechecked && <span className="pill">Pathway pre-tick</span>}
              {t.last && (
                <span className="last">
                  Last: <Source caseId={card.case_id} src={t.last}>{formatValue(t.last.value, t.last.unit)}</Source>
                  {t.last.ago && <span className="muted"> · {t.last.ago}</span>}
                </span>
              )}
              {t.valid_days != null && <span className="muted">valid {t.valid_days} days</span>}
            </div>
            {verified && t.include != null && (
              <div className="check-model">
                <Suggest>{t.include ? 'would include' : 'would leave out'}</Suggest>
                {t.why && <span className="model-why">{t.why}</span>}
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

function Options({ view, verified, facts }: { view: CardView; verified: boolean; facts: Map<string, ChartFact> }) {
  const { card } = view
  const chosen = view.specialist.selected_options ?? []
  if (card.options.length === 0) return null
  return (
    <section className="panel" aria-labelledby="opts-h">
      <h2 id="opts-h" className="panel-h">Interim options</h2>
      <p className="panel-hint">Never pre-ticked. The specialist decides.</p>
      <ul className="checklist">
        {card.options.map((o) => {
          const relevant = verified && o.relevant === true
          return (
            <li key={o.id} className={`check-row${relevant ? ' is-relevant' : ''}`}>
              <label className="check-main">
                <input type="checkbox" checked={chosen.includes(o.id)} disabled readOnly />
                <span className="check-name">{o.text}</span>
              </label>
              {o.decision_facts && o.decision_facts.length > 0 && (
                <div className="dfacts">
                  {o.decision_facts.map((g) => (
                    <div key={g.group} className="dgroup">
                      <span className="dgroup-h">{g.group}</span>
                      <ul>
                        {g.facts.map((id) => {
                          const f = facts.get(id)
                          const it = f?.items?.[0]
                          return (
                            <li key={id}>
                              <span className="muted">{f?.text ?? id}:</span>{' '}
                              {it ? <Source caseId={card.case_id} src={it} /> : <em className="muted">not in chart</em>}
                            </li>
                          )
                        })}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
              {relevant && (
                <div className="check-model">
                  <Suggest>flagged as relevant</Suggest>
                  {o.why && <span className="model-why">{o.why}</span>}
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function PlanBox({ view }: { view: CardView }) {
  return (
    <section className="panel" aria-labelledby="plan-h">
      <h2 id="plan-h" className="panel-h">Interim plan</h2>
      <p className="panel-hint">Written by the specialist. Lantern never drafts this.</p>
      <textarea
        className="plan-box"
        aria-labelledby="plan-h"
        value={view.specialist.interim_plan_text}
        placeholder="Nothing written yet."
        readOnly
        rows={5}
      />
    </section>
  )
}

function Fit({ view, verified }: { view: CardView; verified: boolean }) {
  const { fit } = view.card
  const chosen = view.specialist.chosen_fit
  return (
    <section className="panel" aria-labelledby="fit-h">
      <h2 id="fit-h" className="panel-h">Who should see this</h2>
      <ul className="fit-list">
        {Object.entries(fit.choices).map(([id, text]) => (
          <li key={id}>
            <label className="check-main">
              <input type="radio" name="fit" checked={chosen === id} disabled readOnly />
              <span>{text}</span>
            </label>
            {verified && fit.suggested === id && <Suggest>suggests this</Suggest>}
          </li>
        ))}
      </ul>
      {verified && fit.reason && <p className="model-why"><span className="suggest-k">Model</span> {fit.reason}</p>}
      {fit.routing && fit.routing.length > 0 && (
        <div className="routing">
          <h3 className="sub-h">Routing notes</h3>
          <ul>
            {fit.routing.map((r) => (
              <li key={r.id}>
                {r.note}
                {r.suggest_fit && <> <span className="pill">points to {fit.choices[r.suggest_fit] ?? r.suggest_fit}</span></>}
                {r.why && r.why.length > 0 && <span className="muted"> — {r.why.join('; ')}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

function Notes({ view, verified }: { view: CardView; verified: boolean }) {
  const { card } = view
  const hints = card.hints ?? []
  const missing = verified ? card.missing_info ?? [] : []
  const warnings = card.warnings ?? []
  if (!hints.length && !missing.length && !warnings.length) return null
  return (
    <section className="panel" aria-labelledby="notes-h">
      <h2 id="notes-h" className="panel-h">Worth knowing</h2>
      {warnings.length > 0 && (
        <div className="warnings">
          <h3 className="sub-h">Verifier warnings</h3>
          <ul>{warnings.map((w, i) => <li key={i}><span aria-hidden="true">!</span> {w}</li>)}</ul>
        </div>
      )}
      {hints.length > 0 && (
        <div>
          <h3 className="sub-h">Hints</h3>
          <ul>
            {hints.map((h) => (
              <li key={h.id}>{h.text}{h.why && h.why.length > 0 && <span className="muted"> — {h.why.join('; ')}</span>}</li>
            ))}
          </ul>
        </div>
      )}
      {missing.length > 0 && (
        <div>
          <h3 className="sub-h">Missing information <span className="suggest-k">Model</span></h3>
          <ul>{missing.map((m, i) => <li key={i}>{m}</li>)}</ul>
        </div>
      )}
    </section>
  )
}

export function PlanPanel({ view, verified }: { view: CardView; verified: boolean }) {
  const facts = new Map(view.card.chart.map((f) => [f.id, f]))
  return (
    <div className="plan-col">
      <Tests view={view} verified={verified} />
      <Options view={view} verified={verified} facts={facts} />
      <PlanBox view={view} />
      <Fit view={view} verified={verified} />
      <Notes view={view} verified={verified} />
    </div>
  )
}
