import { safePublisherUrl } from '../citations.js'
import { createRuleFinding } from '../rules.js'
import { DEFAULT_CONTRACT_DICTIONARY } from './review.js'

export interface ClauseRule {
  categoryId: string
  version: number
  title: string
  instruction: string
  evidenceQuestion: string
  sourceTitle: string
  sourceUrl: string
}

export interface ClauseAnswer {
  rule: ClauseRule
  value: boolean
}

export const STARTER_CLAUSE_RULES: ClauseRule[] = [{
  categoryId: 'termination',
  version: 1,
  title: 'Document the termination notice',
  instruction: 'Record the notice period and how notice must be delivered.',
  evidenceQuestion: 'Have you verified the notice period and delivery method?',
  sourceTitle: 'Internal review checklist',
  sourceUrl: '',
}]

export function objectFields(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Expected a review record.')
  }
  return value as Record<string, unknown>
}

export function readClauseRule(raw: unknown): ClauseRule {
  const { categoryId, version, title, instruction, evidenceQuestion, sourceTitle, sourceUrl } = objectFields(raw)
  if (typeof categoryId !== 'string' || !DEFAULT_CONTRACT_DICTIONARY.categories.some(({ id }) => id === categoryId) ||
      typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1 || version > 999999) {
    throw new Error('Choose a valid clause category and rule version.')
  }
  function field(value: unknown, name: string, max: number, optional = false): string {
    if (typeof value !== 'string' || !optional && !value.trim() || value.length > max)
      throw new Error(`Enter ${name} of up to ${max} characters.`)
    return value.trim()
  }
  const url = field(sourceUrl, 'a source URL', 2048, true)
  if (url && !safePublisherUrl(url)) throw new Error('Use an HTTP or HTTPS source URL.')
  return {
    categoryId,
    version,
    title: field(title, 'a rule title', 120),
    instruction: field(instruction, 'a review instruction', 1000),
    evidenceQuestion: field(evidenceQuestion, 'an evidence question', 240),
    sourceTitle: field(sourceTitle, 'a source title', 160),
    sourceUrl: url,
  }
}

export function sameClauseRule(left: ClauseRule, right: ClauseRule): boolean {
  return left.categoryId === right.categoryId && left.version === right.version &&
    left.title === right.title && left.instruction === right.instruction &&
    left.evidenceQuestion === right.evidenceQuestion && left.sourceTitle === right.sourceTitle && left.sourceUrl === right.sourceUrl
}

/** A reviewer supplies the evidence. A keyword hit alone never answers the playbook question. */
export function clauseFinding(rule: ClauseRule, answer?: ClauseAnswer) {
  const value = answer && sameClauseRule(answer.rule, rule) ? answer.value : null
  return createRuleFinding({
    ruleId: rule.categoryId,
    packId: 'contract-clause-playbook',
    packVersion: String(rule.version),
    title: rule.title,
    summary: rule.instruction,
    status: value === null ? 'missing_evidence' : value ? 'condition_not_triggered' : 'review_required',
    citations: [{
      sourceId: `playbook.${rule.categoryId}`,
      instrument: rule.sourceTitle,
      publisherUrl: rule.sourceUrl || undefined,
    }],
    evidence: [{ factId: 'reviewer-evidence', label: rule.evidenceQuestion, value }],
    trace: [{ phase: 'condition', result: value === null ? null : !value, groups: [[{
      factId: 'reviewer-evidence', operator: 'eq', expected: false, actual: value, result: value === null ? null : !value,
    }]] }],
  })
}
