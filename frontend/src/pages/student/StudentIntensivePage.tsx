import { BookOpen, CheckCircle2, Info, Snowflake, Sun } from 'lucide-react'
import { useState } from 'react'

import { useIntensiveEnrollment, useStudentIntensiveCourses } from '@/api/hooks/useStudentPortal'
import { EmptyState } from '@/components/shared/EmptyState'
import { PageHeader } from '@/components/shared/PageHeader'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Skeleton } from '@/components/ui/skeleton'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { CourseCard, type CourseAction } from '@/components/student/courses/CourseCard'
import { EnrollmentTicket } from '@/components/student/courses/EnrollmentTicket'
import { seasonTone } from '@/components/student/courses/course-season'
import { LimitSummary } from '@/components/student/intensive/LimitSummary'
import { Eyebrow } from '@/components/student/Eyebrow'
import { Sheet } from '@/components/student/Sheet'
import { StudentConfirmDialog } from '@/components/student/StudentConfirmDialog'
import { enrollmentConfirmSummary, enrollmentFeedback, type StudentCourse, type StudentEnrollment } from '@/lib/studentIntensive'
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
  const feedback = change.isSuccess && change.variables ? enrollmentFeedback(change.variables.action, t) : null

  const mine = (
    <section className="cc-section" aria-labelledby="cc-enrolled-title">
      <div className="cc-section-head">
        <h2 id="cc-enrolled-title" className="cc-section-title">{t('courses.mine')}</h2>
        <span className="cc-count" aria-label={t('courses.mineCount', { n: enrollments.length })}>{enrollments.length}</span>
      </div>
      {enrollments.length === 0
        ? <p className="cc-none">{t('courses.noneText')}</p>
        : <TicketGrid items={enrollments} onCancel={(item) => request(item, 'cancel')} />}
    </section>
  )
  const available = (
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
  )

  return (
    <div className="cc-page">
      {header}
      {change.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(change.error, t('courses.changeError'))}</AlertTitle></Alert>}
      {feedback && (
        // Enrolling only sends a request that Registro reviews: info, never the green «you are in».
        <Alert variant={feedback.tone} role="status">
          {feedback.tone === 'info' ? <Info aria-hidden="true" /> : <CheckCircle2 aria-hidden="true" />}<AlertTitle>{feedback.text}</AlertTitle>
        </Alert>
      )}

      <LimitSummary view={view.data} />

      {/* With nothing enrolled the courses to choose from come first: they are what the student came to see. */}
      {enrollments.length === 0 ? <>{available}{mine}</> : <>{mine}{available}</>}

      <StudentConfirmDialog
        summary={confirm ? enrollmentConfirmSummary(confirm.course, confirm.action, t) : null}
        pending={change.isPending}
        cancelLabel={t('dlg.cancel')}
        onConfirm={() => confirm && change.mutate({ courseId: confirm.course.id, action: confirm.action }, { onSettled: () => setConfirm(null) })}
        onCancel={() => setConfirm(null)}
      />
    </div>
  )
}
