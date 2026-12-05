import type { CitationReference } from './citations.js'
export { decodeFindingsReport, encodeFindingsReport, FINDINGS_REPORT_FORMAT, MAX_FINDINGS_REPORT_BYTES } from './findings-report.js'
export type { FindingsReport, FindingsReportEntry } from './findings-report.js'

export type RuleFindingStatus =
  | 'reference'
  | 'condition_triggered'
  | 'condition_not_triggered'
  | 'review_required'
  | 'missing_evidence'
  | 'outside_scope'
  | 'outside_source_window'

type Scalar = string | number | boolean
export type RuleValue = Scalar | readonly Scalar[]

interface RuleEvidenceReference {
  factId: string
  label?: string
  reference?: string
}

export type RuleSuppliedEvidence = RuleEvidenceReference & { value: RuleValue }
export type RuleMissingEvidence = RuleEvidenceReference & { value: null }
export type RuleEvidence = RuleSuppliedEvidence | RuleMissingEvidence

export interface RuleTraceCheck {
  factId: string
  operator: string
  expected: RuleValue
  actual: RuleValue | null
  result: boolean | null
}

export interface RuleTraceStage {
  phase: 'scope' | 'condition' | 'exception'
  result: boolean | null
  /** Each group is a conjunction. The stage holds if any group holds. */
  groups: readonly (readonly RuleTraceCheck[])[]
}

interface RuleFindingIdentity {
  ruleId: string
  packId: string
  packVersion: string
  jurisdiction?: string
  /** ISO calendar date used to choose the applicable rule release. */
  assessmentDate?: string
  title: string
  summary?: string
  status: RuleFindingStatus
}

export interface RuleFindingInput extends RuleFindingIdentity {
  citations?: readonly CitationReference[]
  evidence?: readonly RuleEvidence[]
  trace?: readonly RuleTraceStage[]
}

export interface RuleFinding extends RuleFindingIdentity {
  citations: readonly CitationReference[]
  evidence: {
    supplied: readonly RuleSuppliedEvidence[]
    missing: readonly RuleMissingEvidence[]
  }
  trace: readonly RuleTraceStage[]
}

/** Normalize a host's existing result or rule reference for use in review and export. */
export function createRuleFinding(input: RuleFindingInput): RuleFinding {
  const supplied: RuleSuppliedEvidence[] = []
  const missing: RuleMissingEvidence[] = []
  for (const evidence of input.evidence ?? []) {
    if (evidence.value === null) missing.push(evidence)
    else supplied.push(evidence)
  }

  const { ruleId, packId, packVersion, jurisdiction, assessmentDate, title, summary, status, citations, trace } = input
  return {
    ruleId,
    packId,
    packVersion,
    jurisdiction,
    assessmentDate,
    title,
    summary,
    status,
    citations: citations ?? [],
    evidence: { supplied, missing },
    trace: trace ?? [],
  }
}
