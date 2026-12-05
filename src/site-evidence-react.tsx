import { useId, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { formatCitationLabel, safePublisherUrl } from './citations.js'
import { downloadFile } from './download.js'
import { encodeFindingsReport, FINDINGS_REPORT_FORMAT } from './findings-report.js'
import type { RuleFinding, RuleValue } from './rules.js'
import {
  decodeSiteEvidence,
  evaluateSiteReview,
  MAX_SITE_EVIDENCE_BYTES,
  siteEvidenceSourceUrl,
  type BoardSiteEvidence,
  type GisSiteEvidence,
  type SiteEvidence,
} from './site-evidence.js'

export interface SiteEvidenceReviewProps {
  className?: string
  theme?: 'light' | 'dark' | 'system'
  showHeading?: boolean
  trustedRestrictedOrigin?: string
  gisEvidence?: GisSiteEvidence
  boardEvidence?: BoardSiteEvidence
}

type FileSlot = 'current' | 'earlier' | 'board'
type ImportedEvidence<T extends SiteEvidence> = { name: string; evidence: T }
type Imports = {
  current?: ImportedEvidence<GisSiteEvidence>
  earlier?: ImportedEvidence<GisSiteEvidence>
  board?: ImportedEvidence<BoardSiteEvidence>
}
type ContextFields = { siteId: string; boundaryVersion: string; layerId: string; layerVersion: string; layerAsOf: string }
type Review = ReturnType<typeof evaluateSiteReview>

const FILE_SLOTS: readonly [FileSlot, string][] = [
  ['current', 'Current GIS evidence'],
  ['earlier', 'Earlier GIS evidence'],
  ['board', 'Board evidence'],
]
const CONTEXT_FIELDS: readonly [keyof ContextFields, string][] = [
  ['siteId', 'Site ID'],
  ['boundaryVersion', 'Current boundary revision'],
  ['layerId', 'Current layer ID'],
  ['layerVersion', 'Current layer revision'],
  ['layerAsOf', 'Current layer as of'],
]
const STATUS_LABELS: Record<RuleFinding['status'], string> = {
  reference: 'Reference',
  condition_triggered: 'Condition triggered',
  condition_not_triggered: 'Condition not triggered',
  review_required: 'Review required',
  missing_evidence: 'Missing evidence',
  outside_scope: 'Outside scope',
  outside_source_window: 'Outside source coverage',
}

function messageFrom(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function displayValue(value: RuleValue | null): string {
  if (value === null) return 'Unknown'
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  return Array.isArray(value) ? value.join(', ') : String(value)
}

function SnapshotDetails({ evidence, trustedRestrictedOrigin }: {
  evidence: SiteEvidence
  trustedRestrictedOrigin?: string
}) {
  const href = siteEvidenceSourceUrl(evidence, { allowRestricted: !!trustedRestrictedOrigin, trustedRestrictedOrigin })
  return (
    <div className="lkse-snapshot">
      <dl>
        <div><dt>Site</dt><dd>{evidence.site.siteId}</dd></div>
        <div><dt>Boundary revision</dt><dd>{evidence.site.boundaryVersion}</dd></div>
        <div><dt>Record</dt><dd>{evidence.source.recordId}</dd></div>
        <div><dt>Record revision</dt><dd>{evidence.source.recordVersion}</dd></div>
        <div><dt>Recorded</dt><dd>{evidence.source.recordedAt}</dd></div>
        <div><dt>Snapshot status</dt><dd>{evidence.status}</dd></div>
        {evidence.kind === 'gis' && (
          <>
            <div><dt>Layer</dt><dd>{evidence.layer.id}</dd></div>
            <div><dt>Layer revision</dt><dd>{evidence.layer.version}</dd></div>
            <div><dt>Layer as of</dt><dd>{evidence.layer.asOf}</dd></div>
            <div><dt>Mapped area</dt><dd>{evidence.area.name}</dd></div>
            <div><dt>Intersection area</dt><dd>{evidence.intersectionHectares} ha</dd></div>
          </>
        )}
        {evidence.kind === 'board' && evidence.decidedAt && <div><dt>Decision recorded</dt><dd>{evidence.decidedAt}</dd></div>}
      </dl>
      {href && <a href={href} target="_blank" rel="noreferrer">Open source record</a>}
      {evidence.source.access === 'restricted' && <p>Restricted record. Use your normal access in the source app.</p>}
    </div>
  )
}

function Finding({ id, finding }: { id: keyof Review['findings']; finding: RuleFinding }) {
  const heading = useId()
  const evidence = [...finding.evidence.supplied, ...finding.evidence.missing]
  return (
    <article className="lkse-card lkse-finding" aria-labelledby={heading} data-finding={id} data-status={finding.status}>
      <h3 id={heading}>{finding.title}</h3>
      <p className="lkse-status">{STATUS_LABELS[finding.status]}</p>
      {finding.summary && <p className="lkse-finding-summary">{finding.summary}</p>}
      {evidence.length > 0 && <dl aria-label="Evidence">{evidence.map((item, index) => (
        <div key={`${item.factId}-${index}`}>
          <dt>{item.label ?? item.factId}</dt>
          <dd>{displayValue(item.value)}{item.reference && <small>{item.reference}</small>}</dd>
        </div>
      ))}</dl>}
      {finding.citations.length > 0 && <ul aria-label="Sources" className="lkse-citations">{finding.citations.map((citation) => {
        const href = safePublisherUrl(citation.publisherUrl)
        const label = citation.fullCitation || formatCitationLabel(citation)
        return <li key={`${citation.sourceId}-${citation.provision ?? ''}`}>
          {href ? <a href={href} target="_blank" rel="noreferrer">{label}</a> : label}
          {citation.caveat && <p>{citation.caveat}</p>}
        </li>
      })}</ul>}
      {finding.trace.length > 0 && <details className="lkse-trace">
        <summary>Decision trace</summary>
        {finding.trace.map((stage, index) => <div key={`${stage.phase}-${index}`}>
          <h4>{stage.phase}</h4>
          {stage.groups.map((group, groupIndex) => <ul key={groupIndex}>{group.map((check, checkIndex) => (
            <li key={`${check.factId}-${checkIndex}`}>
              {check.factId} {check.operator} {displayValue(check.expected)} · Actual {displayValue(check.actual)} · {displayValue(check.result)}
            </li>
          ))}</ul>)}
        </div>)}
      </details>}
    </article>
  )
}

export function SiteEvidenceReview({
  className,
  theme = 'system',
  showHeading = true,
  trustedRestrictedOrigin,
  gisEvidence,
  boardEvidence,
}: SiteEvidenceReviewProps) {
  const uid = useId()
  const [imports, setImports] = useState<Imports>({})
  const [busy, setBusy] = useState<Partial<Record<FileSlot, boolean>>>({})
  const [fileErrors, setFileErrors] = useState<Partial<Record<FileSlot, string>>>({})
  const [gisChoice, setGisChoice] = useState<'current' | 'earlier'>('current')
  const [fields, setFields] = useState<{ base: string; overrides: Partial<ContextFields> }>({ base: '', overrides: {} })
  const [assessmentDate, setAssessmentDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [maxAge, setMaxAge] = useState('')
  const [review, setReview] = useState<{ context: string; result: Review }>()
  const [reviewError, setReviewError] = useState('')
  const generations = useRef<Record<FileSlot, number>>({ current: 0, earlier: 0, board: 0 })

  const current = imports.current?.evidence ?? gisEvidence
  const earlier = imports.earlier?.evidence
  const board = imports.board?.evidence ?? boardEvidence
  const gis = gisChoice === 'earlier' ? earlier : current
  const baseFields: ContextFields = {
    siteId: current?.site.siteId ?? '',
    boundaryVersion: current?.site.boundaryVersion ?? '',
    layerId: current?.layer.id ?? '',
    layerVersion: current?.layer.version ?? '',
    layerAsOf: current?.layer.asOf ?? '',
  }
  const base = JSON.stringify(baseFields)
  const contextFields = fields.base === base ? { ...baseFields, ...fields.overrides } : baseFields
  const context = JSON.stringify([contextFields, assessmentDate, maxAge, current, gis, board])
  const result = review?.context === context ? review.result : undefined

  async function openFile(slot: FileSlot, event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file) return
    const request = ++generations.current[slot]
    setBusy((previous) => ({ ...previous, [slot]: true }))
    setFileErrors((previous) => ({ ...previous, [slot]: undefined }))
    try {
      if (file.size > MAX_SITE_EVIDENCE_BYTES) throw new Error('Choose a site evidence file under 64 KiB.')
      const evidence = decodeSiteEvidence(await file.text())
      if (generations.current[slot] !== request) return
      if (slot === 'board') {
        if (evidence.kind !== 'board') throw new Error('Choose a board evidence file from Societyer.')
        setImports((previous) => ({ ...previous, board: { name: file.name, evidence } }))
      } else {
        if (evidence.kind !== 'gis') throw new Error('Choose a GIS evidence file from PGMaps.')
        setImports((previous) => ({ ...previous, [slot]: { name: file.name, evidence } }))
        if (slot === 'current') {
          setFields({ base: '', overrides: {} })
          setGisChoice('current')
        }
      }
      setReview(undefined)
      setReviewError('')
    } catch (error) {
      if (generations.current[slot] === request) setFileErrors((previous) => ({ ...previous, [slot]: messageFrom(error) }))
    } finally {
      if (generations.current[slot] === request) setBusy((previous) => ({ ...previous, [slot]: false }))
    }
  }

  function removeFile(slot: FileSlot) {
    generations.current[slot]++
    setImports((previous) => ({ ...previous, [slot]: undefined }))
    setBusy((previous) => ({ ...previous, [slot]: false }))
    setFileErrors((previous) => ({ ...previous, [slot]: undefined }))
    if (slot === 'current') setFields({ base: '', overrides: {} })
    if (slot === 'earlier') setGisChoice('current')
    setReview(undefined)
    setReviewError('')
  }

  function evaluate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setReviewError('')
    try {
      const site = { siteId: contextFields.siteId.trim(), boundaryVersion: contextFields.boundaryVersion.trim() }
      const layer = { id: contextFields.layerId.trim(), version: contextFields.layerVersion.trim(), asOf: contextFields.layerAsOf.trim() }
      if (!site.siteId || !site.boundaryVersion) throw new Error('Enter the current site ID and boundary revision.')
      if (Object.values(layer).some(Boolean) && !Object.values(layer).every(Boolean)) throw new Error('Enter the current layer ID, revision, and as-of date together.')
      const next = evaluateSiteReview({
        site,
        assessmentDate,
        gis,
        board,
        currentLayer: layer.id ? layer : undefined,
        currentAreaId: current?.area.id,
        maxLayerAgeDays: maxAge === '' ? undefined : Number(maxAge),
      })
      setReview({ result: next, context })
    } catch (error) {
      setReview(undefined)
      setReviewError(messageFrom(error))
    }
  }

  function downloadFindings() {
    if (!result) return
    const subject = result.site.siteId
    const details = [
      { label: 'Boundary revision', value: result.site.boundaryVersion },
      { label: 'Review date', value: result.assessmentDate },
    ]
    const mappedDetails = [
      ...details,
      ...CONTEXT_FIELDS.slice(2).flatMap(([id, label]) => contextFields[id].trim() ? [{ label, value: contextFields[id].trim() }] : []),
      ...(current ? [{ label: 'Current GIS reference', value: `${current.source.recordId} · ${current.source.recordVersion}` }] : []),
      ...(current ? [{ label: 'Current mapped area', value: `${current.area.name} (${current.area.id})` }] : []),
      ...(gis ? [{ label: 'GIS measurement', value: `${gis.source.recordId} · ${gis.source.recordVersion}` }] : []),
      ...(maxAge ? [{ label: 'Maximum layer age (days)', value: maxAge }] : []),
    ]
    const boardDetails = [
      ...details,
      ...(board ? [{ label: 'Board evidence', value: `${board.source.recordId} · ${board.source.recordVersion}` }] : []),
    ]
    try {
      const text = encodeFindingsReport({
        format: FINDINGS_REPORT_FORMAT,
        producer: 'site-evidence-review',
        title: `Site evidence review · ${subject}`,
        entries: [
          { id: 'mapped-area', subject, details: mappedDetails, finding: result.findings.mappedArea },
          { id: 'board-approval', subject, details: boardDetails, finding: result.findings.boardApproval },
        ],
      })
      downloadFile(new Blob([text], { type: 'application/json' }), 'site-evidence.findings.json')
    } catch (error) {
      setReviewError(messageFrom(error))
    }
  }

  const selectedFiles = { current, earlier, board }
  const reading = Object.values(busy).some(Boolean)

  return (
    <section className={['lkse', className].filter(Boolean).join(' ')} data-theme={theme}
      aria-labelledby={showHeading ? `${uid}-title` : undefined} aria-label={showHeading ? undefined : 'Site evidence review'}>
      <header className="lkse-header">
        {showHeading && <h1 id={`${uid}-title`}>Site evidence review</h1>}
        <p>Check mapped area and board approval for the same site boundary. This browser reads evidence snapshots locally. Confirm the live records in their source apps.</p>
      </header>
      <section aria-labelledby={`${uid}-files`} className="lkse-section">
        <h2 id={`${uid}-files`}>Evidence snapshots</h2>
        <div className="lkse-files">
          {FILE_SLOTS.map(([slot, label]) => {
            const imported = imports[slot]
            const evidence = selectedFiles[slot]
            return <div className="lkse-card lkse-file" key={slot}>
              <label htmlFor={`${uid}-${slot}`}>{label}</label>
              <input id={`${uid}-${slot}`} type="file" accept=".json,application/json" onChange={(event) => void openFile(slot, event)} />
              {busy[slot] && <p className="lkse-muted" role="status">Reading evidence…</p>}
              {fileErrors[slot] && <p className="lkse-error" role="alert">{fileErrors[slot]}</p>}
              {evidence && <>
                <div className="lkse-file-actions">
                  <p>{imported?.name ?? 'Selected in this app'}</p>
                  {imported && <button type="button" aria-label={`Remove ${label.toLowerCase()}`} onClick={() => removeFile(slot)}>Remove</button>}
                </div>
                <SnapshotDetails evidence={evidence} trustedRestrictedOrigin={evidence === boardEvidence ? trustedRestrictedOrigin : undefined} />
              </>}
            </div>
          })}
        </div>
      </section>
      <form className="lkse-card lkse-context" aria-labelledby={`${uid}-context`} onSubmit={evaluate}>
        <h2 id={`${uid}-context`}>Current review context</h2>
        <p className="lkse-muted">Confirm the current identifiers and dates. Change them when you know a newer boundary or layer revision.</p>
        {current && <p className="lkse-muted">Current mapped area: {current.area.name} ({current.area.id})</p>}
        <div className="lkse-fields">
          {CONTEXT_FIELDS.map(([key, label]) => <div className="lkse-field" key={key}>
            <label htmlFor={`${uid}-${key}`}>{label}</label>
            <input id={`${uid}-${key}`} type="text" maxLength={500} value={contextFields[key]}
              required={key === 'siteId' || key === 'boundaryVersion'} placeholder={key === 'layerAsOf' ? 'YYYY-MM-DD' : undefined}
              onChange={(event) => {
                const value = event.currentTarget.value
                setFields((previous) => ({ base, overrides: { ...(previous.base === base ? previous.overrides : {}), [key]: value } }))
                setReviewError('')
              }} />
          </div>)}
          <div className="lkse-field">
            <label htmlFor={`${uid}-assessment-date`}>Review date</label>
            <input id={`${uid}-assessment-date`} type="date" value={assessmentDate} required aria-describedby={`${uid}-date-help`} onChange={(event) => {
              setAssessmentDate(event.currentTarget.value)
              setReviewError('')
            }} />
            <p id={`${uid}-date-help`} className="lkse-muted">Includes records through the end of this day in UTC.</p>
          </div>
          <div className="lkse-field">
            <label htmlFor={`${uid}-max-age`}>Maximum layer age (days)</label>
            <input id={`${uid}-max-age`} type="number" min={0} step={1} value={maxAge} placeholder="Optional" onChange={(event) => setMaxAge(event.currentTarget.value)} />
          </div>
        </div>
        {earlier && <fieldset className="lkse-choice">
          <legend>GIS measurement to review</legend>
          <label><input name={`${uid}-gis-choice`} type="radio" checked={gisChoice === 'current'} onChange={() => setGisChoice('current')} /> Current GIS snapshot</label>
          <label><input name={`${uid}-gis-choice`} type="radio" checked={gisChoice === 'earlier'} onChange={() => setGisChoice('earlier')} /> Earlier GIS snapshot</label>
        </fieldset>}
        <div className="lkse-actions">
          <button type="submit" className="lkse-primary" disabled={reading}>Evaluate evidence</button>
          {result && <button type="button" onClick={downloadFindings} disabled={reading}>Download findings</button>}
        </div>
        {reviewError && <p className="lkse-error" role="alert">{reviewError}</p>}
      </form>
      {result && <section className="lkse-section" aria-labelledby={`${uid}-findings`}>
        <h2 id={`${uid}-findings`}>Site review findings</h2>
        <div className="lkse-findings">
          <Finding id="mappedArea" finding={result.findings.mappedArea} />
          <Finding id="boardApproval" finding={result.findings.boardApproval} />
        </div>
      </section>}
    </section>
  )
}

export default SiteEvidenceReview
