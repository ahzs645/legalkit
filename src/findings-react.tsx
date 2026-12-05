import { useRef, useState, type ChangeEvent } from 'react'
import { safePublisherUrl } from './citations.js'
import { decodeFindingsReport, MAX_FINDINGS_REPORT_BYTES, type FindingsReport } from './findings-report.js'
import type { RuleFinding, RuleValue } from './rules.js'

const PAGE_SIZE = 25
const PRODUCER_LABEL = { societyer: 'Societyer', pgmaps: 'PGMaps', 'contract-review': 'Contract review', 'site-evidence-review': 'Site evidence review' }
const STATUS_LABEL: Record<RuleFinding['status'], string> = {
  reference: 'Reference', condition_triggered: 'Condition triggered', condition_not_triggered: 'Condition not triggered',
  review_required: 'Review required', missing_evidence: 'Missing evidence', outside_scope: 'Outside scope',
  outside_source_window: 'Outside source coverage',
}

function displayValue(value: RuleValue | null): string {
  return value === null ? 'Unanswered' : Array.isArray(value) ? value.join(', ') : String(value)
}

export function FindingsReportReader() {
  const [report, setReport] = useState<FindingsReport>()
  const [error, setError] = useState('')
  const [page, setPage] = useState(0)
  const latestRead = useRef(0)

  async function openReport(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file) return
    const read = ++latestRead.current
    try {
      if (file.size > MAX_FINDINGS_REPORT_BYTES) throw new Error('Choose a findings report under 16 MiB.')
      const next = decodeFindingsReport(await file.text())
      if (read !== latestRead.current) return
      setPage(0)
      setReport(next)
      setError('')
    } catch (error) {
      if (read === latestRead.current) setError(error instanceof Error ? error.message : String(error))
    }
  }

  return (
    <details className="lkcr-finding-report">
      <summary>View findings report</summary>
      <div className="lkcr-exports">
        <label className="lkcr-action lkcr-open-project">
          Open findings report
          <input type="file" accept=".json,application/json" onChange={(event) => void openReport(event)} />
        </label>
        {report && <button className="lkcr-action" type="button" onClick={() => { latestRead.current++; setReport(undefined); setError('') }}>Close report</button>}
      </div>
      {error && <p className="lkcr-error" role="alert">{error}</p>}
      {report && (
        <section aria-label="Findings report">
          <h3>{report.title}</h3>
          <p className="lkcr-total">{PRODUCER_LABEL[report.producer]} · {report.entries.length} findings · Read-only snapshot</p>
          {report.issues?.map(({ subject, message }, index) => <p className="lkcr-warning" key={index}>{subject} — {message}</p>)}
          {report.entries.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map(({ id, subject, details, finding }) => (
            <details className="lkcr-finding-entry" key={id}>
              <summary>{finding.title} · {STATUS_LABEL[finding.status]}</summary>
              {subject && <p>{subject}</p>}
              <p className="lkcr-total">{[`${finding.packId} ${finding.packVersion}`, finding.ruleId, finding.jurisdiction, finding.assessmentDate].filter(Boolean).join(' · ')}</p>
              {finding.summary && <p>{finding.summary}</p>}
              {details?.length ? <dl>{details.map(({ label, value }, index) => <div key={index}><dt>{label}</dt><dd>{value}</dd></div>)}</dl> : null}
              {finding.citations.length > 0 && <ul aria-label="Sources">{finding.citations.map((citation, index) => {
                const href = safePublisherUrl(citation.publisherUrl)
                const pointInTime = safePublisherUrl(citation.pointInTimeUrl)
                const label = citation.fullCitation || [citation.instrument, citation.provision].filter(Boolean).join(' ')
                return <li key={index}>
                  {href ? <a href={href} target="_blank" rel="noreferrer">{label}</a> : label}
                  {pointInTime && pointInTime !== href && <> · <a href={pointInTime} target="_blank" rel="noreferrer">Point-in-time source</a></>}
                  {citation.caveat && <p>{citation.caveat}</p>}
                </li>
              })}</ul>}
              {(finding.evidence.supplied.length > 0 || finding.evidence.missing.length > 0) && <ul aria-label="Evidence">
                {[...finding.evidence.supplied, ...finding.evidence.missing].map((item, index) => <li key={index}>
                  {item.label ?? item.factId} · {displayValue(item.value)}{item.reference && ` · ${item.reference}`}
                </li>)}
              </ul>}
              {finding.trace.length > 0 && <details>
                <summary>Decision trace</summary>
                {finding.trace.map(({ phase, groups }, index) => <div key={index}>
                  <strong>{phase}</strong>
                  {groups.map((group, groupIndex) => <ul key={groupIndex}>{group.map((check, checkIndex) => <li key={checkIndex}>
                    {check.factId} {check.operator} {displayValue(check.expected)} · {displayValue(check.actual)} · {displayValue(check.result)}
                  </li>)}</ul>)}
                </div>)}
              </details>}
            </details>
          ))}
          {report.entries.length > PAGE_SIZE && <div className="lkcr-exports">
            <button className="lkcr-action" type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous findings</button>
            <button className="lkcr-action" type="button" disabled={(page + 1) * PAGE_SIZE >= report.entries.length} onClick={() => setPage(page + 1)}>Next findings</button>
          </div>}
        </section>
      )}
    </details>
  )
}
