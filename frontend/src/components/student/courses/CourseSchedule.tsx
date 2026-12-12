import { CalendarRange, MapPin } from 'lucide-react'

import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { classDatesLabel, weeklySchedule, type StudentCourse } from '@/lib/studentIntensive'

/** Class dates («Clases del 5 al 30 de enero») and the weekly blocks (day, time, aula) of an intensive course. */
export function CourseSchedule({ course }: { course: Pick<StudentCourse, 'classes_start_on' | 'classes_end_on' | 'blocks'> }) {
  const t = useStudentT()
  const lines = weeklySchedule(course.blocks, t)
  return (
    <div className="ci-sched">
      <p className="ci-dates">
        <CalendarRange aria-hidden="true" />
        <span className="sp-sr-only">{t('ci.dates.sr')}</span>
        {classDatesLabel(course.classes_start_on, course.classes_end_on, t)}
      </p>
      {lines.length > 0 ? (
        <ul className="ci-blocks" aria-label={t('ci.sched.title')}>
          {lines.map((line) => (
            <li key={line.key} className="ci-block">
              <b className="ci-day">{line.day}</b>
              <span className="ci-time">{line.time}</span>
              <span className="ci-room"><MapPin aria-hidden="true" /><span className="sp-sr-only">{t('ci.sched.room')}</span>{line.room}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="ci-sched-tbd">{t('ci.sched.tbd')}</p>
      )}
    </div>
  )
}
