import { Check, Clock, MapPin, User } from 'lucide-react'
import type { CSSProperties } from 'react'

import { InfoTip, Sheet } from '@/components/student'
import { Badge } from '@/components/ui/badge'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { buildDayTimeline, clockLabel, type DayBlock } from '@/lib/studentDayTimeline'
import { boliviaClock, countdownLabel, type TodayClass } from '@/lib/studentHomeState'
import { intensiveTag, isIntensiveEntry } from '@/lib/studentIntensive'
import { seasonTone } from '../courses/course-season'
import { timeRange, type ScheduleEntry } from '@/lib/studentScheduleState'
import { activityName, sourceLabel, teacherName, termName } from '../student-labels'
import '@/styles/student/courses.css'
import '@/styles/student/schedule.css'

const NOW_STATE_NOTE = { before: 'day.before', after: 'today.done' } as const

function BlockBadge({ block, current }: { block: DayBlock<ScheduleEntry>; current: TodayClass | null }) {
  const t = useStudentT()
  if (current?.entry === block.entry) {
    return <Badge variant={current.state === 'in_progress' ? 'success' : 'info'} className="sp-day-badge">{countdownLabel(current, t)}</Badge>
  }
  if (block.status === 'done') return <Badge variant="outline" className="sp-day-badge"><Check aria-hidden="true" />{t('day.done')}</Badge>
  return null
}

function ClassBlock({ block, current }: { block: DayBlock<ScheduleEntry>; current: TodayClass | null }) {
  const t = useStudentT()
  const { entry } = block
  const intensive = isIntensiveEntry(entry)
  const source = intensive ? null : sourceLabel(entry.source, t)
  const roomName = entry.classroom.name || t('ci.sched.roomTbd')
  const teacher = teacherName(entry.teacher_name, t)
  const style = { '--sp-top': `${block.top}px`, '--sp-h': `${block.height}px`, '--sp-lane': block.lane, '--sp-lanes': block.lanes } as CSSProperties
  return (
    <li
      className="sp-day-block"
      data-tone={block.tone}
      data-status={block.status}
      aria-current={block.status === 'now' ? 'time' : undefined}
      style={style}
    >
      <p className="sp-day-block-top">
        <span className="sp-day-time"><Clock aria-hidden="true" />{timeRange(entry)}</span>
        <BlockBadge block={block} current={current} />
      </p>
      <h3 className="sp-day-title">{entry.subject_name}</h3>
      <p className="sp-day-sub">
        {intensive
          ? `${entry.subject_code} · ${termName(entry.term_code, t)}`
          : t('day.sub', { code: entry.subject_code, group: entry.group_code, activity: activityName(entry.activity_type, t) })}
        {intensive && <span className={`ci-tag ci-tag--${seasonTone(entry.term_code)}`}>{intensiveTag(entry.term_code, t)}</span>}
        {source && <Badge variant={source.variant} className="sp-day-badge">{source.label}</Badge>}
      </p>
      <p className="sp-day-meta">
        <InfoTip content={entry.classroom.code ? t('day.classroom', { name: roomName, code: entry.classroom.code }) : roomName} label={t('day.classroomLabel', { name: roomName })}>
          <button type="button" className="sp-day-chip"><MapPin aria-hidden="true" />{roomName}</button>
        </InfoTip>
        <InfoTip content={t('day.teacher', { name: teacher })} label={t('day.teacherLabel', { name: teacher })}>
          <button type="button" className="sp-day-chip"><User aria-hidden="true" />{teacher}</button>
        </InfoTip>
      </p>
    </li>
  )
}

interface DayTimelineProps {
  /** Heading of the day, e.g. "Hoy · Lunes". */
  label: string
  /** The classes of the day, already filtered and sorted. */
  entries: ScheduleEntry[]
  now: Date
  /** The class in progress or the next one, to say how long is left. */
  current: TodayClass | null
}

/** The Horario "Hoy" sheet: an hourly axis, one block per class placed by time and colored by subject, and a "now" line. */
export function DayTimeline({ label, entries, now, current }: DayTimelineProps) {
  const t = useStudentT()
  const timeline = buildDayTimeline(entries, boliviaClock(now).minutes)
  if (!timeline) return null
  const { blocks, ticks, now: position } = timeline
  const note = position && position.state !== 'within' ? t(NOW_STATE_NOTE[position.state]) : null
  return (
    <Sheet as="section" depth={2} padding="none" className="sp-day-sheet">
      <header className="sp-day-head">
        <h2 className="sp-title-2">{label}</h2>
        <p className="sp-day-summary">
          {t(blocks.length === 1 ? 'day.summary.one' : 'day.summary.other', { n: blocks.length, from: clockLabel(timeline.startMinutes), to: clockLabel(timeline.endMinutes) })}
          {note && <span className="sp-day-note">{note}</span>}
        </p>
      </header>
      <div className="sp-day" style={{ height: timeline.height }}>
        {ticks.map((tick) => (
          <div key={tick.minutes} aria-hidden="true" className="sp-day-tick" style={{ '--sp-top': `${tick.top}px` } as CSSProperties}>
            <span>{tick.label}</span>
          </div>
        ))}
        <ol className="sp-day-blocks">
          {blocks.map((block) => (
            <ClassBlock key={`${block.entry.source}-${block.entry.subject_code}-${block.entry.group_code}-${block.entry.start_time}-${block.entry.activity_type}`} block={block} current={current} />
          ))}
        </ol>
        {position?.top != null && (
          <div aria-hidden="true" className="sp-day-now" style={{ '--sp-top': `${position.top}px` } as CSSProperties}>
            <span>{t('day.now', { label: position.label })}</span>
          </div>
        )}
      </div>
    </Sheet>
  )
}
