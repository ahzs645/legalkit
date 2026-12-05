import { describe, expect, it } from 'vitest'
import { clauseFinding, readClauseRule, STARTER_CLAUSE_RULES } from '../src/documents/playbook.js'
import { acceptsProjectDocument, decodeReviewProject, type ReviewProject } from '../src/documents/project.js'

const original = { name: 'contract.docx', id: `sha256:${'a'.repeat(64)}` }
const amendment = { name: 'amendment.docx', id: `sha256:${'b'.repeat(64)}` }
const anchor = `${original.id}/p1/general-contract-review@1.0.0/termination/0-11`
const rule = readClauseRule({ ...STARTER_CLAUSE_RULES[0], sourceUrl: 'https://www.acquisition.gov/far/52.249-2' })
const entry = { note: 'Check the notice paragraph', reviewed: true, answer: { rule, value: false } }
const project: ReviewProject = {
  format: 'legalkit-contract-project/v1', documents: { original, amendment }, jurisdiction: 'CA-BC',
  dictionaryVersion: '1.0.0', rules: [rule], records: { [original.id]: { [anchor]: entry } },
}

describe('review projects', () => {
  it('round trips decisions, evidence, and editable rules for exact document versions', () => {
    expect(decodeReviewProject(JSON.stringify(project))).toEqual(project)
    expect(acceptsProjectDocument(project.documents.original, original)).toBe(true)
    const differentFile = { ...amendment, name: original.name }
    expect(acceptsProjectDocument(project.documents.original, differentFile)).toBe(false)
  })

  it('rejects notes for a different document and unsafe playbook sources', () => {
    expect(() => decodeReviewProject(JSON.stringify({ ...project, documents: { original: amendment } }))).toThrow('different document')
    expect(() => decodeReviewProject(JSON.stringify({ ...project, rules: [{ ...rule, sourceUrl: 'javascript:alert(1)' }] }))).toThrow('HTTP or HTTPS')
  })

  it('opens the earlier per-document review JSON as a one-document project', () => {
    const report = { format: 'legalkit-contract-review/v1', fileName: original.name, documentId: original.id,
      dictionaryVersion: '1.0.0', paragraphs: [{ annotations: [{ id: anchor, note: entry.note, reviewed: true }] }],
    }
    expect(decodeReviewProject(JSON.stringify(report))).toMatchObject({ documents: { original }, records: {
      [original.id]: { [anchor]: { note: entry.note, reviewed: true } },
    } })
  })
})

describe('clause playbook findings', () => {
  it('distinguishes missing evidence, a negative answer and a verified answer, with source and version', () => {
    expect(clauseFinding(rule).status).toBe('missing_evidence')
    expect(clauseFinding(rule, { rule, value: false })).toMatchObject({ status: 'review_required', packVersion: '1',
      citations: [{ publisherUrl: rule.sourceUrl }], evidence: { supplied: [{ value: false }] },
    })
    expect(clauseFinding(rule, { rule, value: true }).status).toBe('condition_not_triggered')
    expect(clauseFinding({ ...rule, version: 2 }, { rule, value: true }).status).toBe('missing_evidence')
  })
})
