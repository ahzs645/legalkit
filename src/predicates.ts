type Scalar = string | number | boolean
type Operand = Scalar | Scalar[]
type Truth = boolean | null

interface FactPredicate {
  fact: string
  op: 'eq' | 'ne' | 'in' | 'gt' | 'gte' | 'lt' | 'lte'
}

function compare(actual: Scalar, op: FactPredicate['op'], expected: Operand): boolean {
  switch (op) {
    case 'eq':
      return actual === expected
    case 'ne':
      return actual !== expected
    case 'in':
      return Array.isArray(expected) && expected.includes(actual)
    case 'gt':
      return Number(actual) > Number(expected)
    case 'gte':
      return Number(actual) >= Number(expected)
    case 'lt':
      return Number(actual) < Number(expected)
    case 'lte':
      return Number(actual) <= Number(expected)
  }
}

/** Each group is a conjunction, and any matching group satisfies the expression. Missing input is unknown. */
export function evaluatePredicateGroups<Predicate extends FactPredicate>(
  expression: readonly (readonly Predicate[])[],
  factValue: (fact: string) => Scalar | null | undefined,
  operand: (predicate: Predicate) => Operand,
) {
  const trace = expression.map((group) =>
    group.map((predicate) => {
      const actual = factValue(predicate.fact) ?? null
      const expected = operand(predicate)
      return {
        fact: predicate.fact,
        operator: predicate.op,
        expected,
        actual,
        result: actual === null ? null : compare(actual, predicate.op, expected),
      }
    }),
  )
  const groups: Truth[] = trace.map((group) =>
    group.some((check) => check.result === false) ? false : group.some((check) => check.result === null) ? null : true,
  )
  const result = groups.includes(true) ? true : groups.includes(null) ? null : false
  return { result, trace }
}
