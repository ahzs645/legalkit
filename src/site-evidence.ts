import { safePublisherUrl } from './citations.js'
import {
  createRuleFinding,
  type RuleEvidence,
  type RuleFinding,
  type RuleFindingStatus,
  type RuleTraceCheck,
  type RuleTraceStage,
  type RuleValue,
} from './rules.js'

export const SITE_EVIDENCE_FORMAT = 'legalkit-site-evidence/v1'
export const MAX_SITE_EVIDENCE_BYTES = 64 * 1024

export interface SiteIdentity {
  siteId: string
  boundaryVersion: string
}

export interface SiteLayer {
  id: string
  version: string
  asOf: string
  publisherUrl?: string
  attribution?: string
}

export interface SiteEvidenceSource {
  recordId: string
  recordVersion: string
  recordedAt: string
  access: 'public' | 'restricted'
  url?: string
}

interface BaseSiteEvidence {
  format: typeof SITE_EVIDENCE_FORMAT
  site: SiteIdentity
  source: SiteEvidenceSource
}

export interface GisSiteEvidence extends BaseSiteEvidence {
  kind: 'gis'
  status: 'measured' | 'draft'
  layer: SiteLayer
  area: { id: string; name: string }
  method: string
  intersects: boolean
  intersectionHectares: number
  unit: 'ha'
}

const BOARD_STATUSES = ['approved', 'declined', 'draft', 'withdrawn', 'superseded'] as const

export interface BoardSiteEvidence extends BaseSiteEvidence {
  kind: 'board'
  status: (typeof BOARD_STATUSES)[number]
  decidedAt?: string
  linkBasis: 'record' | 'reviewer_attested'
}

export type SiteEvidence = GisSiteEvidence | BoardSiteEvidence

const DAY_MS = 86_400_000
const DATE = /^\d{4}-\d{2}-\d{2}(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?Z)?$/

function object(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} is required.`)
  return value as Record<string, unknown>
}

function text(value: unknown, label: string, limit = 512): string {
  if (typeof value !== 'string' || !value.trim() || value.length > limit || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new Error(`${label} must be a short, nonempty string.`)
  }
  return value.trim()
}

function date(value: unknown, label: string): string {
  const result = text(value, label, 32)
  const time = Date.parse(result)
  if (!DATE.test(result) || !Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== result.slice(0, 10)) {
    throw new Error(`${label} must be an ISO calendar date or UTC timestamp.`)
  }
  return result
}

function readSite(value: unknown): SiteIdentity {
  const site = object(value, 'Site identity')
  return { siteId: text(site.siteId, 'Site ID'), boundaryVersion: text(site.boundaryVersion, 'Boundary version') }
}

function readLayer(value: unknown): SiteLayer {
  const layer = object(value, 'GIS layer')
  const publisherUrl = readUrl(layer.publisherUrl)
  return {
    id: text(layer.id, 'GIS layer ID'),
    version: text(layer.version, 'GIS layer version'),
    asOf: date(layer.asOf, 'GIS layer date'),
    ...(publisherUrl ? { publisherUrl } : {}),
    ...(layer.attribution === undefined ? {} : { attribution: text(layer.attribution, 'GIS layer attribution', 4096) }),
  }
}

function enumValue<T extends string>(value: unknown, allowed: readonly T[], label: string): T {
  const match = allowed.find((option) => option === value)
  if (match === undefined) throw new Error(`${label} is invalid.`)
  return match
}

function restrictedUrl(value: string | undefined): string | undefined {
  if (!value) return undefined
  // Also reject empty delimiters. URL.search and URL.hash both normalize those to empty strings.
  return /[?#]/.test(value) ? undefined : value
}

function readUrl(value: unknown): string | undefined {
  return typeof value === 'string' && value.length <= 2048 ? safePublisherUrl(value) : undefined
}

function readSource(value: unknown, kind: SiteEvidence['kind']): SiteEvidenceSource {
  const source = object(value, 'Evidence source')
  const declaredAccess = enumValue(source.access, ['public', 'restricted'], 'Source access')
  // Pilot board decisions come from Societyer's authenticated workspace records.
  const access = kind === 'board' ? 'restricted' : declaredAccess
  const safeUrl = readUrl(source.url)
  const url = access === 'restricted' ? restrictedUrl(safeUrl) : safeUrl
  return {
    recordId: text(source.recordId, 'Source record ID'),
    recordVersion: text(source.recordVersion, 'Source record version'),
    recordedAt: date(source.recordedAt, 'Source record date'),
    access,
    ...(url ? { url } : {}),
  }
}

function readEvidence(value: unknown): SiteEvidence {
  const evidence = object(value, 'LegalKit site evidence')
  if (evidence.format !== SITE_EVIDENCE_FORMAT) throw new Error('Choose a LegalKit site evidence file (version 1).')
  const kind = enumValue(evidence.kind, ['gis', 'board'], 'Evidence kind')
  const common = { format: SITE_EVIDENCE_FORMAT, site: readSite(evidence.site), source: readSource(evidence.source, kind) } as const

  if (kind === 'board') {
    return {
      ...common,
      kind,
      status: enumValue(evidence.status, BOARD_STATUSES, 'Board decision status'),
      linkBasis: enumValue(evidence.linkBasis, ['record', 'reviewer_attested'], 'Board site link basis'),
      ...(evidence.decidedAt === undefined ? {} : { decidedAt: date(evidence.decidedAt, 'Board decision date') }),
    }
  }

  const { intersectionHectares, intersects } = evidence
  if (evidence.unit !== 'ha' || typeof intersects !== 'boolean' || typeof intersectionHectares !== 'number' ||
      !Number.isFinite(intersectionHectares) || intersectionHectares < 0 || !intersects && intersectionHectares !== 0) {
    throw new Error('GIS intersection evidence requires a contact result and a consistent, nonnegative area in hectares.')
  }
  const area = object(evidence.area, 'Mapped area')
  return {
    ...common,
    kind,
    status: enumValue(evidence.status, ['measured', 'draft'], 'GIS measurement status'),
    layer: readLayer(evidence.layer),
    area: { id: text(area.id, 'Mapped area ID'), name: text(area.name, 'Mapped area name') },
    method: text(evidence.method, 'GIS measurement method', 4096),
    intersects,
    intersectionHectares,
    unit: 'ha',
  }
}

function checkSize(value: string) {
  if (value.length > MAX_SITE_EVIDENCE_BYTES || new TextEncoder().encode(value).length > MAX_SITE_EVIDENCE_BYTES) {
    throw new Error('Site evidence exceeds the 64 KiB exchange limit.')
  }
}

/** Import only fields in the portable evidence format. A valid file is still a supplied claim. */
export function decodeSiteEvidence(input: unknown): SiteEvidence {
  if (typeof input !== 'string') return readEvidence(input)
  checkSize(input)
  let value: unknown
  try {
    value = JSON.parse(input)
  } catch {
    throw new Error('Site evidence must be a valid JSON file.')
  }
  return readEvidence(value)
}

/** Restricted links are omitted unless the source host explicitly shares the canonical URL. */
export function encodeSiteEvidence(input: SiteEvidence, { includeRestrictedSourceUrl = false } = {}): string {
  const evidence = readEvidence(input)
  if (evidence.source.access === 'restricted' && !includeRestrictedSourceUrl) delete evidence.source.url
  const result = JSON.stringify(evidence, null, 2)
  checkSize(result)
  return result
}

export function siteEvidenceSourceUrl(
  evidence: SiteEvidence,
  { allowRestricted = false, trustedRestrictedOrigin }: { allowRestricted?: boolean; trustedRestrictedOrigin?: string } = {},
): string | undefined {
  const url = safePublisherUrl(evidence.source.url)
  if (evidence.kind === 'gis' && evidence.source.access === 'public') return url
  const candidate = restrictedUrl(url)
  const trusted = safePublisherUrl(trustedRestrictedOrigin)
  return allowRestricted && candidate && trusted && new URL(candidate).origin === new URL(trusted).origin
    ? candidate
    : undefined
}

export interface SiteReviewInput {
  site: SiteIdentity
  /** A calendar date covers the whole UTC day. A timestamp is evaluated at its exact instant. */
  assessmentDate: string
  gis?: GisSiteEvidence
  board?: BoardSiteEvidence
  /** The layer edition confirmed by the reviewer. It is independent of the measurement file's metadata. */
  currentLayer?: SiteLayer
  /** The intended feature on the confirmed layer, if the reviewer has specified one. */
  currentAreaId?: string
  /** Optional age limit for the layer, in UTC calendar days. */
  maxLayerAgeDays?: number
}

export interface SiteReview {
  site: SiteIdentity
  assessmentDate: string
  findings: { mappedArea: RuleFinding; boardApproval: RuleFinding }
}

type Outcome = { status: RuleFindingStatus; summary: string; trace: RuleTraceStage[] }
const endOf = (value: string) => Date.parse(value) + (value.length === 10 ? DAY_MS - 1 : 0)

function equals(factId: string, expected: RuleValue, actual: RuleValue | null): RuleTraceCheck {
  return { factId, operator: 'eq', expected, actual, result: actual === null ? null : expected === actual }
}

function onOrBefore(factId: string, expected: string, actual: string): RuleTraceCheck {
  return { factId, operator: 'on or before', expected, actual, result: Date.parse(actual) <= endOf(expected) }
}

function outcome(
  status: RuleFindingStatus,
  summary: string,
  check: RuleTraceCheck,
  phase: RuleTraceStage['phase'] = 'scope',
): Outcome {
  return { status, summary, trace: [{ phase, result: check.result, groups: [[check]] }] }
}

function siteConflict(expected: SiteIdentity, evidence: SiteEvidence): Outcome | undefined {
  const siteId = equals('evidenceSiteId', expected.siteId, evidence.site.siteId)
  if (!siteId.result) return outcome('review_required', 'The evidence identifies a different site.', siteId)
  const boundary = equals('evidenceBoundaryVersion', expected.boundaryVersion, evidence.site.boundaryVersion)
  if (!boundary.result) {
    return outcome('review_required', 'The site boundary has changed. Obtain evidence for the selected boundary version.', boundary)
  }
}

function mappedAreaOutcome(input: SiteReviewInput): Outcome {
  const { gis, site, assessmentDate, currentLayer, currentAreaId, maxLayerAgeDays } = input
  if (!gis) return outcome('missing_evidence', 'Supply a PGMaps intersection measurement for this site boundary.',
    equals('gisEvidence', true, null))
  const mismatch = siteConflict(site, gis)
  if (mismatch) return mismatch
  const measurementStatus = equals('measurementStatus', 'measured', gis.status)
  if (!measurementStatus.result) return outcome('review_required', 'The PGMaps measurement is marked draft.', measurementStatus)
  const measurementDate = onOrBefore('sourceRecordedAt', assessmentDate, gis.source.recordedAt)
  const layerDate = onOrBefore('layerAsOf', assessmentDate, gis.layer.asOf)
  if (!measurementDate.result || !layerDate.result) {
    return outcome('outside_source_window', 'The measurement or its layer is dated after the assessment.',
      !measurementDate.result ? measurementDate : layerDate)
  }
  const sourceChronology = onOrBefore('layerAsOf', gis.source.recordedAt, gis.layer.asOf)
  if (!sourceChronology.result) {
    return outcome('review_required', 'The measurement predates the layer edition it claims to use.', sourceChronology)
  }
  if (!currentLayer) return outcome('missing_evidence', 'Confirm the current GIS layer ID, version, and date for this assessment.',
    equals('currentLayer', true, null))
  const layerId = equals('layerId', currentLayer.id, gis.layer.id)
  if (!layerId.result) return outcome('review_required', 'The measurement uses a different GIS layer from the confirmed layer.', layerId)
  if (currentAreaId !== undefined && currentAreaId !== gis.area.id) {
    return outcome('review_required', 'The measurement identifies a different mapped area on the selected layer.',
      equals('areaId', currentAreaId, gis.area.id))
  }
  const currentDate = onOrBefore('currentLayerAsOf', assessmentDate, currentLayer.asOf)
  if (!currentDate.result) {
    return outcome('outside_source_window', 'The confirmed GIS layer is dated after the assessment.', currentDate)
  }
  const layerVersion = equals('layerVersion', currentLayer.version, gis.layer.version)
  const layerAsOf = equals('layerAsOf', currentLayer.asOf, gis.layer.asOf)
  if (!layerVersion.result || !layerAsOf.result) {
    return outcome('outside_source_window', 'The measurement does not use the confirmed GIS layer version and date. Recalculate the intersection.',
      !layerVersion.result ? layerVersion : layerAsOf)
  }
  const dayAge = (Date.parse(assessmentDate.slice(0, 10)) - Date.parse(gis.layer.asOf.slice(0, 10))) / DAY_MS
  if (maxLayerAgeDays !== undefined && dayAge > maxLayerAgeDays) {
    return outcome('outside_source_window', 'The GIS layer is older than the review’s specified age limit.',
      { factId: 'layerAgeDays', operator: 'lte', expected: maxLayerAgeDays, actual: dayAge, result: false })
  }
  const intersection = equals('intersects', true, gis.intersects)
  if (!intersection.result) {
    return outcome('condition_not_triggered', `The supplied measurement reports no intersection with ${gis.area.name}.`, intersection, 'condition')
  }
  return outcome('condition_triggered', gis.intersectionHectares === 0
    ? `The supplied measurement reports boundary contact with ${gis.area.name} and 0 ha of overlap.`
    : `The supplied measurement reports ${gis.intersectionHectares} ha of overlap with ${gis.area.name}.`, intersection, 'condition')
}

function boardApprovalOutcome({ board, site, assessmentDate }: SiteReviewInput): Outcome {
  if (!board) return outcome('missing_evidence', 'Supply a Societyer board decision for this site boundary.',
    equals('boardEvidence', true, null))
  const mismatch = siteConflict(site, board)
  if (mismatch) return mismatch
  const sourceDate = onOrBefore('sourceRecordedAt', assessmentDate, board.source.recordedAt)
  const decisionDate = board.decidedAt ? onOrBefore('decidedAt', assessmentDate, board.decidedAt) : undefined
  const futureDate = [sourceDate, decisionDate].find((check) => check?.result === false)
  if (futureDate) {
    return outcome('outside_source_window', 'The board decision or its source record is dated after the assessment.', futureDate)
  }
  if (board.status !== 'approved' && board.status !== 'declined') {
    return outcome('review_required', `The supplied board record is marked ${board.status}. Confirm the operative decision.`,
      { factId: 'boardStatus', operator: 'in', expected: ['approved', 'declined'], actual: board.status, result: false })
  }
  if (!board.decidedAt) {
    return outcome('missing_evidence', 'Supply the board’s decision date.',
      { factId: 'decidedAt', operator: 'recorded', expected: true, actual: null, result: null })
  }
  const sourceChronology = onOrBefore('decidedAt', board.source.recordedAt, board.decidedAt)
  if (!sourceChronology.result) {
    return outcome('review_required', 'The source record predates the board decision it reports.', sourceChronology)
  }
  const siteLink = board.linkBasis === 'record'
    ? 'The source record identifies this site boundary.'
    : 'The reviewer attested that the record relates to this site boundary.'
  return outcome(board.status === 'approved' ? 'condition_triggered' : 'condition_not_triggered',
    `The supplied record reports that the board ${board.status} on ${board.decidedAt}. ${siteLink}`,
    equals('boardStatus', 'approved', board.status), 'condition')
}

function evidenceFields(fields: Record<string, string | number | boolean | null | undefined>): RuleEvidence[] {
  return Object.entries(fields).flatMap(([factId, value]) => {
    if (value === undefined) return []
    const words = factId.replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase().replace(/\b(?:id|gis)\b/g, (word) => word.toUpperCase())
    const label = words.slice(0, 1).toUpperCase() + words.slice(1)
    return [{ factId, label, value }]
  })
}

function sourceFields(evidence: SiteEvidence | undefined) {
  return evidence ? {
    evidenceSiteId: evidence.site.siteId,
    evidenceBoundaryVersion: evidence.site.boundaryVersion,
    sourceRecordId: evidence.source.recordId,
    sourceRecordVersion: evidence.source.recordVersion,
    sourceRecordedAt: evidence.source.recordedAt,
    sourceAccess: evidence.source.access,
  } : {}
}

/** Evaluate the two supplied records independently. This performs an evidence screen, not a source verification. */
export function evaluateSiteReview(raw: SiteReviewInput): SiteReview {
  const site = readSite(raw.site)
  const assessmentDate = date(raw.assessmentDate, 'Assessment date')
  const gis = raw.gis && readEvidence(raw.gis)
  const board = raw.board && readEvidence(raw.board)
  if (gis && gis.kind !== 'gis' || board && board.kind !== 'board') throw new Error('Import each site evidence file in its matching input.')
  const currentLayer = raw.currentLayer && readLayer(raw.currentLayer)
  const currentAreaId = raw.currentAreaId === undefined ? undefined : text(raw.currentAreaId, 'Current mapped area ID')
  const { maxLayerAgeDays } = raw
  if (maxLayerAgeDays !== undefined && (!Number.isSafeInteger(maxLayerAgeDays) || maxLayerAgeDays < 0)) {
    throw new Error('The GIS layer age limit must be a nonnegative whole number of days.')
  }

  const input = { site, assessmentDate, gis, board, currentLayer, currentAreaId, maxLayerAgeDays }
  const common = { packId: 'legalkit-site-evidence-pilot', packVersion: '1.0.0', assessmentDate }
  const siteFields = { siteId: site.siteId, boundaryVersion: site.boundaryVersion }
  const mappedArea = createRuleFinding({
    ...common,
    ruleId: 'mapped-area-intersection',
    title: 'Mapped-area intersection',
    ...mappedAreaOutcome(input),
    citations: gis ? [
      { sourceId: gis.source.recordId, instrument: `PGMaps · ${gis.area.name}`, publisherUrl: siteEvidenceSourceUrl(gis) },
      { sourceId: gis.layer.id, instrument: `${gis.layer.id} · ${gis.layer.version}`, publisherUrl: gis.layer.publisherUrl,
        caveat: gis.layer.attribution },
    ] : [],
    evidence: evidenceFields({
      ...siteFields,
      ...sourceFields(gis),
      ...(gis ? {
        measurementStatus: gis.status, layerId: gis.layer.id, layerVersion: gis.layer.version, layerAsOf: gis.layer.asOf,
        layerAttribution: gis.layer.attribution, areaId: gis.area.id, areaName: gis.area.name, measurementMethod: gis.method, intersects: gis.intersects,
        intersectionHectares: gis.intersectionHectares, unit: gis.unit,
      } : { gisEvidence: null }),
      ...(currentLayer ? { currentLayerId: currentLayer.id, currentLayerVersion: currentLayer.version, currentLayerAsOf: currentLayer.asOf }
        : { currentLayer: null }),
      currentAreaId,
      ...(maxLayerAgeDays === undefined ? {} : { maxLayerAgeDays }),
    }),
  })

  const boardApproval = createRuleFinding({
    ...common,
    ruleId: 'board-approval',
    title: 'Board approval',
    ...boardApprovalOutcome(input),
    citations: board ? [{ sourceId: board.source.recordId, instrument: 'Societyer board decision', publisherUrl: siteEvidenceSourceUrl(board) }] : [],
    evidence: evidenceFields({
      ...siteFields,
      ...sourceFields(board),
      ...(board ? { boardStatus: board.status, siteLinkBasis: board.linkBasis, decidedAt: board.decidedAt ?? null } : { boardEvidence: null }),
    }),
  })
  return { site, assessmentDate, findings: { mappedArea, boardApproval } }
}
