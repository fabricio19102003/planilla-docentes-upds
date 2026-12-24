import { CircleCheck, FileText, ListChecks, Send, TriangleAlert, Wallet } from 'lucide-react'

import type { StudentReenrollment } from '@/api/hooks/useStudentPortal'
import { Stepper, type StepperStep } from '@/components/student'
import { enablementSteps, type SubmissionLike } from '@/components/student/reenrollment/reenrollment-view'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { formatDateInBolivia } from '@/lib/boliviaDates'

const ICONS = { documento: FileText, eleccion: ListChecks, pago: Wallet, solicitud: Send } as const

/** Documento → Elección → Pago → Solicitud, the same steps and states as the Rematrícula page; a problem is an alert. */
export function RequestStepper({ view, submissions }: { view: StudentReenrollment; submissions?: SubmissionLike[] }) {
  const t = useStudentT()
  const { window } = view
  const enablement = enablementSteps(
    { ...view, windowEnds: window?.is_open ? formatDateInBolivia(window.ends_on) : undefined }, submissions, t,
  )
  // The current step, else the first one not done (a closed window); past the last one when everything is done.
  const at = enablement.current
    ? enablement.steps.findIndex((step) => step.key === enablement.current)
    : enablement.steps.findIndex((step) => step.state !== 'done')
  const alert = enablement.steps.some((step) => step.tone)
  const steps: StepperStep[] = enablement.steps.map((step) => ({
    label: step.label,
    note: step.status,
    icon: step.tone ? TriangleAlert : step.state === 'done' ? CircleCheck : ICONS[step.key],
  }))

  return (
    <div className="sph-stepper" data-alert={alert ? 'true' : undefined}>
      <Stepper steps={steps} current={at === -1 ? steps.length : at} inverse label={t('stepper.label')} />
    </div>
  )
}
