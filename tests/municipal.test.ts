import { describe, expect, it } from 'vitest'
import { municipalFindingsReport, type MunicipalScreen } from '../src/municipal.js'
import { decodeFindingsReport, encodeFindingsReport } from '../src/rules.js'

const sha256 = 'a'.repeat(64)
const observed = '2026-12-11'
function example(): MunicipalScreen {
  return {
    observation: { observed, catalogue: 'b'.repeat(64), documents: { '7850': sha256 } },
    project: { date: observed },
    sources: { '7850': { url: 'https://example.org/law.pdf#page=1', sha256 } },
    findings: (['within', 'outside', 'conflict', 'missing', 'review', 'inactive', 'info'] as const).map(status => ({
      id: status, status, title: 'Height', detail: 'Check the printed baseline.', bylaw: '7850', clause: '10.2.5', page: 130,
    })),
  }
}
const report = (input: MunicipalScreen) => municipalFindingsReport(input, 'Prince George, BC')

describe('municipal findings exchange', () => {
  it('preserves source identity and avoids suggesting a municipal approval', () => {
    const input = { ...example(), address: 'sensitive', pid: 'sensitive', project: { date: observed, evidence: 'sensitive' } }
    const text = encodeFindingsReport(report(input))
    expect(text).not.toContain('sensitive')
    const { entries } = decodeFindingsReport(text)
    expect(entries.map(e => e.finding.status)).toEqual(['reference', 'review_required', 'review_required', 'missing_evidence', 'review_required', 'condition_not_triggered', 'reference'])
    expect(entries[0]?.finding.citations[0]).toMatchObject({ sourceId: sha256, publisherUrl: 'https://example.org/law.pdf#page=130' })
    expect(entries[0]?.finding.citations[0]?.sourceCurrentToISO).toBeUndefined()
  })
  it('retains the date hold and does not relabel a stale live screen', () => {
    const old = { ...example(), project: { date: '2025-05-01' } }
    expect(() => report(old)).toThrow()
    const entries = report({ ...old, findings: [{ ...old.findings[0]!, id: 'edition', status: 'unavailable' }] }).entries
    expect(entries[0]?.finding.status).toBe('outside_source_window')
  })
  it('separates engine, catalogue and map dates and rejects unscoped comparisons', () => {
    const input = { ...example(), format: 'pgmaps-municipal-2', engineRevision: 'c'.repeat(64), current: true, evidence: { capturedAt: '2026-12-12T03:00:00.000Z' } }
    const entry = decodeFindingsReport(encodeFindingsReport(report(input))).entries[0]!
    expect(entry.finding.packVersion).toBe(input.engineRevision)
    expect(entry.details).toContainEqual({ label: 'Catalogue SHA-256', value: input.observation.catalogue })
    expect(entry.details).toContainEqual({ label: 'Map capture (UTC)', value: input.evidence.capturedAt })
    expect(() => report({ ...input, current: false })).toThrow()
    expect(() => report({ ...input, engineRevision: 'wrong' })).toThrow()
    expect(() => report({ ...input, evidence: { capturedAt: 'not a date' } })).toThrow()
  })
  it('keeps zone alternatives conditional and refuses a fabricated verification', () => {
    const input = example()
    const item = { ...input.findings[0]!, status: 'review' as const, evidenceLevel: 'unresolved' as const, conditionalStatus: 'within' as const }
    const entry = decodeFindingsReport(encodeFindingsReport(report({ ...input, findings: [item] }))).entries[0]!
    expect(entry.finding.status).toBe('review_required')
    expect(entry.details).toContainEqual({ label: 'Only if the zone applies', value: 'within' })
    expect(entry.details).toContainEqual({ label: 'Evidence level', value: 'unresolved' })
    expect(() => report({ ...input, findings: [{ ...item, status: 'within' }] })).toThrow()
    expect(() => report({ ...input, findings: [{ ...item, evidenceLevel: 'verified' as never }] })).toThrow()
    expect(() => report({ ...input, findings: [{ ...item, conditionalStatus: undefined, evidenceLevel: 'provisional' }] })).toThrow()
  })
  it('rejects a swapped source, unsafe citation or duplicate finding', () => {
    const input = example()
    for (const source of [{ url: 'https://example.org/file', sha256: 'c'.repeat(64) }, { url: 'javascript:void(0)', sha256 }])
      expect(() => report({ ...input, sources: { '7850': source } })).toThrow()
    expect(() => report({ ...input, findings: [...input.findings, ...input.findings] })).toThrow()
  })
})
