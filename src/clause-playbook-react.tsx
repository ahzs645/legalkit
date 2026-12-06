import { useState, type FormEvent } from 'react'
import { safePublisherUrl } from './citations.js'
import { nativeSelect, type ContractSelectRenderer } from './contract-select.js'
import { clauseFinding, readClauseRule, sameClauseRule, type ClauseAnswer, type ClauseRule } from './documents/playbook.js'

const ANSWER_OPTIONS = [
  { value: '', label: 'Unanswered' },
  { value: 'true', label: 'Verified' },
  { value: 'false', label: 'Needs follow-up' },
] as const

export function ClausePlaybook({ categoryId, rule, answer, onSaveRule, onAnswer, renderSelect = nativeSelect }: {
  categoryId: string
  renderSelect?: ContractSelectRenderer
  rule?: ClauseRule
  answer?: ClauseAnswer
  onSaveRule: (rule: ClauseRule) => void
  onAnswer: (answer?: ClauseAnswer) => void
}) {
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState('')
  const finding = rule && clauseFinding(rule, answer)
  const source = rule && safePublisherUrl(rule.sourceUrl)
  const answerMatches = rule && answer && sameClauseRule(rule, answer.rule)

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    try {
      const values = Object.fromEntries(new FormData(event.currentTarget))
      const version = rule?.version ?? 1
      const candidate = readClauseRule({ ...values, categoryId, version })
      if (!rule || !sameClauseRule(candidate, rule)) {
        onSaveRule(readClauseRule({ ...candidate, version: rule ? version + 1 : version }))
      }
      setError('')
      setEditing(false)
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
    }
  }

  return (
    <section className="lkcr-playbook" aria-label="Clause playbook">
      <h4>Clause playbook</h4>
      {editing ? (
        <form onSubmit={save}>
          <label>Rule title<input name="title" required maxLength={120} defaultValue={rule?.title} /></label>
          <label>Review instruction<textarea name="instruction" required maxLength={1000} defaultValue={rule?.instruction} rows={2} /></label>
          <label>Evidence question<input name="evidenceQuestion" required maxLength={240} defaultValue={rule?.evidenceQuestion} /></label>
          <label>Source title<input name="sourceTitle" required maxLength={160} defaultValue={rule?.sourceTitle ?? 'Internal review playbook'} /></label>
          <label>Source link (optional)<input name="sourceUrl" type="url" maxLength={2048} defaultValue={rule?.sourceUrl} /></label>
          {error && <p className="lkcr-error" role="alert">{error}</p>}
          <div className="lkcr-exports">
            <button className="lkcr-action" type="submit">Save clause rule</button>
            <button className="lkcr-action" type="button" onClick={() => { setEditing(false); setError('') }}>Cancel</button>
          </div>
        </form>
      ) : (
        <>
          {rule && finding && (
            <>
              <strong>{rule.title}</strong>
              <p>{rule.instruction}</p>
              <p className="lkcr-total">Version {rule.version} · {source ? <a href={source} target="_blank" rel="noreferrer">{rule.sourceTitle}</a> : rule.sourceTitle}</p>
              <label>
                {rule.evidenceQuestion}
                {renderSelect({
                  value: answerMatches ? String(answer.value) : '',
                  options: ANSWER_OPTIONS,
                  onChange: (value) => onAnswer(value ? { rule, value: value === 'true' } : undefined),
                })}
              </label>
              <p className="lkcr-total" role="status">{finding.status === 'missing_evidence' ? 'Evidence needed' : finding.status === 'review_required' ? 'Follow-up needed' : 'Evidence recorded'}</p>
              {answer && !answerMatches && <p className="lkcr-total">The saved answer belongs to version {answer.rule.version}. Review the current question.</p>}
            </>
          )}
          <button className="lkcr-action" type="button" onClick={() => setEditing(true)}>{rule ? 'Edit clause rule' : 'Add clause rule'}</button>
        </>
      )}
    </section>
  )
}
