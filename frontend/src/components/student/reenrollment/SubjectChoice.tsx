import { Check, Info, TriangleAlert } from 'lucide-react'
import { useId } from 'react'

import { Meter } from '@/components/student'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { choiceCounts, defaultIsCapped, type ChoiceKind, type SubjectChoice as Choice } from '@/lib/reenrollmentChoice'
import type { CurriculumItem, Eligibility, RequestItem } from '@/lib/reenrollmentState'
import type { StudentEligibility } from '@/lib/studentReenrollmentTypes'
import { itemGroupText } from '../student-labels'
import { ExtraSubjects } from './ExtraSubjects'
import { RmSection } from './RmSection'
import { SubjectChips } from './SubjectChips'

type Offered = Pick<Eligibility, 'regular' | 'recursado' | 'pending'> & Pick<StudentEligibility, 'max_subjects'>

interface PickGroupProps {
  kind: ChoiceKind
  title: string
  subjects: CurriculumItem[]
  chosen: string[]
  /** «2 de 3 elegidas»: how many of the offered subjects of the group are checked. */
  count: { chosen: number; offered: number }
  disabled: boolean
  onToggle: (kind: ChoiceKind, code: string) => void
  /** The request items once sent: the group Registro assigned to a recursado subject. */
  items: RequestItem[]
  note?: string
}

/** One group of subjects as a fieldset of checkboxes with its count; a subject without a code goes with the group and cannot be unchecked. */
function PickGroup({ kind, title, subjects, chosen, count, disabled, onToggle, items, note }: PickGroupProps) {
  const t = useStudentT()
  const countId = useId()
  const coded = subjects.filter((subject): subject is CurriculumItem & { code: string } => subject.code !== null)
  const included = subjects.filter((subject) => subject.code === null)
  return (
    <fieldset className="rm-pickset" disabled={disabled}>
      <legend className="rm-pickset-title">
        {title}
        <span id={countId} className="rm-pickset-count">{t('choice.count', count)}</span>
      </legend>
      <ul className="rm-picklist">
        {coded.map((subject) => {
          const checked = chosen.includes(subject.code)
          const item = items.find((candidate) => candidate.subject_code === subject.code)
          return (
            <li key={subject.code}>
              <label className="rm-pick" data-checked={checked ? '' : undefined} data-locked={disabled ? '' : undefined}>
                <input type="checkbox" className="rm-pick-input" checked={checked} disabled={disabled} aria-describedby={countId}
                  onChange={() => onToggle(kind, subject.code)} />
                <span aria-hidden="true" className="rm-pick-box"><Check /></span>
                <span className="rm-pick-text">
                  <b>{subject.name}</b>
                  <small><code>{subject.code}</code> · {t('subject.semester', { n: subject.semester })}</small>
                </span>
                <span className="rm-pick-tag">{item ? itemGroupText(item, t) : kind === 'regular' ? t('choice.withGroup') : ''}</span>
              </label>
            </li>
          )
        })}
      </ul>
      {included.length > 0 && <SubjectChips subjects={included} />}
      {note && <p className="rm-note"><Info aria-hidden="true" />{note}</p>}
    </fieldset>
  )
}

/** «7 de 10 materias» with what is left: pendientes and the subjects checked count, and the order the default choice follows when it has to drop some. */
function SubjectLimit({ choice, shown, locked }: { choice: Choice; shown: Offered; locked: boolean }) {
  const t = useStudentT()
  const { total, max, remaining } = choiceCounts(choice, shown)
  const tone = total > max ? 'bad' : remaining === 0 ? 'warn' : 'ok'
  const text = t('choice.limit', { total, max })
  return (
    <div className="rm-limit" data-tone={tone}>
      <p className="rm-limit-head">
        <b>{text}</b>
        <span>{remaining === 0 ? t('choice.limitFull', { max }) : t(remaining === 1 ? 'choice.limitLeft.one' : 'choice.limitLeft.other', { n: remaining })}</span>
      </p>
      <Meter value={Math.min(total, max)} max={max} segments label={text} tone={tone} valueText={text} />
      {!locked && defaultIsCapped(shown) && <p className="rm-note"><Info aria-hidden="true" />{t('choice.limitOrder', { max })}</p>}
    </div>
  )
}

interface SubjectChoiceProps {
  disabled: boolean
  shown: Offered
  choice: Choice
  targetSemester: number | null
  items: RequestItem[]
  /** Why nothing can be sent yet (no subject checked, over the limit); said under the groups. */
  problem: string | null
  /** Why the last check was refused (it would go over the limit); said under the groups too. */
  notice?: string | null
  onToggle: (kind: ChoiceKind, code: string) => void
}

/**
 * The subjects of the semester the student takes: the regular ones of the target semester and the recursado ones as
 * checkboxes (all checked at first), the pendientes included automatically. The blocked ones are listed apart by the page.
 * Read-only while Registro reviews the request.
 */
export function SubjectChoice({ disabled, shown, choice, targetSemester, items, problem, notice = null, onToggle }: SubjectChoiceProps) {
  const t = useStudentT()
  const counts = choiceCounts(choice, shown)
  const nothing = shown.regular.length + shown.recursado.length + shown.pending.length === 0
  return (
    <RmSection id="rm-subjects" title={t('choice.title')} description={t(disabled ? 'choice.descLocked' : 'choice.desc')}>
      <div className="rm-picks" data-locked={disabled ? '' : undefined}>
        {!nothing && <SubjectLimit choice={choice} shown={shown} locked={disabled} />}
        {shown.regular.length > 0 && (
          <PickGroup kind="regular" title={t('choice.regularGroup', { n: targetSemester ?? '' })} subjects={shown.regular}
            chosen={choice.regular} count={counts.regular} disabled={disabled} onToggle={onToggle} items={items} />
        )}
        {shown.recursado.length > 0 && (
          <PickGroup kind="recursado" title={t('extra.recursadoTitle')} subjects={shown.recursado}
            chosen={choice.recursado} count={counts.recursado} disabled={disabled} onToggle={onToggle} items={items} note={t('rm.noteRecursado')} />
        )}
        {shown.pending.length > 0 && <ExtraSubjects pending={shown.pending} items={items} />}
        {nothing && <p className="rm-note"><Info aria-hidden="true" />{t('choice.noneOffered')}</p>}
      </div>
      {!disabled && (problem ?? notice) && (
        <p className="rm-pick-problem" role="alert"><TriangleAlert aria-hidden="true" />{problem ?? notice}</p>
      )}
    </RmSection>
  )
}
