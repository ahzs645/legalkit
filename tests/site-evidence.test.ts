import { describe, expect, it } from 'vitest'
import {
  decodeSiteEvidence,
  encodeSiteEvidence,
  evaluateSiteReview,
  MAX_SITE_EVIDENCE_BYTES,
  SITE_EVIDENCE_FORMAT,
  siteEvidenceSourceUrl,
  type BoardSiteEvidence,
  type GisSiteEvidence,
} from '../src/site-evidence.js'

const site = { siteId: 'pilot-site', boundaryVersion: 'boundary-2' }
const layer = { id: 'mapped-areas', version: '2026-05', asOf: '2026-05-01' }
const gis: GisSiteEvidence = {
  format: SITE_EVIDENCE_FORMAT,
  kind: 'gis',
  site,
  source: { recordId: 'map-measurement-7', recordVersion: 'v2', recordedAt: '2026-06-03T18:00:00Z', access: 'public' },
  status: 'measured',
  layer: { ...layer, publisherUrl: 'https://maps.example.test/dataset', attribution: 'Mapped area data attribution.' },
  area: { id: 'area-12', name: 'Sample mapped area' },
  method: 'Polygon intersection in BC Albers (EPSG:3005)',
  intersects: true,
  intersectionHectares: 2.5,
  unit: 'ha',
}
const board: BoardSiteEvidence = {
  format: SITE_EVIDENCE_FORMAT,
  kind: 'board',
  site,
  source: { recordId: 'decision-17', recordVersion: 'v3', recordedAt: '2026-06-04', access: 'restricted',
    url: 'https://society.example.test/app/decisions/17' },
  status: 'approved',
  decidedAt: '2026-06-03',
  linkBasis: 'reviewer_attested',
}
const review = { site, assessmentDate: '2026-06-05', currentLayer: layer, gis, board }

describe('portable site evidence', () => {
  it('preserves GIS method, units, layer attribution and dates while dropping unrelated payloads', () => {
    const decoded = decodeSiteEvidence(JSON.stringify({ ...gis, privateNotes: 'do not exchange' }))

    expect(decoded).toEqual(gis)
    expect(decodeSiteEvidence(encodeSiteEvidence(gis))).toEqual(gis)
  })

  it('keeps restricted source URLs out of ordinary exchange and requires trusted access to open', () => {
    const standard = decodeSiteEvidence(encodeSiteEvidence(board))
    const explicit = decodeSiteEvidence(encodeSiteEvidence(board, { includeRestrictedSourceUrl: true }))

    expect(standard.source).not.toHaveProperty('url')
    expect(explicit.source.url).toBe(board.source.url)
    expect(siteEvidenceSourceUrl(explicit)).toBeUndefined()
    expect(siteEvidenceSourceUrl(explicit, { allowRestricted: true })).toBeUndefined()
    expect(siteEvidenceSourceUrl(explicit, { allowRestricted: true, trustedRestrictedOrigin: 'https://other.example.test' })).toBeUndefined()
    expect(siteEvidenceSourceUrl(explicit, { allowRestricted: true, trustedRestrictedOrigin: 'https://society.example.test' })).toBe(board.source.url)
    const token = { ...board, source: { ...board.source, url: `${board.source.url}?access=private#credential` } }
    expect(encodeSiteEvidence(token, { includeRestrictedSourceUrl: true })).not.toContain('credential')
    const selfDeclaredPublic = { ...board, source: { ...board.source, access: 'public' as const } }
    expect(siteEvidenceSourceUrl(selfDeclaredPublic)).toBeUndefined()
    expect(decodeSiteEvidence(encodeSiteEvidence(selfDeclaredPublic)).source).toMatchObject({ access: 'restricted' })
    expect(encodeSiteEvidence(selfDeclaredPublic)).not.toContain('/app/decisions/17')
  })

  it('rejects inconsistent or oversized evidence and removes unsafe links', () => {
    expect(() => decodeSiteEvidence({ ...gis, intersects: false })).toThrow(/consistent/)
    expect(() => decodeSiteEvidence({ ...gis, intersectionHectares: Number.NaN })).toThrow(/consistent/)
    expect(() => decodeSiteEvidence({ ...gis, unit: 'acres' })).toThrow(/hectares/)
    expect(() => decodeSiteEvidence({ ...board, decidedAt: '2026-02-30' })).toThrow(/ISO/)
    expect(() => decodeSiteEvidence(' '.repeat(MAX_SITE_EVIDENCE_BYTES + 1))).toThrow(/64 KiB/)
    expect(decodeSiteEvidence({ ...gis, source: { ...gis.source, url: 'javascript:alert(1)' } }).source).not.toHaveProperty('url')
  })
})

describe('site review from supplied evidence', () => {
  it('reports a measured overlap and a reviewer-linked board approval with versioned provenance', () => {
    const { findings } = evaluateSiteReview(review)

    expect(findings.mappedArea).toMatchObject({ status: 'condition_triggered', summary: expect.stringContaining('2.5 ha') })
    expect(findings.mappedArea.citations[1]).toMatchObject({ publisherUrl: gis.layer.publisherUrl, caveat: gis.layer.attribution })
    expect(findings.boardApproval).toMatchObject({ status: 'condition_triggered', summary: expect.stringContaining('reviewer attested') })
    expect(findings.boardApproval.citations[0]?.publisherUrl).toBeUndefined()
    expect(findings.boardApproval.evidence.supplied).toContainEqual({ factId: 'sourceRecordVersion', label: 'Source record version', value: board.source.recordVersion })
    expect(findings.mappedArea.trace[0]?.groups[0]?.[0]).toMatchObject({ factId: 'intersects', result: true })
    expect(findings.boardApproval.trace[0]?.groups[0]?.[0]).toMatchObject({ factId: 'boardStatus', actual: 'approved', result: true })
  })

  it('keeps zero overlap and boundary-only contact distinct', () => {
    const none = evaluateSiteReview({ ...review, gis: { ...gis, intersects: false, intersectionHectares: 0 } }).findings.mappedArea
    const contact = evaluateSiteReview({ ...review, gis: { ...gis, intersectionHectares: 0 } }).findings.mappedArea

    expect(none).toMatchObject({ status: 'condition_not_triggered', summary: expect.stringContaining('no intersection') })
    expect(contact).toMatchObject({ status: 'condition_triggered', summary: expect.stringContaining('boundary contact') })
  })

  it('separates missing, unverified and superseded GIS evidence from recorded board approval', () => {
    const absent = evaluateSiteReview({ ...review, gis: undefined }).findings
    const unverified = evaluateSiteReview({ ...review, currentLayer: undefined }).findings
    const differentLayer = evaluateSiteReview({ ...review, currentLayer: { ...layer, id: 'another-layer' } }).findings
    const superseded = evaluateSiteReview({ ...review, currentLayer: { ...layer, version: '2026-06' } }).findings

    expect(absent.mappedArea.status).toBe('missing_evidence')
    expect(unverified.mappedArea).toMatchObject({ status: 'missing_evidence', summary: expect.stringContaining('Confirm the current') })
    expect(differentLayer.mappedArea).toMatchObject({ status: 'review_required', summary: expect.stringContaining('different GIS layer') })
    expect(superseded.mappedArea).toMatchObject({ status: 'outside_source_window', summary: expect.stringContaining('Recalculate') })
    expect([absent, unverified, differentLayer, superseded].map(({ boardApproval }) => boardApproval.status))
      .toEqual(Array(4).fill('condition_triggered'))
  })

  it('checks the expected site and precise boundary against both records', () => {
    const { findings } = evaluateSiteReview({ ...review, site: { ...site, boundaryVersion: 'boundary-3' },
      board: { ...board, site: { ...site, siteId: 'another-site' } } })

    expect(findings.mappedArea).toMatchObject({ status: 'review_required', summary: expect.stringContaining('boundary has changed') })
    expect(findings.boardApproval).toMatchObject({ status: 'review_required', summary: expect.stringContaining('different site') })
  })

  it('checks the intended mapped feature independently of its layer edition', () => {
    const { findings } = evaluateSiteReview({ ...review, currentAreaId: 'different-area' })

    expect(findings.mappedArea).toMatchObject({ status: 'review_required', summary: expect.stringContaining('different mapped area') })
    expect(findings.mappedArea.trace[0]?.groups[0]?.[0]).toMatchObject({ factId: 'areaId', actual: gis.area.id, result: false })
    expect(findings.boardApproval.status).toBe('condition_triggered')
  })

  it('enforces explicit calendar-day freshness without inventing an expiration date', () => {
    expect(evaluateSiteReview({ ...review, assessmentDate: '2030-06-05' }).findings.mappedArea.status).toBe('condition_triggered')
    expect(evaluateSiteReview({ ...review, maxLayerAgeDays: 35 }).findings.mappedArea.status).toBe('condition_triggered')
    expect(evaluateSiteReview({ ...review, maxLayerAgeDays: 34 }).findings.mappedArea.status).toBe('outside_source_window')
    expect(() => evaluateSiteReview({ ...review, maxLayerAgeDays: -1 })).toThrow(/nonnegative whole number/)
  })

  it('rejects future evidence at exact instants and contradictory source chronology', () => {
    const early = evaluateSiteReview({ ...review, assessmentDate: '2026-06-03T17:59:59Z' }).findings
    expect(early.mappedArea.status).toBe('outside_source_window')
    expect(early.boardApproval.status).toBe('outside_source_window')
    const futureLayer = { ...layer, asOf: '2026-06-07' }
    expect(evaluateSiteReview({ ...review, currentLayer: futureLayer }).findings.mappedArea.status).toBe('outside_source_window')
    const futureRelativeToMeasurement = { ...layer, asOf: '2026-06-04' }
    const contradictory = evaluateSiteReview({ ...review, currentLayer: futureRelativeToMeasurement,
      gis: { ...gis, layer: futureRelativeToMeasurement }, board: { ...board, decidedAt: '2026-06-05' } }).findings
    expect(contradictory.mappedArea).toMatchObject({ status: 'review_required', summary: expect.stringContaining('predates') })
    expect(contradictory.boardApproval).toMatchObject({ status: 'review_required', summary: expect.stringContaining('predates') })
  })

  it('applies a calendar assessment date through the end of the selected UTC day', () => {
    const afterLocalEvening = { ...gis, source: { ...gis.source, recordedAt: '2026-06-06T01:00:00Z' } }
    expect(evaluateSiteReview({ ...review, gis: afterLocalEvening, assessmentDate: '2026-06-05' }).findings.mappedArea.status)
      .toBe('outside_source_window')
    expect(evaluateSiteReview({ ...review, gis: afterLocalEvening, assessmentDate: '2026-06-06' }).findings.mappedArea.status)
      .toBe('condition_triggered')
  })

  it('distinguishes missing, draft, withdrawn, superseded and declined decisions', () => {
    expect(evaluateSiteReview({ ...review, board: undefined }).findings.boardApproval.status).toBe('missing_evidence')
    expect(evaluateSiteReview({ ...review, board: { ...board, decidedAt: undefined } }).findings.boardApproval.status).toBe('missing_evidence')
    for (const status of ['draft', 'withdrawn', 'superseded'] as const) {
      expect(evaluateSiteReview({ ...review, board: { ...board, status } }).findings.boardApproval)
        .toMatchObject({ status: 'review_required', summary: expect.stringContaining(status) })
    }
    expect(evaluateSiteReview({ ...review, board: { ...board, status: 'declined' } }).findings.boardApproval.status)
      .toBe('condition_not_triggered')
    expect(evaluateSiteReview({ ...review, gis: { ...gis, status: 'draft' } }).findings.mappedArea.status).toBe('review_required')
  })
})
