import { useStudentT } from '@/i18n/student/useStudentLanguage'
import type { BlockedSubject } from '@/lib/reenrollmentState'
import { blockedRequirementText } from '../student-labels'

/** Subjects the student cannot take yet, each with the prerequisites still to approve (muted: nothing to choose here). */
export function BlockedSubjects({ subjects }: { subjects: BlockedSubject[] }) {
  const t = useStudentT()
  return (
    <ul className="space-y-1.5 text-sm text-muted-foreground" aria-label={t('blocked.label')}>
      {subjects.map((subject) => (
        <li key={subject.code}>
          <span className="font-medium">{subject.name}</span> <small>{subject.code} · {t('subject.semester', { n: subject.semester })}</small>
          <br />
          <span>{blockedRequirementText(subject, t)}</span>
        </li>
      ))}
    </ul>
  )
}
