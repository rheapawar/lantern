import type { ChartFact } from '../api/schema'
import { groupChart } from './format'
import { Source } from './Source'

function FactRow({ caseId, f, cited }: { caseId: string; f: ChartFact; cited: boolean }) {
  const [latest, ...earlier] = f.items ?? []
  return (
    <li className="fact">
      <span className="fact-name">
        {f.text}
        {cited && <span className="cited" title="The model cited this fact">cited</span>}
      </span>
      <span className="fact-values">
        {latest && <Source caseId={caseId} src={latest} />}
        {earlier.length > 0 && (
          <span className="fact-earlier">
            <span className="sr-only">Earlier: </span>
            {earlier.map((it, i) => <Source key={`${it.ref}-${i}`} caseId={caseId} src={it} />)}
          </span>
        )}
      </span>
    </li>
  )
}

export function ChartPanel({ caseId, chart, citedIds }: { caseId: string; chart: ChartFact[]; citedIds: Set<string> }) {
  const { groups, notFound } = groupChart(chart)
  return (
    <section className="panel" aria-labelledby="chart-h">
      <h2 id="chart-h" className="panel-h">Chart facts</h2>
      <p className="panel-hint">Hover or tab to a value to see its source. Newest first.</p>
      {groups.map((g) => (
        <div key={g.id} className="fact-group">
          <h3 className="sub-h">{g.label}</h3>
          <ul className="facts">
            {g.facts.map((f) => <FactRow key={f.id} caseId={caseId} f={f} cited={citedIds.has(f.id)} />)}
          </ul>
        </div>
      ))}
      {notFound.length > 0 && (
        <details className="fact-group not-found">
          <summary>Not found in the chart ({notFound.length})</summary>
          <ul className="nf-list">{notFound.map((f) => <li key={f.id}>{f.text}</li>)}</ul>
        </details>
      )}
    </section>
  )
}
