import { CircleCheckBig } from 'lucide-react'

import { InfoTip } from '@/components/student'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import type { CurriculumItem } from '@/lib/reenrollmentState'
import type { Translate } from '@/i18n/student/core'

function tipFor(subject: CurriculumItem, t: Translate): string {
  const where = `${subject.code ? `${subject.code} · ` : ''}${t('subject.semester', { n: subject.semester })}`
  return t(subject.is_elective ? 'chips.tipElective' : 'chips.tipRegular', { where })
}

/** The regular subjects of the semester as chips (name + code); each one explains itself in a tip on hover, focus or tap. */
export function SubjectChips({ subjects }: { subjects: CurriculumItem[] }) {
  const t = useStudentT()
  return (
    <ul className="rm-chips" aria-label={t('chips.label')}>
      {subjects.map((subject) => (
        <li key={subject.code ?? subject.name}>
          <InfoTip content={tipFor(subject, t)} side="top">
            <button type="button" className="rm-chip">
              <CircleCheckBig aria-hidden="true" />
              {subject.name}
              {subject.code && <small>{subject.code}</small>}
            </button>
          </InfoTip>
        </li>
      ))}
    </ul>
  )
}
