import { CalendarClock, CalendarDays } from 'lucide-react'
import { Link } from 'react-router-dom'

import { Eyebrow, Sheet } from '@/components/student'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import type { GroupOption, ReenrollmentRequest } from '@/lib/reenrollmentState'
import { defaultChoice } from '@/lib/reenrollmentChoice'
import { ReceiptDownload } from './ReceiptDownload'
import { completedView } from './reenrollment-view'

/**
 * The final view of a completed request: the group, every subject with its group and schedule (or «Horario por asignar»)
 * and the way to the schedule. No group picker, payment call or total: there is nothing left to choose or pay here.
 */
export function CompletedView({ request, mainGroups }: { request: ReenrollmentRequest; mainGroups: GroupOption[] }) {
  const t = useStudentT()
  const view = completedView(request, mainGroups, t)
  return (
    <Sheet depth={2} padding="md" className="rm-done">
      <Eyebrow>{t('done.eyebrow')}</Eyebrow>
      <h2 className="rm-done-group">{t('done.group', { group: view.group })}</h2>
      <h3 className="rm-done-sub">{t('done.subjects')}</h3>
      <ul className="rm-done-list">
        {view.subjects.map((subject) => (
          <li key={`${subject.kind}-${subject.code ?? subject.name}`} className="rm-done-item">
            <div className="rm-done-id">
              <b>{subject.name}</b>
              <span>{[subject.code, t(`done.kind.${subject.kind}`), subject.group ?? t('done.unassigned')].filter(Boolean).join(' · ')}</span>
            </div>
            <p className="rm-done-sched"><CalendarClock aria-hidden="true" />{subject.schedule.join(' · ')}</p>
          </li>
        ))}
      </ul>
      <Link to="/estudiante/horario" className="rm-done-link"><CalendarDays aria-hidden="true" />{t('done.schedule')}</Link>
      <ReceiptDownload sent choice={defaultChoice(request.snapshot)} term={request.term_code} />
    </Sheet>
  )
}
