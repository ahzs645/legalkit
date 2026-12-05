import { CONTRACT_JURISDICTIONS, type ContractJurisdiction } from '../citations.js'
import { DEFAULT_CONTRACT_DICTIONARY } from './review.js'
import { objectFields, readClauseRule, STARTER_CLAUSE_RULES, type ClauseAnswer, type ClauseRule } from './playbook.js'

export type DocumentSide = 'original' | 'amendment'
export type ReviewEntry = { note: string; reviewed: boolean; answer?: ClauseAnswer }
export type ReviewRecords = Record<string, Record<string, ReviewEntry>>
export interface ProjectDocument { id: string; name: string }
export type ProjectDocuments = { original: ProjectDocument; amendment?: ProjectDocument }

export interface ReviewProject {
  format: 'legalkit-contract-project/v1'
  documents: ProjectDocuments
  jurisdiction: ContractJurisdiction
  dictionaryVersion: string
  rules: ClauseRule[]
  records: ReviewRecords
}

export const MAX_PROJECT_BYTES = 8 * 1024 * 1024
const documentId = /^sha256:[a-f\d]{64}$/

function readDocument(raw: unknown): ProjectDocument {
  const { id, name } = objectFields(raw)
  if (typeof id !== 'string' || !documentId.test(id) || typeof name !== 'string' || !name.trim() || name.length > 512)
    throw new Error('The review project contains an invalid document identity.')
  return { id, name }
}

function readRecords(raw: unknown, documents: ProjectDocuments): ReviewRecords {
  const accepted = new Set([documents.original.id, documents.amendment?.id])
  let count = 0
  return Object.fromEntries(Object.entries(objectFields(raw)).map(([id, notes]) => {
    if (!accepted.has(id)) throw new Error('A note belongs to a different document.')
    return [id, Object.fromEntries(Object.entries(objectFields(notes)).map(([anchor, rawEntry]) => {
      if (++count > 50000 || !anchor.startsWith(`${id}/`) || anchor.length > 512)
        throw new Error('The review project contains an invalid note anchor.')
      const { note, reviewed, answer } = objectFields(rawEntry)
      if (typeof note !== 'string' || note.length > 2000 || typeof reviewed !== 'boolean')
        throw new Error('The review project contains an invalid review note.')
      const entry: ReviewEntry = { note, reviewed }
      if (answer !== undefined) {
        const { value, rule } = objectFields(answer)
        if (typeof value !== 'boolean') throw new Error('The review project contains an invalid evidence answer.')
        entry.answer = { value, rule: readClauseRule(rule) }
      }
      return [anchor, entry]
    }))]
  }))
}

/** Only accept project metadata. Original and amended DOCX files are reattached separately. */
export function decodeReviewProject(json: string): ReviewProject {
  const raw = objectFields(JSON.parse(json))
  if (raw.format === 'legalkit-contract-review/v1') return readLegacyReview(raw)
  if (raw.format !== 'legalkit-contract-project/v1') throw new Error('Choose a LegalKit review project.')
  return readProject(raw)
}

function readProject(raw: Record<string, unknown>): ReviewProject {
  const { original, amendment } = objectFields(raw.documents)
  const documents = { original: readDocument(original), ...(amendment !== undefined ? { amendment: readDocument(amendment) } : {}) }
  const { jurisdiction, rules, dictionaryVersion } = raw
  const region = CONTRACT_JURISDICTIONS.find(({ id }) => id === jurisdiction)
  if (!region || typeof dictionaryVersion !== 'string' || dictionaryVersion.length > 32 || !Array.isArray(rules) || rules.length > DEFAULT_CONTRACT_DICTIONARY.categories.length)
    throw new Error('The review project has an invalid playbook or jurisdiction.')
  const validatedRules = rules.map(readClauseRule)
  if (new Set(validatedRules.map(({ categoryId }) => categoryId)).size !== validatedRules.length)
    throw new Error('The playbook contains duplicate rules for one clause category.')
  return { format: 'legalkit-contract-project/v1', documents, jurisdiction: region.id, dictionaryVersion, rules: validatedRules, records: readRecords(raw.records, documents) }
}

function readLegacyReview(raw: Record<string, unknown>): ReviewProject {
  const original = readDocument({ id: raw.documentId, name: raw.fileName })
  if (!Array.isArray(raw.paragraphs) || typeof raw.dictionaryVersion !== 'string') throw new Error('The exported review is incomplete.')
  const entries = raw.paragraphs.flatMap((paragraph) => {
    const { annotations } = objectFields(paragraph)
    if (!Array.isArray(annotations)) throw new Error('The exported review is incomplete.')
    return annotations.map((annotation) => {
      const { id, note, reviewed, answer } = objectFields(annotation)
      if (typeof id !== 'string') throw new Error('The exported review contains an invalid note anchor.')
      return [id, { note, reviewed, answer }] as const
    })
  })
  const documents = { original }
  return readProject({
    documents, jurisdiction: raw.jurisdiction ?? 'auto', dictionaryVersion: raw.dictionaryVersion,
    rules: raw.rules ?? STARTER_CLAUSE_RULES, records: { [original.id]: Object.fromEntries(entries) },
  })
}

export function acceptsProjectDocument(expected: ProjectDocument | undefined, actual: ReviewDocumentIdentity): boolean {
  return !expected || expected.id === actual.id
}

interface ReviewDocumentIdentity { id: string }
