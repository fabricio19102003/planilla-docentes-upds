import { BookOpen, CheckCircle2, ClipboardList, Snowflake, Sun } from 'lucide-react'
import { useState } from 'react'

import { useIntensiveEnrollment, useStudentIntensiveCourses } from '@/api/hooks/useStudentPortal'
import { ConfirmAlertDialog, type ConfirmAlertSummary } from '@/components/shared/ConfirmAlertDialog'
import { EmptyState } from '@/components/shared/EmptyState'
import { PageHeader } from '@/components/shared/PageHeader'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Skeleton } from '@/components/ui/skeleton'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import type { Translate } from '@/i18n/student/core'
import { CourseCard, type CourseAction } from '@/components/student/courses/CourseCard'
import { EnrollmentTicket } from '@/components/student/courses/EnrollmentTicket'
import { seasonTone } from '@/components/student/courses/course-season'
import { Eyebrow } from '@/components/student/Eyebrow'
import { Sheet } from '@/components/student/Sheet'
import { formatBs } from '@/lib/reenrollmentState'
import { priceLabel, termName } from '@/components/student/student-labels'
import { classDatesLabel, type StudentCourse, type StudentEnrollment } from '@/lib/studentIntensive'
import { apiErrorMessage } from '@/lib/userCredentials'
import '@/styles/student/courses.css'

type Action = CourseAction

const pressClass = 'active:scale-95 motion-reduce:active:scale-100'

// Terms are VER/2027 (summer) or INV/2027 (winter); anything else gets a book.
function SeasonIcon({ termCode }: { termCode: string }) {
  const season = seasonTone(termCode)
  if (season === 'summer') return <Sun />
  return season === 'winter' ? <Snowflake /> : <BookOpen />
}

function CourseGrid({ courses, onAction }: { courses: StudentCourse[]; onAction: (course: StudentCourse, action: Action) => void }) {
  return (
    <ul className="cc-grid">
      {courses.map((course) => (
        <CourseCard key={course.id} course={course} onAction={onAction}
          seasonIcon={<SeasonIcon termCode={course.term_code} />} pressClass={pressClass} />
      ))}
    </ul>
  )
}

function TicketGrid({ items, onCancel }: { items: StudentEnrollment[]; onCancel: (item: StudentEnrollment) => void }) {
  return (
    <ul className="cc-grid">
      {items.map((item) => (
        <EnrollmentTicket key={item.enrollment.id} item={item} onCancel={onCancel}
          seasonIcon={<SeasonIcon termCode={item.term_code} />} pressClass={pressClass} />
      ))}
    </ul>
  )
}

function CourseSkeleton() {
  return (
    <Sheet as="li" depth={2} padding="none" className="cc-card cc-card--skeleton cc-card--other">
      <div className="cc-skel-band" />
      <div className="cc-body">
        <div className="grid gap-2">
          <Skeleton className="h-8 w-4/5 rounded-lg" />
          <Skeleton className="h-4 w-1/2 rounded-md" />
        </div>
        <Skeleton className="h-14 w-40 rounded-lg" />
        <div className="flex flex-wrap gap-2">
          <Skeleton className="h-9 w-36 rounded-xl" />
          <Skeleton className="h-9 w-16 rounded-xl" />
        </div>
        <Skeleton className="h-3 w-full rounded-md" />
        <Skeleton className="h-11 w-full rounded-2xl" />
      </div>
    </Sheet>
  )
}

function summaryFor(course: StudentCourse, action: Action, t: Translate): ConfirmAlertSummary {
  const rows = [
    { label: t('courses.confirm.subject'), value: `${course.subject.code} · ${course.subject.name}` },
    { label: t('courses.confirm.term'), value: termName(course.term_code, t) },
    { label: t('courses.confirm.dates'), value: classDatesLabel(course.classes_start_on, course.classes_end_on, t) },
    { label: t('courses.confirm.price'), value: priceLabel(course.price, formatBs, t) },
  ]
  return action === 'enroll'
    ? {
      title: t('courses.enrollTitle'), confirmLabel: t('courses.enroll'), rows,
      consequence: t('courses.enrollConsequence'),
    }
    : {
      title: t('courses.cancelTitle'), confirmLabel: t('courses.cancelTitle'), tone: 'destructive', rows,
      consequence: t('courses.cancelConsequence'),
    }
}

export function StudentIntensivePage() {
  const t = useStudentT()
  const view = useStudentIntensiveCourses()
  const change = useIntensiveEnrollment()
  const [confirm, setConfirm] = useState<{ course: StudentCourse; action: Action } | null>(null)
  const request = (course: StudentCourse, action: Action) => { change.reset(); setConfirm({ course, action }) }

  const header = (
    <PageHeader as="h1" className="cc-head"
      breadcrumb={<Eyebrow icon={<Sun />}>{t('courses.eyebrow')}</Eyebrow>}
      title={t('nav.courses')}
      description={t('courses.lead')}
    />
  )
  if (view.isError) return <div className="cc-page">{header}<Alert variant="error" role="alert"><AlertTitle>{t('courses.loadError')}</AlertTitle></Alert></div>
  if (!view.data) {
    return (
      <div className="cc-page">
        {header}
        <div role="status" aria-label={t('courses.loading')}>
          <ul className="cc-grid">
            <CourseSkeleton />
            <CourseSkeleton />
          </ul>
        </div>
      </div>
    )
  }
  const { courses, enrollments } = view.data

  return (
    <div className="cc-page">
      {header}
      {change.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(change.error, t('courses.changeError'))}</AlertTitle></Alert>}
      {change.isSuccess && (
        <Alert variant="success" role="status">
          <CheckCircle2 aria-hidden="true" /><AlertTitle>{t(change.variables?.action === 'cancel' ? 'courses.cancelled' : 'courses.enrolledOk')}</AlertTitle>
        </Alert>
      )}

      <section className="cc-section" aria-labelledby="cc-enrolled-title">
        <div className="cc-section-head">
          <h2 id="cc-enrolled-title" className="cc-section-title">{t('courses.mine')}</h2>
          <span className="cc-count" aria-label={t('courses.mineCount', { n: enrollments.length })}>{enrollments.length}</span>
        </div>
        {enrollments.length === 0
          ? <div className="cc-empty"><EmptyState illustration="empty-inbox" icon={ClipboardList} className="py-8" title={t('courses.noneTitle')} description={t('courses.noneText')} /></div>
          : <TicketGrid items={enrollments} onCancel={(item) => request(item, 'cancel')} />}
      </section>

      <section className="cc-section" aria-labelledby="cc-available-title">
        <div className="cc-section-head">
          <h2 id="cc-available-title" className="cc-section-title">{t('courses.available')}</h2>
          <span className="cc-count" aria-label={t('courses.availableCount', { n: courses.length })}>{courses.length}</span>
          <p className="cc-section-note">{t('courses.availableNote')}</p>
        </div>
        {courses.length === 0
          ? <div className="cc-empty"><EmptyState illustration="empty-box" icon={BookOpen} className="py-8" title={t('courses.noAvailTitle')} description={t('courses.noAvailText')} /></div>
          : <CourseGrid courses={courses} onAction={request} />}
      </section>

      <ConfirmAlertDialog
        summary={confirm ? summaryFor(confirm.course, confirm.action, t) : null}
        pending={change.isPending}
        description={t('dlg.review')}
        cancelLabel={t('dlg.cancel')}
        onConfirm={() => confirm && change.mutate({ courseId: confirm.course.id, action: confirm.action }, { onSettled: () => setConfirm(null) })}
        onCancel={() => setConfirm(null)}
      />
    </div>
  )
}
