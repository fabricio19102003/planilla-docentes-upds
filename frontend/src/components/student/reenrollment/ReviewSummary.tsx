import { useStudentT } from '@/i18n/student/useStudentLanguage'
import type { GroupOption } from '@/lib/reenrollmentState'
import type { StudentReenrollmentRequest } from '@/lib/studentReenrollmentTypes'
import { PlansCard, SubjectsCard } from './CompletedView'
import { completedView } from './reenrollment-view'

/**
 * What the student saved, read-only, while it cannot change: the main group, every subject with its group (or «Por asignar») and the
 * plans. It takes the place of the group list and the subject checkboxes, which cannot change in this state, and reuses the cards of the
 * final view.
 */
export function ReviewSummary({ request, mainGroups, title }: { request: StudentReenrollmentRequest; mainGroups: GroupOption[]; title?: string }) {
  const t = useStudentT()
  const view = completedView(request, mainGroups, t)
  return (
    <section className="rm-review-summary" aria-labelledby="rm-review-title">
      <h2 id="rm-review-title" className="rm-review-title">{title ?? t('rm.review.title')}</h2>
      <p className="rm-review-group">{t('rm.review.group', { group: view.group })}</p>
      <SubjectsCard view={view} withScheduleLink={false} />
      <PlansCard view={view} />
    </section>
  )
}
