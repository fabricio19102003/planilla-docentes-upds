import { CalendarClock, History, Repeat } from 'lucide-react'

import { useStudentT } from '@/i18n/student/useStudentLanguage'
import type { CurriculumItem, RequestItem } from '@/lib/reenrollmentState'
import { itemGroupText, itemScheduleText } from '../student-labels'

interface ExtraSubjectProps {
  subject: CurriculumItem
  kind: 'recursado' | 'pendiente'
  /** The request item once sent; its group stays empty until Registro assigns one. */
  item: RequestItem | undefined
}

function ExtraSubject({ subject, kind, item }: ExtraSubjectProps) {
  const t = useStudentT()
  const Icon = kind === 'recursado' ? Repeat : History
  const assigned = Boolean(item?.group)
  return (
    <li className="rm-rec" data-on="">
      <div className="rm-rec-top">
        <span aria-hidden="true" className="rm-rec-tile"><Icon /></span>
        <div className="rm-rec-id">
          <h3>{subject.name}</h3>
          <p>{subject.code && <code>{subject.code}</code>}{subject.code && ' · '}{t('subject.semester', { n: subject.semester })}</p>
        </div>
        <span className="rm-pill" data-tone={assigned ? 'ok' : 'warn'}>
          <span aria-hidden="true" className="rm-pill-dot" />
          {item ? (assigned ? itemGroupText(item, t) : t('extra.pending')) : t('extra.registroEnrolls')}
        </span>
      </div>
      <p className="rm-rec-sched">
        <CalendarClock aria-hidden="true" />
        {item ? itemScheduleText(item, t).join(' · ') : t('item.scheduleTbd')}
      </p>
    </li>
  )
}

interface ExtraSubjectsProps {
  recursado: CurriculumItem[]
  pending: CurriculumItem[]
  items: RequestItem[]
}

/**
 * The recursado and pendiente subjects the student takes besides their semester. Nothing is chosen here: Registro
 * enrolls them, assigns the group and the schedule appears once it does (the schedule reads as pending until then).
 */
export function ExtraSubjects({ recursado, pending, items }: ExtraSubjectsProps) {
  const t = useStudentT()
  const itemOf = (subject: CurriculumItem) => items.find((item) => item.subject_code === subject.code)
  return (
    <div className="rm-extra">
      <p className="rm-extra-intro">
        {t('extra.intro')}
      </p>
      {recursado.length > 0 && (
        <>
          <h3 className="rm-extra-title">{t('extra.recursadoTitle')}</h3>
          <ul className="rm-recs" aria-label={t('extra.recursadoTitle')}>
            {recursado.map((subject) => <ExtraSubject key={subject.code ?? subject.name} subject={subject} kind="recursado" item={itemOf(subject)} />)}
          </ul>
        </>
      )}
      {pending.length > 0 && (
        <>
          <h3 className="rm-extra-title">{t('extra.pendingTitle')}</h3>
          <ul className="rm-recs" aria-label={t('extra.pendingTitle')}>
            {pending.map((subject) => <ExtraSubject key={subject.code ?? subject.name} subject={subject} kind="pendiente" item={itemOf(subject)} />)}
          </ul>
        </>
      )}
    </div>
  )
}
