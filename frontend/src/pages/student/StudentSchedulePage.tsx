import { CalendarDays, CalendarX, Clock, Flag, MapPin, Sun, User } from 'lucide-react'
import { useState } from 'react'

import { useStudentSchedule } from '@/api/hooks/useStudentPortal'
import { EmptyState } from '@/components/shared/EmptyState'
import { PageHeader } from '@/components/shared/PageHeader'
import { GlassStage, GlassSwitch, Sheet, type GlassSwitchOption } from '@/components/student'
import { Eyebrow } from '@/components/student/Eyebrow'
import { DayTimeline } from '@/components/student/schedule/DayTimeline'
import { useNow } from '@/components/student/use-now'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { seasonTone } from '@/components/student/courses/course-season'
import { intensiveTag, isIntensiveEntry } from '@/lib/studentIntensive'
import { toneIndex } from '@/lib/studentDayTimeline'
import { nextClassToday } from '@/lib/studentHomeState'
import { timeRange, type ScheduleDay, type ScheduleEntry, type StudentScheduleView } from '@/lib/studentScheduleState'
import { activityName, sourceLabel, teacherName, termName, upcomingText, weekdayTitle } from '@/components/student/student-labels'
import { defaultScheduleMode, scheduleViewDays, type ScheduleViewMode } from '@/lib/studentScheduleView'
import '@/styles/student/courses.css'
import '@/styles/student/schedule.css'

function EntryRow({ entry }: { entry: ScheduleEntry }) {
  const t = useStudentT()
  const intensive = isIntensiveEntry(entry)
  const badge = intensive ? null : sourceLabel(entry.source, t)
  return (
    <li className="sp-sched-row sp-week-row grid gap-2 p-4 text-sm sm:grid-cols-[9rem_1fr] sm:gap-4" data-tone={toneIndex(entry.subject_code)}>
      <p className="flex items-center gap-2 font-medium tabular-nums">
        <span aria-hidden="true" className="sp-week-chip"><Clock className="size-3.5" /></span>
        {timeRange(entry)}
      </p>
      <div className="min-w-0 space-y-1.5">
        <p className="sp-week-title flex flex-wrap items-center gap-2">
          {entry.subject_name}
          <span className="text-xs font-normal text-muted-foreground">{entry.subject_code}</span>
          {badge && <Badge variant={badge.variant} size="sm">{badge.label}</Badge>}
          {intensive && <span className={`ci-tag ci-tag--${seasonTone(entry.term_code)}`}>{intensiveTag(entry.term_code, t)}</span>}
        </p>
        <p className="text-muted-foreground">
          {intensive
            ? termName(entry.term_code, t)
            : t('sched.entryGroup', { code: entry.group_code, activity: activityName(entry.activity_type, t) })}
        </p>
        <p className="flex flex-wrap gap-x-4 gap-y-1.5 text-muted-foreground">
          <span className="inline-flex items-center gap-2">
            <span aria-hidden="true" className="sp-week-chip"><MapPin className="size-3.5" /></span>{entry.classroom.name || t('ci.sched.roomTbd')}
          </span>
          <span className="inline-flex items-center gap-2">
            <span aria-hidden="true" className="sp-week-chip"><User className="size-3.5" /></span>{teacherName(entry.teacher_name, t)}
          </span>
        </p>
      </div>
    </li>
  )
}

export function StudentSchedulePage() {
  const t = useStudentT()
  const view = useStudentSchedule()

  return (
    <>
      <PageHeader as="h1" className="sp-sched-head"
        breadcrumb={<Eyebrow icon={<CalendarDays />}>{t('sched.eyebrow')}</Eyebrow>}
        title={t('nav.schedule')}
        description={t('sched.lead')}
      />
      {view.isError && <Alert variant="error" role="alert"><AlertTitle>{t('today.loadError')}</AlertTitle></Alert>}
      {!view.isError && !view.data && (
        <div role="status" aria-label={t('sched.loading')} className="space-y-4">
          <Skeleton className="h-40 w-full rounded-xl" />
          <Skeleton className="h-40 w-full rounded-xl" />
        </div>
      )}
      {view.data && <ScheduleContent view={view.data} />}
    </>
  )
}

const PANEL_ID = 'schedule-panel'

/** The days of a view with their headings in the student's language («Hoy · Lunes» in Hoy, «Lunes» otherwise). */
function localizedDays(days: ScheduleDay[], mode: ScheduleViewMode, t: ReturnType<typeof useStudentT>): ScheduleDay[] {
  return days.map((day) => {
    const name = weekdayTitle(day.weekday, t)
    return { ...day, label: mode === 'today' ? t('sched.today', { day: name }) : name }
  })
}

function ScheduleContent({ view }: { view: StudentScheduleView }) {
  const t = useStudentT()
  const { entries, unscheduled } = view
  const modeOptions: GlassSwitchOption<ScheduleViewMode>[] = [
    { value: 'today', label: t('sched.mode.today'), icon: Sun, controls: PANEL_ID },
    { value: 'week', label: t('sched.mode.week'), icon: CalendarDays, controls: PANEL_ID },
    { value: 'upcoming', label: t('sched.mode.upcoming'), icon: Flag, controls: PANEL_ID },
  ]
  const now = useNow()
  const [mode, setMode] = useState<ScheduleViewMode>(() => defaultScheduleMode(entries, new Date()))
  const days = localizedDays(scheduleViewDays(entries, mode, now), mode, t)
  // Server text (the status message) is shown as received; the fixed messages come from the dictionary.
  const emptyKey = mode === 'today' ? 'schedule.emptyToday' : mode === 'week' ? 'schedule.emptyWeek' : 'schedule.emptyUpcoming'
  const weekEmpty = view.entries.length === 0 ? (view.status.message ?? (unscheduled.length ? null : t(emptyKey))) : null
  const message = days.length === 0 ? (mode === 'week' ? weekEmpty : t(emptyKey)) : null
  const upcoming = upcomingText(entries, t)
  // In Hoy the class in progress (or the next one) says how long is left, in its block.
  const current = mode === 'today' ? nextClassToday(entries, now).next : null

  return (
    <>
      <GlassStage wallpaper="aurora" className="sp-switch-stage">
        <GlassSwitch id="schedule" label={t('sched.view')} options={modeOptions} value={mode} onChange={setMode} />
      </GlassStage>
      {upcoming && (
        <Alert variant="info" role="status">
          <AlertTitle>{upcoming}</AlertTitle>
          <AlertDescription>{t('sched.upcomingDesc')}</AlertDescription>
        </Alert>
      )}
      <div id={PANEL_ID} role="tabpanel" aria-labelledby={`schedule-${mode}`} className="space-y-6">
        {message && <EmptyState illustration="empty-calendar" icon={CalendarX} title={t('sched.emptyTitle')} description={message} />}
        {mode === 'today' && days.map((day) => (
          <DayTimeline key={day.weekday} label={day.label} entries={day.entries} now={now} current={current} />
        ))}
        {mode !== 'today' && days.map((day) => (
          <Sheet key={day.weekday} as="section" depth={2} padding="none" className="sp-week-sheet">
            <h2 className="sp-title-2 sp-week-head">{day.label}</h2>
            <ul className="sp-week-list">
              {day.entries.map((entry) => (
                <EntryRow key={`${entry.source}-${entry.subject_code}-${entry.group_code}-${entry.weekday}-${entry.start_time}-${entry.activity_type}`}
                  entry={entry} />
              ))}
            </ul>
          </Sheet>
        ))}
        {mode === 'week' && unscheduled.length > 0 && (
          <Sheet as="section" depth={2} padding="none" className="sp-week-sheet">
            <h2 className="sp-title-2 sp-week-head">{t('sched.unscheduledTitle')}</h2>
            <ul className="sp-week-list">
              {unscheduled.map((course) => (
                <li key={`${course.term_code}-${course.subject_code}`} className="sp-week-row p-4 text-sm" data-tone={toneIndex(course.subject_code)}>
                  <p className="sp-week-title flex flex-wrap items-center gap-2">
                    {course.subject_name}
                    <span className="text-xs font-normal text-muted-foreground">{course.subject_code}</span>
                    <span className={`ci-tag ci-tag--${seasonTone(course.term_code)}`}>{intensiveTag(course.term_code, t)}</span>
                  </p>
                  <p className="text-muted-foreground">{t('sched.unscheduledNote', { term: termName(course.term_code, t) })}</p>
                </li>
              ))}
            </ul>
          </Sheet>
        )}
      </div>
    </>
  )
}
