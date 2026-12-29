import { Check, Info, TriangleAlert, Wallet } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { useChangeOptions } from '@/api/hooks/useStudentPortal'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import {
  CHANGE_REASON_MAX, draftProblem, draftTarget, emptyDraft, groupCode, groupPickBlock, targetsOf,
  type ChangeBody, type ChangeDraft, type ChangeKind, type ChangeOptions, changeBody, paidRetakes,
} from '@/lib/enrollmentChanges'
import { shiftLabel } from '@/lib/studentPortalState'
import { apiErrorMessage } from '@/lib/userCredentials'
import { StudentConfirmDialog } from '../StudentConfirmDialog'
import { draftSummary, problemText, stillPaidNote } from './change-view'
import { ShiftGlyph } from './ShiftGlyph'

interface FieldsProps {
  options: ChangeOptions
  draft: ChangeDraft
  onChange: (patch: Partial<ChangeDraft>) => void
}

/** Which subject moves and to which group, with its places and the clashes it would bring. */
function GroupFields({ options, draft, onChange }: FieldsProps) {
  const t = useStudentT()
  const targets = targetsOf(options)
  const { target } = draftTarget(draft, options)
  const offered = target.groups.filter((group) => groupPickBlock(group, target.current) !== 'current')
  return (
    <>
      {targets.length > 1 && (
        <fieldset className="rm-chg-field">
          <legend>{t('chg.form.target')}</legend>
          <div className="rm-chg-targets">
            {targets.map((item) => (
              <label key={item.id} className="rm-pick" data-checked={item.id === target.id ? '' : undefined}>
                <input type="radio" name="change-target" className="rm-pick-input" checked={item.id === target.id}
                  onChange={() => onChange({ targetId: item.id, groupId: null })} />
                <span aria-hidden="true" className="rm-pick-box"><Check /></span>
                <span className="rm-pick-text">
                  <b>{item.name ?? t('chg.mainGroup')}</b>
                  <small>{groupCode(item.current) ?? t('chg.unassigned')}</small>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <fieldset className="rm-chg-field">
        <legend>{t('chg.form.group')}</legend>
        <p className="rm-chg-date">{t('chg.form.now', { group: groupCode(target.current) ?? t('chg.unassigned') })}</p>
        {offered.length === 0 && <p className="rm-note"><Info aria-hidden="true" />{t('chg.form.noGroups')}</p>}
        <div className="rm-chg-groups">
          {offered.map((group) => {
            const block = groupPickBlock(group, target.current)
            const places = group.places === null ? null : group.places <= 0 ? t('chg.form.full')
              : group.places === 1 ? t('chg.form.place') : t('chg.form.places', { n: group.places })
            return (
              <label key={group.id} className="rm-pick rm-chg-group" data-checked={draft.groupId === group.id ? '' : undefined} data-locked={block ? '' : undefined}>
                <input type="radio" name="change-group" className="rm-pick-input" checked={draft.groupId === group.id} disabled={block !== null}
                  onChange={() => onChange({ groupId: group.id })} />
                <span aria-hidden="true" className="rm-pick-box"><Check /></span>
                <span className="rm-pick-text">
                  <b>{group.code}</b>
                  <small><ShiftGlyph shift={group.shift} />{[shiftLabel(group.shift, t), places].filter(Boolean).join(' · ')}</small>
                  {group.clashes.map((clash) => <span key={clash} className="rm-chg-clash"><TriangleAlert aria-hidden="true" />{clash}</span>)}
                </span>
              </label>
            )
          })}
        </div>
      </fieldset>
    </>
  )
}

function SubjectFields({ options, draft, onChange }: FieldsProps) {
  const t = useStudentT()
  const toggle = (code: string) => onChange({ codes: draft.codes.includes(code) ? draft.codes.filter((item) => item !== code) : [...draft.codes, code] })
  const stillPaid = stillPaidNote(paidRetakes(draft, options), t)
  return (
    <fieldset className="rm-chg-field">
      <legend>{t('chg.form.withdraw')}</legend>
      <ul className="rm-picklist">
        {options.withdrawable.map((subject) => {
          const checked = draft.codes.includes(subject.code)
          const kind = subject.kind === 'recursado' || subject.kind === 'pendiente' ? subject.kind : 'regular'
          return (
            <li key={subject.code}>
              <label className="rm-pick" data-checked={checked ? '' : undefined}>
                <input type="checkbox" className="rm-pick-input" checked={checked} onChange={() => toggle(subject.code)} />
                <span aria-hidden="true" className="rm-pick-box"><Check /></span>
                <span className="rm-pick-text">
                  <b>{subject.name}</b>
                  <small><code>{subject.code}</code></small>
                </span>
                <span className="rm-pick-tag">{t(`chg.subject.${kind}`)}</span>
              </label>
            </li>
          )
        })}
      </ul>
      {stillPaid && <p className="rm-chg-finance" role="status"><Wallet aria-hidden="true" />{stillPaid}</p>}
    </fieldset>
  )
}

/**
 * Choose, see places and clashes, say why, compare before and after and confirm (enrollment-changes C3, C5-C7). Loaded on
 * demand. A refusal of the server is shown by the section, which outlives this form.
 */
export function ChangeForm({ kind, pending, onSend, onDirty, onClose }: {
  kind: ChangeKind
  pending: boolean
  onSend: (body: ChangeBody, done: () => void) => void
  onDirty: () => void
  onClose: () => void
}) {
  const t = useStudentT()
  const options = useChangeOptions()
  const [draft, setDraft] = useState(() => emptyDraft(kind))
  const [confirming, setConfirming] = useState(false)
  const ref = useRef<HTMLFormElement>(null)
  const change = (patch: Partial<ChangeDraft>) => { onDirty(); setDraft((current) => ({ ...current, ...patch })) }
  // The form opens below the buttons: bring the student to it.
  useEffect(() => { ref.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }) }, [options.data !== undefined]) // eslint-disable-line react-hooks/exhaustive-deps

  const problem = options.data ? draftProblem(draft, options.data) : null
  // What is still missing is said plainly; what is wrong is said as a warning.
  const wrong = problem === 'all' || problem === 'full' || problem === 'clash'

  return (
    <form ref={ref} className="rm-chg-form" aria-label={t(`chg.action.${kind}`)} onSubmit={(event) => { event.preventDefault(); if (options.data && !problem) setConfirming(true) }}>
      <p className="rm-chg-form-title">{t(`chg.action.${kind}`)}</p>
      {kind === 'retiro_materia' && <p className="rm-chg-finance"><Wallet aria-hidden="true" />{t('chg.finance')}</p>}
      {options.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(options.error, t('chg.form.loadError'))}</AlertTitle></Alert>}
      {!options.data && !options.isError && <p role="status" className="rm-chg-date">{t('chg.form.loading')}</p>}
      {options.data && (
        <>
          {kind === 'cambio_grupo'
            ? <GroupFields options={options.data} draft={draft} onChange={change} />
            : <SubjectFields options={options.data} draft={draft} onChange={change} />}
          <div className="rm-chg-field">
            <label htmlFor="rm-chg-reason">{t('chg.reason')}</label>
            <textarea id="rm-chg-reason" className="rm-chg-textarea" rows={3} value={draft.reason} maxLength={CHANGE_REASON_MAX}
              aria-describedby="rm-chg-reason-hint" onChange={(event) => change({ reason: event.target.value })} />
            <p id="rm-chg-reason-hint" className="rm-chg-date">{t('chg.reason.hint')}</p>
          </div>
        </>
      )}
      {problem && <p id="rm-chg-problem" className={wrong ? 'rm-pick-problem' : 'rm-chg-date'} role="status">{wrong && <TriangleAlert aria-hidden="true" />}{problemText(problem, t)}</p>}
      <div className="rm-chg-buttons">
        <Button type="button" variant="outline" size="lg" onClick={onClose}>{t('chg.form.close')}</Button>
        <Button type="submit" size="lg" disabled={!options.data || problem !== null} loading={pending} aria-describedby={problem ? 'rm-chg-problem' : undefined}>
          {t('chg.form.review')}
        </Button>
      </div>
      <StudentConfirmDialog
        summary={confirming && options.data ? draftSummary(draft, options.data, t) : null}
        pending={pending}
        cancelLabel={t('rm.back')}
        onConfirm={() => options.data && onSend(changeBody(draft, options.data), () => setConfirming(false))}
        onCancel={() => setConfirming(false)}
      />
    </form>
  )
}
