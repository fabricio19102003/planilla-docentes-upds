import { CalendarClock, History } from 'lucide-react'

import { useStudentT } from '@/i18n/student/useStudentLanguage'
import type { CurriculumItem, RequestItem } from '@/lib/reenrollmentState'
import { itemGroupText, itemScheduleText } from '../student-labels'

interface PendingSubjectProps {
  subject: CurriculumItem
  /** The request item once sent; its group stays empty until Registro assigns one. */
  item: RequestItem | undefined
}

function PendingSubject({ subject, item }: PendingSubjectProps) {
  const t = useStudentT()
  const assigned = Boolean(item?.group)
  return (
    <li className="rm-rec" data-on="">
      <div className="rm-rec-top">
        <span aria-hidden="true" className="rm-rec-tile"><History /></span>
        <div className="rm-rec-id">
          <h3>{subject.name}</h3>
          <p>{subject.code && <code>{subject.code}</code>}{subject.code && ' · '}{t('subject.semester', { n: subject.semester })}</p>
        </div>
        <span className="rm-pill" data-tone={assigned ? 'ok' : 'warn'}>
          <span aria-hidden="true" className="rm-pill-dot" />
          {item ? (assigned ? itemGroupText(item, t) : t('extra.pending')) : t('choice.pendingIncluded')}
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
  pending: CurriculumItem[]
  items: RequestItem[]
}

/**
 * The pendiente subjects: nothing is chosen here, they are included automatically. Registro enrolls them, assigns the group
 * and the schedule appears once it does (the schedule reads as pending until then).
 */
export function ExtraSubjects({ pending, items }: ExtraSubjectsProps) {
  const t = useStudentT()
  const itemOf = (subject: CurriculumItem) => items.find((item) => item.subject_code === subject.code)
  return (
    <div className="rm-extra">
      <h3 className="rm-extra-title">{t('extra.pendingTitle')} <span className="rm-pickset-count">{t('choice.pendingCount', { count: pending.length })}</span></h3>
      <p className="rm-extra-intro">{t('extra.intro')}</p>
      <ul className="rm-recs" aria-label={t('extra.pendingTitle')}>
        {pending.map((subject) => <PendingSubject key={subject.code ?? subject.name} subject={subject} item={itemOf(subject)} />)}
      </ul>
      <p className="rm-note">{t('rm.notePending')}</p>
    </div>
  )
}
