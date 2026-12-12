import { Ban, CircleCheckBig, ExternalLink, Hourglass, Send, TriangleAlert, UserRound, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

import { Button } from '@/components/ui/button'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { formatDateInBolivia } from '@/lib/boliviaDates'
import { minimumView, paymentView, ticketView, type StudentEnrollment } from '@/lib/studentIntensive'
import { PAYMENTS_URL } from '@/lib/studentPortalState'
import { cn } from '@/lib/utils'
import { Sheet } from '../Sheet'
import { Stepper, type StepperStep } from '../Stepper'
import { termName } from '../student-labels'
import type { RequestStatusIcon, RequestStatusTone } from '../status'
import { CourseMinimum } from './CourseMinimum'
import { CourseSchedule } from './CourseSchedule'
import { seasonTone } from './course-season'
import '@/styles/student/courses.css'
import '@/styles/student/gates.css'

const STATUS_ICON: Record<RequestStatusIcon, LucideIcon> = { hourglass: Hourglass, check: CircleCheckBig, alert: TriangleAlert, ban: Ban }
// Same tones as the re-enrollment pill; `.cc-status` calls the neutral one «muted».
const PILL_TONE: Record<RequestStatusTone, string> = { warn: 'warn', ok: 'ok', bad: 'bad', neutral: 'muted' }
const STEP_ICONS: LucideIcon[] = [Send, Hourglass, CircleCheckBig]

interface EnrollmentTicketProps {
  item: StudentEnrollment
  onCancel: (item: StudentEnrollment) => void
  /** Season icon of the band (sun, snowflake or book). */
  seasonIcon: ReactNode
  /** Press feedback classes of the CTA button. */
  pressClass: string
}

/**
 * One enrollment as a ticket, like the re-enrollment request: status badge and flow (Enviada → En revisión → Realizada, or
 * Observada with Registro's message, or Anulada with its reason), class dates and weekly schedule, and the payment of the course.
 */
export function EnrollmentTicket({ item, onCancel, seasonIcon, pressClass }: EnrollmentTicketProps) {
  const t = useStudentT()
  const ticket = ticketView(item, t)
  const payment = paymentView(item, t)
  const minimum = minimumView(item, t)
  const StatusIcon = STATUS_ICON[ticket.icon]
  const season = seasonTone(item.term_code)
  const live = ticket.status !== 'anulada'
  const steps: StepperStep[] = ticket.steps.map((label, index) => ({
    label,
    icon: ticket.status === 'observada' && index === 1 ? TriangleAlert : ticket.status === 'anulada' && index === 1 ? Ban : STEP_ICONS[index],
    note: index === 0 ? formatDateInBolivia(item.enrollment.enrolled_at) : undefined,
  }))

  return (
    <Sheet as="li" depth={2} padding="none" className={cn('cc-card ci-ticket', `cc-card--${season}`)}>
      <div className="cc-band">
        <span className="cc-band-term">{termName(item.term_code, t)}</span>
        <span aria-hidden="true" className="cc-band-icon">{seasonIcon}</span>
      </div>

      <div className="cc-body">
        <div className="grid gap-2">
          <h3 className="cc-name">{item.subject.name}</h3>
          <p className="cc-meta">
            <code className="cc-code">{item.subject.code}</code>
            <span className="cc-status" data-tone={PILL_TONE[ticket.tone]}><StatusIcon aria-hidden="true" />{ticket.label}</span>
          </p>
          <p className="cc-teacher"><UserRound aria-hidden="true" /><span className="sp-sr-only">{t('cc.teacher')}</span>{item.teacher_name}</p>
        </div>

        <section className="ci-flow" data-tone={ticket.tone} aria-label={t('ci.ticket.label', { subject: item.subject.name })}>
          <Stepper steps={steps} current={ticket.current} label={t('ci.step.region')} className="ci-flow-steps" />
          <p className="ci-hint">{ticket.hint}</p>
        </section>

        {ticket.message && (
          <div className="ci-observation" role="note">
            <b>{t('ci.ticket.observation')}{ticket.observationReason ? ` · ${ticket.observationReason}` : ''}</b>
            <span>{ticket.message}</span>
          </div>
        )}
        {ticket.reason && <p className="ci-cancel-reason" role="note"><Ban aria-hidden="true" />{t('ci.cancelled.reason', { reason: ticket.reason })}</p>}

        {live && <CourseSchedule course={item} />}
        {live && minimum && <CourseMinimum view={minimum} />}

        {payment && (
          <section className="ci-pay" data-tone={payment.tone} data-kind={payment.kind} aria-label={t('ci.pay.label')}>
            <p className="ci-pay-title" role="status">{payment.title}</p>
            {payment.note && <p className="ci-pay-note">{payment.note}</p>}
            {payment.showLink && (
              <a className="gt-pay-link" href={PAYMENTS_URL} target="_blank" rel="noopener noreferrer">
                {t('ci.pay.goPay')}<ExternalLink aria-hidden="true" />
                <span className="gt-sr">{t('paycard.newTab')}</span>
              </a>
            )}
          </section>
        )}

        {ticket.canCancel && (
          <Button className={cn(pressClass, 'cc-cta')} size="lg" variant="outline" onClick={() => onCancel(item)}>
            {t('courses.cancelTitle')}
          </Button>
        )}
        {ticket.cancelNote && <p className="cc-reason">{ticket.cancelNote}</p>}
      </div>
    </Sheet>
  )
}
