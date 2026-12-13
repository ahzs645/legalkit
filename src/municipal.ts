import { safePublisherUrl } from './citations.js'
import { createRuleFinding, FINDINGS_REPORT_FORMAT, type FindingsReport, type RuleFindingStatus } from './rules.js'

const statusMap = {
  info: 'reference',
  within: 'reference',
  outside: 'review_required',
  conflict: 'review_required',
  missing: 'missing_evidence',
  review: 'review_required',
  inactive: 'condition_not_triggered',
  unavailable: 'outside_scope',
} as const satisfies Record<string, RuleFindingStatus>

/** Only public source metadata and the screening results are needed to build an exchange report. */
export interface MunicipalScreen {
  format?: string
  current?: boolean
  engineRevision?: string
  evidence?: { capturedAt?: string }
  project: { date: string }
  observation: { observed: string; catalogue: string; documents: Readonly<Record<string, string>> }
  sources: Readonly<Record<string, { url: string; sha256: string }>>
  findings: readonly {
    id: string
    status: keyof typeof statusMap
    evidenceLevel?: 'provisional' | 'unresolved'
    conditionalStatus?: 'within' | 'outside' | 'inactive'
    title: string
    detail: string
    bylaw: string
    clause: string
    page: number
  }[]
}

function isDay(value: string): boolean {
  const day = Date.parse(value)
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(day) && new Date(day).toISOString().slice(0, 10) === value
}

/** Map a freshly evaluated PGMaps screen to the existing read-only exchange format.
 * An observed PDF date makes no assertion about commencement or certified currency. */
export function municipalFindingsReport(screen: MunicipalScreen, jurisdiction: string): FindingsReport {
  const { observation, project } = screen
  const sha = /^[0-9a-f]{64}$/
  if (!jurisdiction.trim() || !isDay(project.date) || !isDay(observation.observed) || !sha.test(observation.catalogue))
    throw Error('Invalid municipal jurisdiction, date or catalogue identity.')
  const versioned = screen.format === 'pgmaps-municipal-2'
  if (versioned && (!screen.engineRevision || !sha.test(screen.engineRevision) || typeof screen.current !== 'boolean'))
    throw Error('Missing municipal engine revision or scope.')
  const captured = screen.evidence?.capturedAt
  if (captured !== undefined && (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(captured) || !Number.isFinite(Date.parse(captured))))
    throw Error('Invalid map capture date.')
  if (screen.current === false && screen.findings.some(f => f.status !== 'unavailable'))
    throw Error('Unsupported reviews can only contain scope findings.')
  const seen = new Set<string>()
  return {
    format: FINDINGS_REPORT_FORMAT,
    producer: 'pgmaps',
    title: jurisdiction + ' municipal screening · ' + project.date,
    issues: [{ subject: jurisdiction, message: 'Advisory findings only. Verify effective dates, exceptions and approvals with the municipality.' }],
    entries: screen.findings.map(item => {
      const source = screen.sources[item.bylaw]
      const url = safePublisherUrl(source?.url)
      if (!source || !url?.startsWith('https://') || !sha.test(source.sha256) ||
          observation.documents[item.bylaw] !== source.sha256 || !Number.isSafeInteger(item.page) || item.page < 1)
        throw Error('Municipal source reference does not match the observed edition.')
      if (!item.id.trim() || seen.has(item.id) || !Object.hasOwn(statusMap, item.status))
        throw Error('Invalid or duplicate municipal finding.')
      // Never let a hypothetical comparison masquerade as the screening result.
      if (item.evidenceLevel !== undefined && item.evidenceLevel !== 'provisional' && item.evidenceLevel !== 'unresolved')
        throw Error('Invalid municipal evidence level.')
      if (item.conditionalStatus !== undefined && (
        item.status !== 'review' || item.evidenceLevel !== 'unresolved' ||
        !['within', 'outside', 'inactive'].includes(item.conditionalStatus)
      )) throw Error('A conditional comparison requires unresolved review.')
      if (item.evidenceLevel === 'provisional' && ['conflict','missing','unavailable','review'].includes(item.status))
        throw Error('Unresolved municipal findings must retain their hold.')
      seen.add(item.id)
      const status = item.status === 'unavailable' && item.id === 'edition'
        ? 'outside_source_window' : statusMap[item.status]
      if (project.date !== observation.observed && item.status !== 'unavailable')
        throw Error('Municipal findings cannot apply an observed edition to another date.')
      const instrument = 'Bylaw ' + item.bylaw
      return {
        id: item.id,
        details: [
          { label: 'Screening result', value: item.status },
          ...(item.evidenceLevel ? [{ label: 'Evidence level', value: item.evidenceLevel }] : []),
          ...(item.conditionalStatus ? [{ label: 'Only if the zone applies', value: item.conditionalStatus }] : []),
          { label: 'Source observed', value: observation.observed },
          ...(versioned ? [
            { label: 'Catalogue SHA-256', value: observation.catalogue },
            { label: 'Map capture (UTC)', value: captured ?? 'Unavailable' },
          ] : []),
          { label: 'PDF SHA-256', value: source.sha256 },
        ],
        finding: createRuleFinding({
          ruleId: item.id, jurisdiction, assessmentDate: project.date, status,
          packId: versioned ? 'pgmaps-municipal-2' : 'pgmaps-municipal-1',
          packVersion: versioned ? screen.engineRevision! : observation.catalogue,
          title: item.title, summary: item.detail,
          citations: [{
            sourceId: source.sha256, jurisdiction, instrument, provision: item.clause,
            label: instrument + ' · ' + item.clause + ' · PDF p. ' + item.page,
            publisherUrl: url.split('#')[0] + '#page=' + item.page,
          }],
        }),
      }
    }),
  }
}
