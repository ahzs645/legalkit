import type { RuleFinding, RuleValue } from './rules.js'

export const FINDINGS_REPORT_FORMAT = 'legalkit-findings/v1'
export const MAX_FINDINGS_REPORT_BYTES = 16 * 1024 * 1024

export interface FindingsReportEntry {
  id: string
  subject?: string
  /** Host-specific context for the reader, such as a nominal date or a case scope. */
  details?: readonly { label: string; value: string }[]
  finding: RuleFinding
}

export interface FindingsReport {
  format: typeof FINDINGS_REPORT_FORMAT
  producer: 'societyer' | 'pgmaps' | 'contract-review' | 'site-evidence-review'
  title: string
  entries: readonly FindingsReportEntry[]
  issues?: readonly { subject: string; message: string }[]
}

const statuses = ['reference', 'condition_triggered', 'condition_not_triggered', 'review_required', 'missing_evidence', 'outside_scope', 'outside_source_window']
const producers = ['societyer', 'pgmaps', 'contract-review', 'site-evidence-review']
const phases = ['scope', 'condition', 'exception']
const nonempty = (value: unknown): value is string => typeof value === 'string' && !!value.trim()
const optionalText = (value: unknown) => value === undefined || typeof value === 'string'
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const scalar = (value: unknown) => typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value)
const ruleValue = (value: unknown): value is RuleValue => scalar(value) || Array.isArray(value) && value.every(scalar)
const truth = (value: unknown) => value === null || typeof value === 'boolean'

function isCitation(value: unknown): boolean {
  return isObject(value) && nonempty(value.sourceId) && nonempty(value.instrument) &&
    ['label', 'jurisdiction', 'provision', 'publisherUrl', 'fullCitation', 'quote', 'caveat', 'highlight', 'pointInTimeUrl', 'sourceCurrentToISO', 'reviewedOnISO']
      .every((field) => optionalText(value[field])) &&
    (value.quoteKind === undefined || value.quoteKind === 'summary' || value.quoteKind === 'quotation') &&
    (value.sourceStatus === undefined || typeof value.sourceStatus === 'string' && ['in_force', 'registry_guidance', 'proposed'].includes(value.sourceStatus))
}

function isEvidence(value: unknown, missing: boolean): boolean {
  return isObject(value) && nonempty(value.factId) && optionalText(value.label) && optionalText(value.reference) &&
    (missing ? value.value === null : ruleValue(value.value))
}

function isTraceCheck(value: unknown): boolean {
  return isObject(value) && nonempty(value.factId) && nonempty(value.operator) && ruleValue(value.expected) &&
    (value.actual === null || ruleValue(value.actual)) && truth(value.result)
}

function isTraceStage(value: unknown): boolean {
  return isObject(value) && typeof value.phase === 'string' && phases.includes(value.phase) && truth(value.result) &&
    Array.isArray(value.groups) && value.groups.every((group) => Array.isArray(group) && group.every(isTraceCheck))
}

function isFinding(value: unknown): boolean {
  if (!isObject(value) || !isObject(value.evidence)) return false
  return [value.ruleId, value.packId, value.packVersion, value.title].every(nonempty) &&
    typeof value.status === 'string' && statuses.includes(value.status) &&
    [value.jurisdiction, value.assessmentDate, value.summary].every(optionalText) &&
    Array.isArray(value.citations) && value.citations.every(isCitation) &&
    Array.isArray(value.evidence.supplied) && value.evidence.supplied.every((item) => isEvidence(item, false)) &&
    Array.isArray(value.evidence.missing) && value.evidence.missing.every((item) => isEvidence(item, true)) &&
    Array.isArray(value.trace) && value.trace.every(isTraceStage)
}

function isEntry(value: unknown): value is FindingsReportEntry {
  return isObject(value) && nonempty(value.id) && optionalText(value.subject) && isFinding(value.finding) &&
    (value.details === undefined || Array.isArray(value.details) &&
      value.details.every((detail) => isObject(detail) && nonempty(detail.label) && typeof detail.value === 'string'))
}

function validateReport(value: unknown): asserts value is FindingsReport {
  if (!isObject(value) || value.format !== FINDINGS_REPORT_FORMAT)
    throw new Error('Choose a LegalKit findings report (version 1).')
  if (typeof value.producer !== 'string' || !producers.includes(value.producer) || !nonempty(value.title) ||
      !Array.isArray(value.entries) || !value.entries.every(isEntry) ||
      new Set(value.entries.map(({ id }) => id)).size !== value.entries.length ||
      value.issues !== undefined && (!Array.isArray(value.issues) ||
        !value.issues.every((issue) => isObject(issue) && nonempty(issue.subject) && nonempty(issue.message)))) {
    throw new Error('The findings report contains invalid results or context.')
  }
}

function checkSize(text: string) {
  if (new TextEncoder().encode(text).length > MAX_FINDINGS_REPORT_BYTES)
    throw new Error('The findings report exceeds the 16 MiB exchange limit.')
}

/** An exchange snapshot, independent of the host files required to edit or rerun an assessment. */
export function encodeFindingsReport(report: FindingsReport): string {
  validateReport(report)
  const text = JSON.stringify(report, null, 2)
  checkSize(text)
  return text
}

export function decodeFindingsReport(text: string): FindingsReport {
  checkSize(text)
  const value: unknown = JSON.parse(text)
  validateReport(value)
  return value
}
