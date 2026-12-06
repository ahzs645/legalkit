import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from 'react'

import { CONTRACT_JURISDICTIONS, safePublisherUrl, type ContractJurisdiction } from './citations.js'
import { ClausePlaybook } from './clause-playbook-react.js'
import { nativeSelect, type ContractSelectRenderer } from './contract-select.js'
import { downloadFile } from './download.js'
import { FindingsReportReader } from './findings-react.js'
import { encodeFindingsReport, FINDINGS_REPORT_FORMAT } from './findings-report.js'
import { clauseFinding, STARTER_CLAUSE_RULES, type ClauseRule } from './documents/playbook.js'
import {
  acceptsProjectDocument, decodeReviewProject, MAX_PROJECT_BYTES,
  type DocumentSide, type ProjectDocuments, type ReviewEntry, type ReviewProject, type ReviewRecords,
} from './documents/project.js'
import {
  compareContracts,
  createAnnotatedDocx,
  createDocxRedline,
  DEFAULT_CONTRACT_DICTIONARY,
  MAX_WORD_REVIEW_COMMENTS,
  parseDocx,
  reviewContract,
  sampleContractFiles,
  type ReviewAnnotation,
  type ReviewDocument,
  type WordReviewComment,
} from './documents.js'

type ReviewView = DocumentSide | 'compare'
type WordExport = 'annotated' | 'redline'
type LoadedDocument = { file: File; document: ReviewDocument }
type DocumentScan = (
  | { result: ReturnType<typeof reviewContract>; reviewError?: never }
  | { result?: never; reviewError: string }
)
type ReviewedParagraph = ReturnType<typeof reviewContract>['paragraphs'][number]
type ParagraphSlice = { start: number; end: number; annotations: ReviewAnnotation[] }

export type { ContractSelectOption, ContractSelectProps, ContractSelectRenderer } from './contract-select.js'

export interface ContractReviewProps {
  className?: string
  theme?: 'light' | 'dark' | 'system'
  redlineWasmBasePath?: string
  showHeading?: boolean
  /**
   * Draws each dropdown (the document jurisdiction, a clause's evidence answer) with the host's
   * own select. It returns only the control: the review keeps the wrapping label that names it.
   * Without it the review draws a native `<select>`.
   */
  renderSelect?: ContractSelectRenderer
  /** Offers *Load sample contract*: a fabricated agreement and its amendment, built in the browser. */
  sample?: boolean
  /** Extra controls at the end of the project toolbar, such as a host's own sample picker. */
  toolbarExtra?: ReactNode
}

const EMPTY_ENTRY: ReviewEntry = { note: '', reviewed: false }
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const CATEGORY_LABELS = new Map(DEFAULT_CONTRACT_DICTIONARY.categories.map(({ id, label }) => [id, label]))
const GROUPS = [...DEFAULT_CONTRACT_DICTIONARY.categories, { id: 'citation', label: 'Citations' }]
const JURISDICTION_OPTIONS = CONTRACT_JURISDICTIONS.map(({ id, label }) => ({ value: id, label }))

function paragraphSlices({ text, annotations }: ReviewedParagraph): ParagraphSlice[] {
  const starts = new Map<number, ReviewAnnotation[]>()
  const ends = new Map<number, ReviewAnnotation[]>()
  for (const annotation of annotations) {
    const starting = starts.get(annotation.start) ?? []
    starting.push(annotation)
    starts.set(annotation.start, starting)
    const ending = ends.get(annotation.end) ?? []
    ending.push(annotation)
    ends.set(annotation.end, ending)
  }
  const boundaries = [...new Set([0, text.length, ...starts.keys(), ...ends.keys()])].sort((a, b) => a - b)
  const visible = new Set<ReviewAnnotation>()
  return boundaries.slice(0, -1).map((start, index) => {
    for (const annotation of ends.get(start) ?? []) visible.delete(annotation)
    for (const annotation of starts.get(start) ?? []) visible.add(annotation)
    return { start, end: boundaries[index + 1] ?? text.length, annotations: [...visible] }
  })
}

function annotationGroup(annotation: ReviewAnnotation): string {
  return annotation.categoryId ?? annotation.kind
}

function messageFrom(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function fileStem(name: string): string {
  return name.replace(/\.docx$/i, '')
}

function scanDocument(loaded: LoadedDocument | undefined, jurisdiction: ContractJurisdiction): DocumentScan | undefined {
  if (!loaded) return undefined
  try {
    return { result: reviewContract(loaded.document, { jurisdiction }) }
  } catch (error) {
    return { reviewError: messageFrom(error) }
  }
}

const TextParagraph = memo(function TextParagraph({ paragraph, active, onSelect }: {
  paragraph: ReviewedParagraph
  active: string | undefined
  onSelect: (annotation: ReviewAnnotation) => void
}) {
  const slices = useMemo(() => paragraphSlices(paragraph), [paragraph])

  return (
    <p className="lkcr-paragraph">
      {slices.map(({ start, end, annotations }) => {
        const selected = annotations.find(({ id }) => id === active)
        const annotation = selected ?? annotations.find(({ kind }) => kind === 'citation') ?? annotations[0]
        const text = paragraph.text.slice(start, end)
        if (!annotation) return <span key={start}>{text}</span>
        const group = annotationGroup(annotation)
        const source = safePublisherUrl(annotation.url)
        if (source) return (
          <a
            key={start}
            className="lkcr-mark"
            data-group={group}
            data-active={Boolean(selected)}
            data-annotation={annotation.id}
            href={source}
            target="_blank"
            rel="noreferrer"
            onFocus={() => onSelect(annotation)}
            onClick={() => onSelect(annotation)}
          >{text}</a>
        )
        return (
          <button
            key={start}
            type="button"
            className="lkcr-mark"
            data-group={group}
            data-active={Boolean(selected)}
            data-annotation={annotation.id}
            aria-label={`${annotation.label}: ${text}`}
            aria-pressed={Boolean(selected)}
            onClick={() => onSelect(annotation)}
          >{text}</button>
        )
      })}
    </p>
  )
})

export function ContractReview({
  className, theme = 'system', redlineWasmBasePath, showHeading = true, renderSelect = nativeSelect, sample = false, toolbarExtra,
}: ContractReviewProps) {
  const uid = useId()
  const [original, setOriginal] = useState<LoadedDocument>()
  const [amendment, setAmendment] = useState<LoadedDocument>()
  const [view, setView] = useState<ReviewView>('original')
  const [selection, setSelection] = useState<{ documentId: string; annotationId: string }>()
  const [records, setRecords] = useState<ReviewRecords>({})
  const [jurisdiction, setJurisdiction] = useState<ContractJurisdiction>('auto')
  const [rules, setRules] = useState<ClauseRule[]>(STARTER_CLAUSE_RULES)
  const [expected, setExpected] = useState<ProjectDocuments>()
  const [projectMessage, setProjectMessage] = useState('')
  const [projectError, setProjectError] = useState('')
  const [loading, setLoading] = useState<Partial<Record<DocumentSide, boolean>>>({})
  const [errors, setErrors] = useState<Partial<Record<DocumentSide, string>>>({})
  const [wordExport, setWordExport] = useState<WordExport>()
  const [wordError, setWordError] = useState<{ kind: WordExport; documentId?: string; message: string }>()
  const generation = useRef({ original: 0, amendment: 0, word: 0, project: 0 })
  const dirty = useRef(false)
  const documentPanel = useRef<HTMLDivElement>(null)

  useEffect(() => () => {
    generation.current.original++
    generation.current.amendment++
    generation.current.word++
    generation.current.project++
  }, [])

  useEffect(() => {
    function warnUnsaved(event: BeforeUnloadEvent) {
      if (!dirty.current) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warnUnsaved)
    return () => window.removeEventListener('beforeunload', warnUnsaved)
  }, [])

  const current = view === 'amendment' ? amendment : original
  const scan = useMemo(() => scanDocument(current, jurisdiction), [current, jurisdiction])
  const result = scan?.result
  const comparison = useMemo(() => view === 'compare' && original && amendment
    ? compareContracts(original.document, amendment.document)
    : undefined, [view, original, amendment])
  const annotations = useMemo(() => result?.paragraphs.flatMap((p) => p.annotations) ?? [], [result])
  const active = (selection?.documentId === result?.documentId
    ? annotations.find(({ id }) => id === selection?.annotationId)
    : undefined) ?? annotations[0]
  const activeIndex = active ? annotations.indexOf(active) : -1
  const currentRecords = result ? records[result.documentId] : undefined
  const activeEntry = active ? currentRecords?.[active.id] ?? EMPTY_ENTRY : EMPTY_ENTRY
  const activeRule = rules.find(({ categoryId }) => categoryId === active?.categoryId)
  const activeSource = safePublisherUrl(active?.url)
  const reviewedCount = Object.values(currentRecords ?? {}).filter(({ reviewed }) => reviewed).length
  const nativeComments = useMemo<WordReviewComment[]>(() => {
    if (!currentRecords || !result) return []
    return result.paragraphs.flatMap(({ id: paragraphId, annotations: matches }) => matches.flatMap((annotation) => {
      const record = currentRecords[annotation.id]
      if (!record?.reviewed) return []
      return [{
        paragraphId,
        start: annotation.start,
        end: annotation.end,
        text: annotation.text,
        comment: record.note.trim() || `Reviewed: ${annotation.label}`,
      }]
    }))
  }, [currentRecords, result])
  const grouped = useMemo(() => GROUPS.map((group) => ({
    ...group,
    matches: annotations.filter((annotation) => annotationGroup(annotation) === group.id),
  })), [annotations])

  async function readFile(side: DocumentSide, event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file) return

    const request = ++generation.current[side]
    setLoading((previous) => ({ ...previous, [side]: true }))
    setErrors((previous) => ({ ...previous, [side]: undefined }))
    try {
      if (!/\.docx$/i.test(file.name)) throw new Error('Choose a .docx Word document.')
      const parsed = await parseDocx(file)
      if (generation.current[side] !== request) return
      const previous = side === 'original' ? original : amendment
      const attachment = expected?.[side]
      if (!acceptsProjectDocument(attachment, parsed)) {
        throw new Error(`This file differs from the saved ${side}. Reattach ${attachment?.name}.`)
      }
      if (previous?.document.id === parsed.id) return
      const replacedIds = side === 'original' ? [original?.document.id, amendment?.document.id] : [amendment?.document.id]
      if (previous && (amendment || dirty.current || replacedIds.some((id) => id && Object.keys(records[id] ?? {}).length)) &&
          !window.confirm(`Replace the ${side}? This can remove notes and evidence for the affected files. Cancel to save a review project first.`)) {
        return
      }
      const loaded = { file, document: parsed }

      generation.current.word++
      setWordExport(undefined)
      setWordError(undefined)
      if (side === 'original') {
        if (previous) {
          generation.current.amendment++
          setLoading((previous) => ({ ...previous, amendment: false }))
          setErrors((previous) => ({ ...previous, amendment: undefined }))
          setAmendment(undefined)
        }
        setOriginal(loaded)
        setView('original')
      } else {
        setAmendment(loaded)
        setView('compare')
      }
      if (previous) {
        setRecords((notes) => Object.fromEntries(Object.entries(notes).filter(([id]) =>
          !replacedIds.includes(id) || id === parsed.id || side === 'amendment' && id === original?.document.id,
        )))
        dirty.current = true
      }
      if (attachment && (side === 'amendment' || !expected?.amendment || amendment)) setExpected(undefined)
      setSelection(undefined)
    } catch (error) {
      if (generation.current[side] === request) setErrors((previous) => ({ ...previous, [side]: messageFrom(error) }))
    } finally {
      if (generation.current[side] === request) setLoading((previous) => ({ ...previous, [side]: false }))
    }
  }

  const currentId = result?.documentId
  const selectAnnotation = useCallback((annotation: ReviewAnnotation, scroll = false) => {
    if (!currentId) return
    setSelection({ documentId: currentId, annotationId: annotation.id })
    if (scroll) requestAnimationFrame(() => {
      const rendered = documentPanel.current?.querySelectorAll<HTMLElement>('[data-annotation]')
      Array.from(rendered ?? []).find((element) => element.dataset.annotation === annotation.id)
        ?.scrollIntoView({ block: 'nearest' })
    })
  }, [currentId])

  function navigate(direction: number) {
    const next = annotations[(activeIndex + direction + annotations.length) % annotations.length]
    if (next) selectAnnotation(next, true)
  }

  function updateEntry(update: Partial<ReviewEntry>) {
    if (!result || !active) return
    const { documentId } = result
    dirty.current = true
    setRecords((previous) => {
      const existing = previous[documentId]
      return {
        ...previous,
        [documentId]: { ...existing, [active.id]: { ...(existing?.[active.id] ?? EMPTY_ENTRY), ...update } },
      }
    })
  }

  function saveRule(rule: ClauseRule) {
    dirty.current = true
    setRules((previous) => [...previous.filter(({ categoryId }) => categoryId !== rule.categoryId), rule])
  }

  function saveProject() {
    const savedOriginal = original ? { id: original.document.id, name: original.file.name } : expected?.original
    const savedAmendment = amendment ? { id: amendment.document.id, name: amendment.file.name } : expected?.amendment
    if (!savedOriginal) return
    const project: ReviewProject = {
      format: 'legalkit-contract-project/v1',
      documents: { original: savedOriginal, amendment: savedAmendment },
      jurisdiction,
      dictionaryVersion: DEFAULT_CONTRACT_DICTIONARY.version,
      rules,
      records,
    }
    const blob = new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' })
    if (blob.size > MAX_PROJECT_BYTES) {
      setProjectError('This project is too large to reopen. Download the individual reviews to save your notes.')
      return
    }
    downloadFile(blob, `${fileStem(savedOriginal.name)}-review-project.json`)
    dirty.current = false
    setProjectError('')
    setProjectMessage('Review project downloaded. Keep it with the original Word files.')
  }

  function clearDocuments() {
    generation.current.original++
    generation.current.amendment++
    generation.current.word++
    setOriginal(undefined)
    setAmendment(undefined)
    setView('original')
    setSelection(undefined)
    setLoading({})
    setErrors({})
    setWordExport(undefined)
    setWordError(undefined)
  }

  function startNewReview() {
    if (dirty.current && !window.confirm('Start a new review? Cancel to save this review project first.')) return
    generation.current.project++
    clearDocuments()
    setExpected(undefined)
    setRecords({})
    setProjectMessage('')
    setProjectError('')
    dirty.current = false
  }

  async function loadSample() {
    if ((original || amendment || dirty.current) &&
        !window.confirm('Replace this review with the sample contract? Cancel to save a review project first.')) return
    const files = sampleContractFiles()
    generation.current.project++
    const requests = { original: ++generation.current.original, amendment: ++generation.current.amendment }
    const current = () => generation.current.original === requests.original && generation.current.amendment === requests.amendment
    generation.current.word++
    setLoading({ original: true, amendment: true })
    setErrors({})
    try {
      const [first, second] = await Promise.all([parseDocx(files.original), parseDocx(files.amendment)])
      if (!current()) return
      setWordExport(undefined)
      setWordError(undefined)
      setExpected(undefined)
      setRecords({})
      setSelection(undefined)
      setOriginal({ file: files.original, document: first })
      setAmendment({ file: files.amendment, document: second })
      setView('original')
      // The sample is a British Columbia agreement, so its citations resolve to the province's statutes.
      setJurisdiction('CA-BC')
      dirty.current = false
      setProjectError('')
      setProjectMessage('Sample contract loaded: a fabricated agreement and its amendment. Choose Compare to see what changed.')
    } catch (error) {
      if (current()) setErrors({ original: messageFrom(error) })
    } finally {
      if (current()) setLoading({})
    }
  }

  async function openProject(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file) return
    const request = ++generation.current.project
    try {
      if (file.size > MAX_PROJECT_BYTES) throw new Error('Choose a review project under 8 MiB.')
      const project = decodeReviewProject(await file.text())
      if (request !== generation.current.project) return
      if (dirty.current && !window.confirm('Open a different review? Cancel to save this review project first.')) return
      clearDocuments()
      setExpected(project.documents)
      setRecords(project.records)
      setRules(project.rules)
      setJurisdiction(project.jurisdiction)
      dirty.current = false
      setProjectError('')
      setProjectMessage(project.dictionaryVersion === DEFAULT_CONTRACT_DICTIONARY.version
        ? 'Review opened. Reattach the matching Word files to restore the notes.'
        : 'Review opened with a different dictionary version. Reattach the Word files to see any notes whose anchors still match.')
    } catch (error) {
      if (request === generation.current.project) setProjectError(messageFrom(error))
    }
  }

  function exportReview() {
    if (!current || !result) return
    const review = {
      format: 'legalkit-contract-review/v1',
      fileName: current.file.name,
      jurisdiction,
      rules,
      ...result,
      paragraphs: result.paragraphs.flatMap(({ id, annotations: matches }) => matches.length ? [{
        id,
        annotations: matches.map((match) => {
          const entry = currentRecords?.[match.id] ?? EMPTY_ENTRY
          const rule = rules.find(({ categoryId }) => categoryId === match.categoryId)
          return { ...match, ...entry, ...(rule ? { finding: clauseFinding(rule, entry.answer) } : {}) }
        }),
      }] : []),
    }
    downloadFile(new Blob([JSON.stringify(review, null, 2)], { type: 'application/json' }), `${fileStem(current.file.name)}-review.json`)
  }

  function exportFindings() {
    if (!current || !result) return
    const entries = result.paragraphs.flatMap(({ id, annotations: matches }) => matches.flatMap((match) => {
      const rule = rules.find(({ categoryId }) => categoryId === match.categoryId)
      if (!rule) return []
      return [{ id: match.id, subject: current.file.name, details: [
        { label: 'Paragraph', value: id }, { label: 'Matched text', value: match.text },
      ], finding: clauseFinding(rule, currentRecords?.[match.id]?.answer) }]
    }))
    try {
      const text = encodeFindingsReport({ format: FINDINGS_REPORT_FORMAT, producer: 'contract-review', title: `Clause findings for ${current.file.name}`, entries })
      downloadFile(new Blob([text], { type: 'application/json' }), `${fileStem(current.file.name)}.findings.json`)
      setProjectError('')
    } catch (error) {
      setProjectError(messageFrom(error))
    }
  }

  function exportRedline() {
    if (!original || !amendment || !redlineWasmBasePath) return
    void exportWord('redline', `${fileStem(amendment.file.name)}-redline.docx`, () =>
      createDocxRedline(original.file, amendment.file, { wasmBasePath: redlineWasmBasePath }))
  }

  function exportAnnotated() {
    if (!current || !result || !redlineWasmBasePath || nativeComments.length > MAX_WORD_REVIEW_COMMENTS) return
    void exportWord('annotated', `${fileStem(current.file.name)}-annotated.docx`, () =>
      createAnnotatedDocx(current.file, result.documentId, nativeComments, { wasmBasePath: redlineWasmBasePath }), result.documentId)
  }

  async function exportWord(
    kind: WordExport,
    name: string,
    generate: () => Promise<Uint8Array<ArrayBuffer>>,
    documentId?: string,
  ) {
    const request = ++generation.current.word
    setWordError(undefined)
    setWordExport(kind)
    try {
      const bytes = await generate()
      if (request === generation.current.word) {
        downloadFile(new Blob([bytes], { type: DOCX_MIME }), name)
      }
    } catch (error) {
      if (request === generation.current.word) setWordError({ kind, documentId, message: messageFrom(error) })
    } finally {
      if (request === generation.current.word) setWordExport(undefined)
    }
  }

  return (
    <section
      className={['lkcr', className].filter(Boolean).join(' ')}
      data-theme={theme}
      aria-labelledby={showHeading ? `${uid}-title` : undefined}
      aria-label={showHeading ? undefined : 'Contract review'}
    >
      <header className="lkcr-header">
        {showHeading && <h1 id={`${uid}-title`}>Contract review</h1>}
        <p>Find clauses and citations, then compare Word amendments. Files stay in this browser.</p>
      </header>

      <div className="lkcr-toolbar lkcr-project">
        <div className="lkcr-exports">
          <label className="lkcr-action lkcr-open-project">
            Open review project
            <input type="file" accept=".json,application/json" onChange={(event) => void openProject(event)} />
          </label>
          {sample && (
            <button className="lkcr-action" type="button" disabled={loading.original || loading.amendment} onClick={() => void loadSample()}>
              Load sample contract
            </button>
          )}
          {(original || expected) && (
            <>
              <button className="lkcr-action" type="button" onClick={saveProject}>Save review project</button>
              <button className="lkcr-action" type="button" onClick={startNewReview}>Start new review</button>
            </>
          )}
          {toolbarExtra}
        </div>
        <label className="lkcr-jurisdiction">
          Document jurisdiction
          {renderSelect({
            value: jurisdiction,
            options: JURISDICTION_OPTIONS,
            onChange: (value) => {
              const region = CONTRACT_JURISDICTIONS.find(({ id }) => id === value)
              if (region && region.id !== jurisdiction) {
                dirty.current = Boolean(original || expected) || dirty.current
                setJurisdiction(region.id)
              }
            },
          })}
        </label>
      </div>
      {projectMessage && <p className="lkcr-total" role="status">{projectMessage}</p>}
      {projectError && <p className="lkcr-error" role="alert">{projectError}</p>}
      <FindingsReportReader />

      <div className="lkcr-uploads">
        <div className="lkcr-upload">
          <label htmlFor={`${uid}-original`}>Original Word document</label>
          <input id={`${uid}-original`} type="file" accept={`.docx,${DOCX_MIME}`} onChange={(event) => void readFile('original', event)} />
          {(loading.original || original) && <p className="lkcr-file-name" role="status">{loading.original ? 'Reading original…' : original?.file.name}</p>}
          {expected && !original && <p className="lkcr-file-name">Reattach {expected.original.name}</p>}
          {errors.original && <p className="lkcr-error" role="alert">{errors.original}</p>}
        </div>
        <div className="lkcr-upload">
          <label htmlFor={`${uid}-amendment`}>Amended Word document</label>
          <input id={`${uid}-amendment`} type="file" accept={`.docx,${DOCX_MIME}`} disabled={!original || loading.original} onChange={(event) => void readFile('amendment', event)} />
          {(loading.amendment || amendment) && <p className="lkcr-file-name" role="status">{loading.amendment ? 'Reading amendment…' : amendment?.file.name}</p>}
          {expected?.amendment && !amendment && <p className="lkcr-file-name">Reattach {expected.amendment.name}</p>}
          {errors.amendment && <p className="lkcr-error" role="alert">{errors.amendment}</p>}
        </div>
      </div>

      {original && (
        <>
          <div className="lkcr-toolbar">
            {amendment && (
              <div className="lkcr-views" role="group" aria-label="Document view">
                {([
                  ['original', 'Original'], ['amendment', 'Amendment'], ['compare', 'Compare'],
                ] as const).map(([value, label]) => (
                  <button key={value} type="button" aria-pressed={view === value} onClick={() => setView(value)}>{label}</button>
                ))}
              </div>
            )}
            <div className="lkcr-exports">
              {view === 'compare' ? redlineWasmBasePath && (
                <button className="lkcr-action" type="button" disabled={Boolean(wordExport) || loading.original || loading.amendment} onClick={exportRedline}>
                  {wordExport === 'redline' ? 'Building Word redline…' : 'Download Word redline'}
                </button>
              ) : result && (
                <>
                  <button className="lkcr-action" type="button" disabled={loading[view]} onClick={exportReview}>Download review</button>
                  {annotations.some((match) => rules.some(({ categoryId }) => categoryId === match.categoryId)) && (
                    <button className="lkcr-action" type="button" disabled={loading[view]} onClick={exportFindings}>Download clause findings</button>
                  )}
                  {redlineWasmBasePath && nativeComments.length > 0 && (
                    <button className="lkcr-action" type="button" disabled={Boolean(wordExport) || loading[view] || nativeComments.length > MAX_WORD_REVIEW_COMMENTS} onClick={exportAnnotated}>
                      {wordExport === 'annotated' ? 'Building annotated Word…' : 'Download annotated Word'}
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
          {wordError && (view === 'compare' ? wordError.kind === 'redline' : wordError.kind === 'annotated' && wordError.documentId === currentId) && (
            <p className="lkcr-error" role="alert">{wordError.message}</p>
          )}
          {view !== 'compare' && redlineWasmBasePath && nativeComments.length > MAX_WORD_REVIEW_COMMENTS && (
            <p className="lkcr-warning">Word export supports up to {MAX_WORD_REVIEW_COMMENTS} reviewed comments. Download the review to save all {nativeComments.length}.</p>
          )}
          {scan?.reviewError && view !== 'compare' && <p className="lkcr-error" role="alert">{scan.reviewError}</p>}

          {comparison ? (
            <section className="lkcr-compare" aria-labelledby={`${uid}-compare`}>
              <div className="lkcr-compare-summary">
                <h2 id={`${uid}-compare`}>Amendment comparison</h2>
                {comparison.complete && <p>{comparison.changes.length} {comparison.changes.length === 1 ? 'changed paragraph' : 'changed paragraphs'}</p>}
              </div>
              {[...new Set([...original.document.warnings, ...(amendment?.document.warnings ?? []), ...comparison.warnings])]
                .map((warning) => <p className="lkcr-warning" key={warning}>{warning}</p>)}
              {redlineWasmBasePath && <p className="lkcr-redline-note">Word export compares each document with its previous tracked edits accepted.</p>}
              {comparison.complete && comparison.changes.length === 0 && <p className="lkcr-empty">No paragraph text changed.</p>}
              {comparison.changes.length > 0 && (
                <ul className="lkcr-changes" aria-label="Changed paragraphs">
                  {comparison.changes.map(({ kind, before, after }) => (
                    <li key={`${before?.id ?? ''}-${after?.id ?? ''}`}>
                      <strong className="lkcr-change-kind">{kind === 'modified' ? 'Changed' : kind === 'added' ? 'Added' : 'Removed'}</strong>
                      <div className="lkcr-change-text">
                        {before && <div className="lkcr-before"><span className="lkcr-version-label">Original</span><del>{before.text}</del></div>}
                        {after && <div className="lkcr-after"><span className="lkcr-version-label">Amendment</span><ins>{after.text}</ins></div>}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ) : result && (
            <div className="lkcr-workspace">
              <aside className="lkcr-sidebar" aria-label="Review findings">
                <h2>Findings</h2>
                <p className="lkcr-total">{annotations.length} found · {reviewedCount} reviewed</p>
                <ul className="lkcr-categories">
                  {grouped.map(({ id, label, matches }) => {
                    const categoryActive = active && annotationGroup(active) === id
                    return (
                      <li key={id}>
                        <button type="button" disabled={!matches.length} aria-pressed={Boolean(categoryActive)} onClick={() => {
                          const next = matches[(matches.findIndex(({ id }) => id === active?.id) + 1) % matches.length]
                          if (next) selectAnnotation(next, true)
                        }}>
                          <span className="lkcr-dot" data-group={id} aria-hidden="true" />
                          <span>{label}</span><span className="lkcr-group-count">{matches.length}</span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
                {active && (
                  <div className="lkcr-detail">
                    <div className="lkcr-navigation">
                      <button type="button" aria-label="Previous finding" disabled={annotations.length < 2} onClick={() => navigate(-1)}>←</button>
                      <span role="status">{activeIndex + 1} of {annotations.length}</span>
                      <button type="button" aria-label="Next finding" disabled={annotations.length < 2} onClick={() => navigate(1)}>→</button>
                    </div>
                    <h3>{active.kind === 'citation' ? 'Citation' : CATEGORY_LABELS.get(active.categoryId ?? '') ?? active.label}</h3>
                    <blockquote>{active.text}</blockquote>
                    {active.kind === 'citation' && (activeSource
                      ? <a href={activeSource} target="_blank" rel="noreferrer">Open published source</a>
                      : <p className="lkcr-total">Source link unavailable</p>)}
                    {active.kind === 'match' && <ClausePlaybook
                      key={active.categoryId}
                      renderSelect={renderSelect}
                      categoryId={active.categoryId}
                      rule={activeRule}
                      answer={activeEntry.answer}
                      onSaveRule={saveRule}
                      onAnswer={(answer) => updateEntry({ answer })}
                    />}
                    <label htmlFor={`${uid}-note`}>Reviewer note</label>
                    <textarea id={`${uid}-note`} rows={3} maxLength={2000} value={activeEntry.note} onChange={(event) => updateEntry({ note: event.target.value })} />
                    <button className="lkcr-action" type="button" aria-pressed={activeEntry.reviewed} onClick={() => updateEntry({ reviewed: !activeEntry.reviewed })}>
                      {activeEntry.reviewed ? 'Reviewed' : 'Mark reviewed'}
                    </button>
                  </div>
                )}
              </aside>
              <section className="lkcr-document" aria-labelledby={`${uid}-document`}>
                <div className="lkcr-document-heading">
                  <h2 id={`${uid}-document`}>{current?.file.name}</h2>
                  {annotations.length === 0 && <p className="lkcr-total">No dictionary hits or citations found.</p>}
                </div>
                {current?.document.warnings.map((warning) => <p className="lkcr-warning" key={warning}>{warning}</p>)}
                <div className="lkcr-document-text" ref={documentPanel}>
                  {result.paragraphs.map((paragraph) => (
                    <TextParagraph
                      key={paragraph.id}
                      paragraph={paragraph}
                      active={paragraph.annotations.some(({ id }) => id === active?.id) ? active?.id : undefined}
                      onSelect={selectAnnotation}
                    />
                  ))}
                </div>
              </section>
            </div>
          )}
        </>
      )}
    </section>
  )
}

export default ContractReview
