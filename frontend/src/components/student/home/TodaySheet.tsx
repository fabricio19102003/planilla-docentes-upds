import { CalendarCheck, CalendarClock, Clock, MapPin, UserRound } from 'lucide-react'

import { useStudentSchedule } from '@/api/hooks/useStudentPortal'
import { Eyebrow, InfoTip, Meter, Sheet } from '@/components/student'
import { Skeleton } from '@/components/ui/skeleton'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { countdownLabel, nextClassToday, showTodaySheet } from '@/lib/studentHomeState'
import { teacherName } from '../student-labels'
import { useNow } from '../use-now'
import { classProgress, countdownParts } from './home-state'
import { LinkButton } from './LinkButton'

/** "Hoy" ink sheet: the next class as a countdown figure, its room and teacher, and the rest of the day. */
export function TodaySheet() {
  const t = useStudentT()
  const schedule = useStudentSchedule()
  const now = useNow()
  const view = schedule.data
  const today = view ? nextClassToday(view.entries, now) : null
  const next = today?.next
  // A weekly block of an intensive course may not have an aula yet.
  const roomName = (classroom: { name: string }) => classroom.name || t('ci.sched.roomTbd')
  const parts = next ? countdownParts(next, t) : null
  const teacher = next ? teacherName(next.entry.teacher_name, t) : ''
  // Without a published schedule (e.g. during re-enrollment) the card has nothing to say: Home hides it.
  if (!showTodaySheet(view)) return null

  return (
    <section aria-labelledby="sph-hoy">
      <Sheet depth={3} padding="md" className="sph-today">
        <Eyebrow>
          <span id="sph-hoy">{t('today.eyebrow')}</span>
        </Eyebrow>
        {schedule.isError && (
          <div className="sph-state">
            <span aria-hidden="true" className="sph-state-icon"><CalendarClock /></span>
            <p>{t('today.loadError')}</p>
          </div>
        )}
        {!schedule.isError && !view && (
          <div role="status" aria-label={t('today.loading')} className="sph-today-skel">
            <Skeleton className="sph-skel-big" />
            <Skeleton className="sph-skel-line" />
            <Skeleton className="sph-skel-line sph-skel-line--short" />
          </div>
        )}
        {next && parts && (
          <>
            <p className="sph-countdown" aria-label={countdownLabel(next, t)}>
              <span aria-hidden="true" className="sp-figure sph-countdown-figure" data-size="xl">{parts.value}</span>
              <span aria-hidden="true" className="sph-countdown-unit">{parts.unit}</span>
              <span className="sph-countdown-caption">{countdownLabel(next, t)} · {parts.caption}</span>
            </p>
            <h3 className="sph-today-title">{next.entry.subject_name}</h3>
            <div className="sph-meta">
              <span className="sph-meta-item"><Clock aria-hidden="true" /><time>{next.entry.start_time}</time> – <time>{next.entry.end_time}</time></span>
              <InfoTip content={next.entry.classroom.code ? t('today.classroom', { name: roomName(next.entry.classroom), code: next.entry.classroom.code }) : roomName(next.entry.classroom)}>
                <span className="sph-meta-item" tabIndex={0}><MapPin aria-hidden="true" />{roomName(next.entry.classroom)}</span>
              </InfoTip>
              <InfoTip content={t('today.teacher', { name: teacher })}>
                <span className="sph-meta-item" tabIndex={0}><UserRound aria-hidden="true" />{teacher}</span>
              </InfoTip>
            </div>
            {next.state === 'in_progress' && (
              <div className="sph-prog">
                <Meter value={classProgress(next)} label={t('today.progress')} valueText={t('today.progressText', { percent: classProgress(next) })} />
                <small><span>{t('today.started', { time: next.entry.start_time })}</span><span>{t('today.ends', { time: next.entry.end_time })}</span></small>
              </div>
            )}
            {today.later.length > 0 && (
              <ol className="sph-later" aria-label={t('today.later')}>
                {today.later.map((entry) => (
                  <li key={`${entry.subject_code}-${entry.group_code}-${entry.start_time}`}>
                    <time>{entry.start_time}</time>
                    <span>{entry.subject_name} · {roomName(entry.classroom)}</span>
                  </li>
                ))}
              </ol>
            )}
          </>
        )}
        {view && !next && (
          <div className="sph-state">
            <span aria-hidden="true" className="sph-state-icon"><CalendarCheck /></span>
            <p>
              {today?.total ? t('today.done') : view.entries.length === 0 && view.status.message ? view.status.message : t('schedule.emptyToday')}
            </p>
          </div>
        )}
        <LinkButton to="/estudiante/horario" variant="light">{t('today.viewSchedule')}</LinkButton>
      </Sheet>
    </section>
  )
}
