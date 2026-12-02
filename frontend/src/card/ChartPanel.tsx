import type { Card, ChartFact } from '../api/schema'
import { groupChart, pathwayGroups } from './format'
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

// a fact the chart doesn't have; some point at the referral note instead
const missingLabel = (f: ChartFact) =>
  (f.items ?? []).some((it) => it.from_note) && !/referral note/i.test(f.text)
    ? `${f.text} (check the referral note)`
    : f.text

function FactList({ caseId, facts, citedIds }: { caseId: string; facts: ChartFact[]; citedIds: Set<string> }) {
  if (facts.length === 0) return null
  return (
    <ul className="facts">
      {facts.map((f) => <FactRow key={f.id} caseId={caseId} f={f} cited={citedIds.has(f.id)} />)}
    </ul>
  )
}

function Collapsed({ facts, title }: { facts: ChartFact[]; title: string }) {
  if (facts.length === 0) return null
  return (
    <details className="fact-group not-found">
      <summary>{title} ({facts.length})</summary>
      <ul className="nf-list">{facts.map((f) => <li key={f.id}>{missingLabel(f)}</li>)}</ul>
    </details>
  )
}

interface Props {
  caseId: string
  chart: ChartFact[]
  chartGroups: Card['chart_groups']
  citedIds: Set<string>
  profileIds?: string[]
}

// Left: the patient's general profile (config/fhir_map.yaml profile_facts, in that order).
function Profile({ caseId, facts, citedIds }: { caseId: string; facts: ChartFact[]; citedIds: Set<string> }) {
  const found = facts.filter((f) => f.found)
  const missing = facts.filter((f) => !f.found)
  return (
    <section className="panel profile-panel" aria-labelledby="profile-h">
      <h2 id="profile-h" className="panel-h">Patient profile</h2>
      <FactList caseId={caseId} facts={found} citedIds={citedIds} />
      {missing.length > 0 && (
        <p className="group-missing"><span className="qlabel">Not in the chart</span> {missing.map(missingLabel).join('; ')}</p>
      )}
    </section>
  )
}

export function ChartPanel({ caseId, chart, chartGroups, citedIds, profileIds = [] }: Props) {
  const byId = new Map(chart.map((f) => [f.id, f]))
  const profile = profileIds.map((id) => byId.get(id)).filter((f): f is ChartFact => f !== undefined)
  const inProfile = new Set(profile.map((f) => f.id))
  // pathway groups keep every fact they name (age matters to stroke risk); only "other" drops profile facts
  const grouped = new Set((chartGroups ?? []).map((g) => g.group))
  const rest = chart.filter((f) => !inProfile.has(f.id) || (f.group != null && grouped.has(f.group)))
  const pathway = pathwayGroups(rest, chartGroups)
  const facts = (
    <section className="panel" aria-labelledby="chart-h">
      <h2 id="chart-h" className="panel-h">{profile.length > 0 ? 'For this referral' : 'Chart facts'}</h2>
      <p className="panel-hint">Hover or tab to a value to see its source. Sorted by recency</p>

      {pathway ? (
        <>
          {pathway.groups.map((g) => (
            <div key={g.group} className="fact-group">
              <h3 className="sub-h">{g.group}</h3>
              {g.why && <p className="group-why">{g.why}</p>}
              <FactList caseId={caseId} facts={g.found} citedIds={citedIds} />
              {/* inside a pathway group, a gap is itself useful, so it stays visible */}
              {g.missing.length > 0 && (
                <p className="group-missing">
                  <span className="qlabel">Not in the chart</span> {g.missing.map(missingLabel).join('; ')}
                </p>
              )}
            </div>
          ))}
          {(pathway.other.found.length > 0 || pathway.other.missing.length > 0) && (
            <div className="fact-group">
              <h3 className="sub-h">Other chart facts</h3>
              <FactList caseId={caseId} facts={pathway.other.found} citedIds={citedIds} />
              <Collapsed facts={pathway.other.missing} title="Not in the chart" />
            </div>
          )}
        </>
      ) : (
        <LegacyGroups caseId={caseId} chart={chart} citedIds={citedIds} />
      )}
    </section>
  )
  if (profile.length === 0) return facts
  return (
    <div className="chart-split">
      <Profile caseId={caseId} facts={profile} citedIds={citedIds} />
      {facts}
    </div>
  )
}

// cards made before contract 0.5 have no pathway groups: group by where the value came from
function LegacyGroups({ caseId, chart, citedIds }: { caseId: string; chart: ChartFact[]; citedIds: Set<string> }) {
  const { groups, notFound } = groupChart(chart)
  return (
    <>
      {groups.map((g) => (
        <div key={g.id} className="fact-group">
          <h3 className="sub-h">{g.label}</h3>
          <FactList caseId={caseId} facts={g.facts} citedIds={citedIds} />
        </div>
      ))}
      <Collapsed facts={notFound} title="Not found in the chart" />
    </>
  )
}
