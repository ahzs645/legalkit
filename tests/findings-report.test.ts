import { describe, expect, it } from 'vitest'
import { createRuleFinding, decodeFindingsReport, encodeFindingsReport, FINDINGS_REPORT_FORMAT, type FindingsReport } from '../src/rules.js'

const finding = createRuleFinding({
  ruleId: 'notice', packId: 'playbook', packVersion: '2', title: 'Review notice', status: 'review_required',
  assessmentDate: '2026-12-05', jurisdiction: 'CA-BC',
  citations: [{ sourceId: 'a', instrument: 'Sample Act', provision: 's. 2', publisherUrl: 'https://example.org/#section2', pointInTimeUrl: 'https://example.org/archive' }],
  evidence: [{ factId: 'notice', value: false, reference: 'Document review' }, { factId: 'date', value: null }],
  trace: [{ phase: 'condition', result: true, groups: [[{ factId: 'notice', operator: 'eq', expected: false, actual: false, result: true }]] }],
})

describe('LegalKit findings exchange', () => {
  const report: FindingsReport = {
    format: FINDINGS_REPORT_FORMAT, producer: 'contract-review', title: 'A shared report',
    entries: [{ id: 'case-1', subject: 'Contract A', details: [{ label: 'Nominal date', value: '2026-12-05' }], finding }],
    issues: [{ subject: 'Unavailable case', message: 'No releases were selected.' }],
  }

  it('round-trips sources, false and missing evidence, trace, and context', () => {
    const decoded = decodeFindingsReport(encodeFindingsReport(report))
    expect(decoded).toEqual(JSON.parse(JSON.stringify(report)))
    expect(decoded.entries[0]?.finding).toMatchObject({
      jurisdiction: 'CA-BC', packVersion: '2', evidence: { supplied: [{ value: false }], missing: [{ value: null }] },
    })
  })

  it('refuses native review files, duplicate identities, and malformed findings', () => {
    expect(() => decodeFindingsReport(JSON.stringify({ format: 'pgmaps-legal-review/v1', cases: [] }))).toThrow('findings report')
    expect(() => encodeFindingsReport({ ...report, entries: [...report.entries, ...report.entries] })).toThrow('invalid')
    const data = JSON.parse(encodeFindingsReport(report))
    data.entries[0].finding.evidence.missing[0].value = true
    expect(() => decodeFindingsReport(JSON.stringify(data))).toThrow('invalid')
  })
})
