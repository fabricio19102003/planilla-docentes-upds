import { ArrowRight, CalendarDays, CircleCheck, Clock, Hourglass, Info, TriangleAlert, UserRound, XCircle, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

import { Button } from '@/components/ui/button'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { formatDateInBolivia, getTodayInBolivia } from '@/lib/boliviaDates'
import { courseState, enrollmentNote, minimumView, type StudentCourse } from '@/lib/studentIntensive'
import { cn } from '@/lib/utils'
import { DisplayFigure } from '../DisplayFigure'
import type { Translate } from '@/i18n/student/core'
import { InfoTip } from '../InfoTip'
import { Meter } from '../Meter'
import { Sheet } from '../Sheet'
import { courseStatusLabel, priceNote, termName } from '../student-labels'
import { enrollBlockReason, seasonTone, seatsMeter, statusTone, type BlockReason, type StatusTone } from './course-season'
import { CourseMinimum } from './CourseMinimum'
import { CourseSchedule } from './CourseSchedule'

export type CourseAction = 'enroll' | 'cancel'

const STATUS_ICON: Record<StatusTone, LucideIcon> = {
  ok: CircleCheck, info: CalendarDays, warn: Hourglass, muted: XCircle, bad: XCircle,
}

const BLOCK_TEXT: Record<BlockReason, (course: StudentCourse, t: Translate, today: string) => string> = {
  full: (_course, t) => t('cc.full'),
  scheduled: (course, t, today) => enrollmentNote(course, today, t) ?? '',
  expired: (course, t) => t('cc.expired', { date: formatDateInBolivia(course.enrollment_ends_on) }),
  closed: (_course, t) => t('cc.closed'),
  // The server writes the reason in the student's language, naming what they already hold.
  limit: (course, t) => course.limit_reason || t('cc.limit'),
}

interface CourseCardProps {
  course: StudentCourse
  onAction: (course: StudentCourse, action: CourseAction) => void
  /** Season icon of the band (sun, snowflake or book). */
  seasonIcon: ReactNode
  /** Press feedback classes of the CTA buttons. */
  pressClass: string
}

/** One offered intensive course as an editorial sheet: season band, price figure, enrollment and class dates, weekly schedule, minimum, seats meter and its CTA. */
export function CourseCard({ course, onAction, seasonIcon, pressClass }: CourseCardProps) {
  const t = useStudentT()
  const today = getTodayInBolivia()
  const variant = courseState(course, today)
  const tone = statusTone(variant)
  const StatusIcon = STATUS_ICON[tone]
  const season = seasonTone(course.term_code)
  const seats = seatsMeter(course, t)
  const reason = enrollBlockReason(course, today)
  const minimum = minimumView(course, t)
  const reasonId = `course-${course.id}-reason`
  const hours = course.theory_hours + course.practice_hours
  const decimals = Number.isInteger(course.price.amount) ? 0 : 2

  return (
    <Sheet as="li" depth={2} padding="none" lift className={cn('cc-card', `cc-card--${season}`)}>
      <div className="cc-band">
        <span className="cc-band-term">{termName(course.term_code, t)}</span>
        <span aria-hidden="true" className="cc-band-icon">{seasonIcon}</span>
      </div>

      <div className="cc-body">
        <div className="grid gap-2">
          <h3 className="cc-name">{course.subject.name}</h3>
          <p className="cc-meta">
            <code className="cc-code">{course.subject.code}</code>
            <span className="cc-status" data-tone={tone}><StatusIcon aria-hidden="true" />{courseStatusLabel(variant, t)}</span>
          </p>
          <p className="cc-teacher"><UserRound aria-hidden="true" /><span className="sp-sr-only">{t('cc.teacher')}</span>{course.teacher_name}</p>
        </div>

        <div className="cc-price">
          <DisplayFigure value={course.price.amount} decimals={decimals} prefix="Bs" size="lg" />
          <div className="cc-price-note">
            <span>{priceNote(course.price.is_final, t)}</span>
            <InfoTip label={t('cc.priceTip')} content={t(course.price.is_final ? 'cc.priceFinal' : 'cc.priceEstimate')} />
          </div>
        </div>

        <p className="cc-chips">
          <span className="cc-chip">
            <CalendarDays aria-hidden="true" />
            <span className="sp-sr-only">{t('cc.enrollFrom')}</span>
            {formatDateInBolivia(course.enrollment_starts_on)}
            <span aria-hidden="true">–</span><span className="sp-sr-only">{t('cc.to')}</span>
            {formatDateInBolivia(course.enrollment_ends_on)}
          </span>
          {hours > 0 && (
            <span className="cc-chip"><Clock aria-hidden="true" /><span className="sp-sr-only">{t('cc.hours')}</span>{hours} h</span>
          )}
        </p>

        <CourseSchedule course={course} />
        {minimum && <CourseMinimum view={minimum} />}

        <div className="cc-seats">
          <Meter
            value={seats.value} max={seats.max} tone={seats.tone} segments={seats.max <= 40}
            label={t('cc.seatsLabel')} valueText={seats.valueText}
          />
          <p className="cc-seats-text">
            <span className={cn('cc-seats-count', seats.tone === 'bad' && 'cc-seats-count--none')}>{seats.label}</span>
            <span className="cc-seats-of">{t('cc.seatsOf', { n: course.capacity })}</span>
            {seats.few && <span className="cc-few"><TriangleAlert aria-hidden="true" />{t('cc.few')}</span>}
          </p>
        </div>

        <Button
          className={cn(pressClass, 'cc-cta group')} size="lg" disabled={reason !== null}
          aria-describedby={reason ? reasonId : undefined} onClick={() => onAction(course, 'enroll')}
        >
          {reason === 'full' ? t('cc.noSeats') : course.is_enrollment_open ? t('courses.enroll') : t('cc.notOpen')}
          {reason === null && <ArrowRight aria-hidden="true" className="cc-cta-arrow" />}
        </Button>
        {reason && <p id={reasonId} className="cc-reason"><Info aria-hidden="true" />{BLOCK_TEXT[reason](course, t, today)}</p>}
      </div>
    </Sheet>
  )
}
