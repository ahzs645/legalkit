import { describe, expect, it } from 'vitest'
import { evaluatePredicateGroups } from '../src/predicates.js'

type TestPredicate = { fact: string; op: 'eq' | 'gte' | 'in'; expected: boolean | number | string[] }
const expression: TestPredicate[][] = [
  [{ fact: 'verified', op: 'eq', expected: true }, { fact: 'area', op: 'gte', expected: 60 }],
  [{ fact: 'authorized', op: 'in', expected: ['yes'] }],
]

describe('evaluatePredicateGroups', () => {
  it('retains actual, expected and unknown values behind a pending conclusion', () => {
    const result = evaluatePredicateGroups(
      expression,
      (fact) => (fact === 'verified' ? false : undefined),
      (term) => term.expected,
    )

    expect(result.result).toBeNull()
    expect(result.trace[0]?.[0]).toEqual({
      fact: 'verified', operator: 'eq', expected: true, actual: false, result: false,
    })
    expect(result.trace[0]?.[1]?.result).toBeNull()
  })

  it('satisfies an alternative with complete evidence', () => {
    const result = evaluatePredicateGroups(
      [[{ fact: 'area', op: 'gt', expected: 60 }], [{ fact: 'state', op: 'eq', expected: 'verified' }]],
      (fact) => (fact === 'state' ? 'verified' : null),
      (term) => term.expected,
    )

    expect(result.result).toBe(true)
  })
})
