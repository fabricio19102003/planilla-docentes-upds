import { CircleCheck, Users } from 'lucide-react'

import { useStudentT } from '@/i18n/student/useStudentLanguage'
import type { OpeningView } from '@/lib/studentIntensive'
import { Meter } from '../Meter'

/** «Faltan N inscritos para abrir el curso», «Mínimo alcanzado» or «Curso confirmado», with the paid enrollments against the needed ones. */
export function CourseOpening({ view }: { view: OpeningView }) {
  const t = useStudentT()
  return (
    <div className="ci-open" data-confirmed={view.confirmed}>
      <p className="ci-open-text">{view.confirmed ? <CircleCheck aria-hidden="true" /> : <Users aria-hidden="true" />}{view.text}</p>
      <Meter value={view.value} max={view.max} segments={view.max <= 40} tone={view.confirmed ? 'ok' : 'default'}
        label={t('cc.openingLabel')} valueText={view.text} />
    </div>
  )
}
