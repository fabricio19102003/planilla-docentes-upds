import { ArrowRight, CalendarDays, CircleCheck, Clock, Hourglass, Info, UserRound, Wallet, XCircle, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'

import { Button } from '@/components/ui/button'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { formatDateInBolivia, getTodayInBolivia } from '@/lib/boliviaDates'
import { DOCUMENT_PATH, courseState, enrollmentNote, openingView, type StudentCourse } from '@/lib/studentIntensive'
import { cn } from '@/lib/utils'
import { DisplayFigure } from '../DisplayFigure'
import type { Translate } from '@/i18n/student/core'
import { Sheet } from '../Sheet'
import { courseStatusLabel, termName } from '../student-labels'
import { enrollBlockReason, seasonTone, statusTone, type BlockReason, type StatusTone } from './course-season'
import { CourseOpening } from './CourseMinimum'
import { CourseSchedule } from './CourseSchedule'

export type CourseAction = 'enroll' | 'cancel'

const STATUS_ICON: Record<StatusTone, LucideIcon> = {
  ok: CircleCheck, info: CalendarDays, warn: Hourglass, muted: XCircle, bad: XCircle,
}

const BLOCK_TEXT: Record<BlockReason, (course: StudentCourse, t: Translate, today: string) => string> = {
  scheduled: (course, t, today) => enrollmentNote(course, today, t) ?? '',
  expired: (course, t) => t('cc.expired', { date: formatDateInBolivia(course.enrollment_ends_on) }),
  closed: (_course, t) => t('cc.closed'),
  // The server writes the reason in the student's language, naming what they already hold.
  limit: (course, t) => course.limit_reason || t('cc.limit'),
  document: (_course, t) => t('cc.needDocument'),
}

interface CourseCardProps {
  course: StudentCourse
  /** Where the identity document of the student stands; the request needs it uploaded. */
  documentStatus?: string
  onAction: (course: StudentCourse, action: CourseAction) => void
  /** Season icon of the band (sun, snowflake or book). */
  seasonIcon: ReactNode
  /** Press feedback classes of the CTA buttons. */
  pressClass: string
}

/** One offered intensive course as an editorial sheet: season band, fixed price, dates, weekly schedule, what is missing to open it and its CTA. */
export function CourseCard({ course, documentStatus, onAction, seasonIcon, pressClass }: CourseCardProps) {
  const t = useStudentT()
  const today = getTodayInBolivia()
  const variant = courseState(course, today)
  const tone = statusTone(variant)
  const StatusIcon = STATUS_ICON[tone]
  const season = seasonTone(course.term_code)
  const opening = openingView(course, t)
  const reason = enrollBlockReason(course, today, documentStatus)
  const reasonId = `course-${course.id}-reason`
  const hours = course.theory_hours + course.practice_hours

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
          <DisplayFigure value={course.price} decimals={Number.isInteger(course.price) ? 0 : 2} prefix="Bs" size="lg" />
          <span className="cc-price-note">{t('cc.perSubject')}</span>
        </div>

        <p className="cc-chips">
          <span className="cc-chip">
            <CalendarDays aria-hidden="true" />
            <span className="sp-sr-only">{t('cc.enrollFrom')}</span>
            {formatDateInBolivia(course.enrollment_starts_on)}
            <span aria-hidden="true">–</span><span className="sp-sr-only">{t('cc.to')}</span>
            {formatDateInBolivia(course.enrollment_ends_on)}
          </span>
          {course.payment_ends_on && (
            <span className="cc-chip"><Wallet aria-hidden="true" />{t('cc.payUntil', { date: formatDateInBolivia(course.payment_ends_on) })}</span>
          )}
          {hours > 0 && (
            <span className="cc-chip"><Clock aria-hidden="true" /><span className="sp-sr-only">{t('cc.hours')}</span>{hours} h</span>
          )}
        </p>

        <CourseSchedule course={course} />
        {opening && <CourseOpening view={opening} />}

        <Button
          className={cn(pressClass, 'cc-cta group')} size="lg" disabled={reason !== null}
          aria-describedby={reason ? reasonId : undefined} onClick={() => onAction(course, 'enroll')}
        >
          {reason === 'scheduled' || reason === 'expired' || reason === 'closed' ? t('cc.notOpen') : t('courses.enroll')}
          {reason === null && <ArrowRight aria-hidden="true" className="cc-cta-arrow" />}
        </Button>
        {reason && <p id={reasonId} className="cc-reason"><Info aria-hidden="true" />{BLOCK_TEXT[reason](course, t, today)}</p>}
        {reason === 'document' && <Link to={DOCUMENT_PATH} className="cc-doc-link">{t('courses.uploadDocument')}<ArrowRight aria-hidden="true" /></Link>}
      </div>
    </Sheet>
  )
}
