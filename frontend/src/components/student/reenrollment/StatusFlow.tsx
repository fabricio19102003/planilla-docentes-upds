import { Ban, CircleCheckBig, Hourglass, Send, TriangleAlert } from 'lucide-react'

import { Stepper, type StepperStep } from '@/components/student'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { formatDateInBolivia } from '@/lib/boliviaDates'
import type { ReenrollmentRequest, ReenrollmentWindow } from '@/lib/reenrollmentState'
import { requestFlow } from './reenrollment-view'

/** The compact status line inside the status block: Enviada → En revisión (or Observada) → Realizada. */
export function StatusFlow({ request, window }: { request: ReenrollmentRequest; window: ReenrollmentWindow | null }) {
  const t = useStudentT()
  const flow = requestFlow(request.status, t)
  const notes: Array<string | undefined> = [
    formatDateInBolivia(request.submitted_at),
    // «Otro» names nothing: the note says Registro left one.
    request.status === 'observada' ? (request.observation_reason === 'otro' ? t('note.hasObservation') : request.observation_label ?? undefined)
      : request.status === 'pendiente' ? t('note.reviewing')
        : request.status === 'anulada' ? t('flow.noteCancelledBy') : t('flow.noteReviewed'),
    request.status === 'realizada' && request.handled_at ? formatDateInBolivia(request.handled_at) : window ? t('flow.until', { date: formatDateInBolivia(window.ends_on) }) : undefined,
  ]
  const icons = [Send, request.status === 'observada' ? TriangleAlert : request.status === 'anulada' ? Ban : Hourglass, CircleCheckBig]
  const steps: StepperStep[] = flow.steps.map((step, index) => ({ label: step.label, note: notes[index], icon: icons[index] }))
  return (
    <section className="rm-flow" data-tone={flow.tone} aria-label={t('flow.region')}>
      <Stepper steps={steps} current={flow.current} label={t('flow.stepperLabel')} className="rm-flow-steps" />
    </section>
  )
}
