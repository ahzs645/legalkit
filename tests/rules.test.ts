import { describe, expect, it } from 'vitest'
import type { CitationReference } from '../src/citations.js'
import { createRuleFinding, type RuleTraceStage } from '../src/rules.js'

const identity = {
  ruleId: 'sample-rule',
  packId: 'sample-pack',
  packVersion: '1.2.3',
  title: 'Sample rule',
}

describe('createRuleFinding', () => {
  it('preserves a dated result, citation, and the structure of evaluated conditions', () => {
    const citation: CitationReference = {
      sourceId: 'sample-source',
      instrument: 'Sample instrument',
      provision: 's. 4(2)',
      pointInTimeUrl: 'https://example.test/archive/2026-01-01#s4',
    }
    const trace: RuleTraceStage = {
      phase: 'condition',
      result: null,
      groups: [
        [
          { factId: 'approved', operator: 'eq', expected: true, actual: false, result: false },
          { factId: 'count', operator: 'gte', expected: 0, actual: 0, result: true },
        ],
        [{ factId: 'permit', operator: 'eq', expected: true, actual: null, result: null }],
      ],
    }
    const finding = createRuleFinding({
      ...identity,
      jurisdiction: 'CA-BC',
      assessmentDate: '2026-02-01',
      status: 'missing_evidence',
      citations: [citation],
      evidence: [
        { factId: 'approved', value: false, reference: 'Application' },
        { factId: 'permit', label: 'Permit on file', value: null },
        { factId: 'count', value: 0 },
      ],
      trace: [trace],
    })

    expect(JSON.parse(JSON.stringify(finding))).toEqual({
      ...identity,
      jurisdiction: 'CA-BC',
      assessmentDate: '2026-02-01',
      status: 'missing_evidence',
      citations: [citation],
      evidence: {
        supplied: [
          { factId: 'approved', value: false, reference: 'Application' },
          { factId: 'count', value: 0 },
        ],
        missing: [{ factId: 'permit', label: 'Permit on file', value: null }],
      },
      trace: [trace],
    })
  })

  it('supports descriptive rules without inventing an assessment or outcome', () => {
    const finding = createRuleFinding({ ...identity, status: 'reference' })

    expect(JSON.parse(JSON.stringify(finding))).toEqual({
      ...identity,
      status: 'reference',
      citations: [],
      evidence: { supplied: [], missing: [] },
      trace: [],
    })
  })
})
