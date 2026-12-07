import { Ban, CircleCheckBig, Hourglass, Send, TriangleAlert } from 'lucide-react'

import { Eyebrow, InfoTip, Sheet, Stepper, type StepperStep } from '@/components/student'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { formatDateInBolivia } from '@/lib/boliviaDates'
import type { ReenrollmentRequest, ReenrollmentWindow } from '@/lib/reenrollmentState'
import { requestFlow } from './reenrollment-view'

/** The request status as a pill (header action) with its tooltip: bigger and more readable than the old badge. */
export function StatusPill({ request }: { request: Pick<ReenrollmentRequest, 'status'> }) {
  const t = useStudentT()
  const flow = requestFlow(request.status, t)
  return (
    <span className="rm-status">
      <span className="rm-pill" data-tone={flow.tone}>
        <span aria-hidden="true" className="rm-pill-dot" />
        {flow.label}
      </span>
      <InfoTip content={flow.hint} label={t('flow.pillTip', { label: flow.label.toLowerCase() })} />
    </span>
  )
}

/** Where the request is: Enviada → En revisión (or Observada) → Realizada, on a raised sheet. */
export function StatusFlow({ request, window }: { request: ReenrollmentRequest; window: ReenrollmentWindow | null }) {
  const t = useStudentT()
  const flow = requestFlow(request.status, t)
  const notes: Array<string | undefined> = [
    formatDateInBolivia(request.submitted_at),
    request.status === 'observada' ? request.observation_label ?? undefined
      : request.status === 'pendiente' ? t('note.reviewing')
        : request.status === 'anulada' ? t('flow.noteCancelledBy') : t('flow.noteReviewed'),
    request.status === 'realizada' && request.handled_at ? formatDateInBolivia(request.handled_at) : window ? t('flow.until', { date: formatDateInBolivia(window.ends_on) }) : undefined,
  ]
  const icons = [Send, request.status === 'observada' ? TriangleAlert : request.status === 'anulada' ? Ban : Hourglass, CircleCheckBig]
  const steps: StepperStep[] = flow.steps.map((step, index) => ({ label: step.label, note: notes[index], icon: icons[index] }))
  return (
    <section className="rm-flow" data-tone={flow.tone} aria-label={t('flow.region')}>
      <Sheet depth={2} padding="md">
        <Eyebrow>{t('flow.region')}</Eyebrow>
        <Stepper steps={steps} current={flow.current} label={t('flow.stepperLabel')} className="rm-flow-steps" />
      </Sheet>
    </section>
  )
}
