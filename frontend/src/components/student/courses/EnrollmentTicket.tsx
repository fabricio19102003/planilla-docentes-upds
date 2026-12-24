import { ArrowRight, Ban, CircleCheckBig, ExternalLink, Hourglass, Send, TriangleAlert, UserRound, Wallet, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'

import { Button } from '@/components/ui/button'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { formatDateInBolivia, getTodayInBolivia } from '@/lib/boliviaDates'
import { DOCUMENT_PATH, openingView, ticketView, type StudentEnrollment } from '@/lib/studentIntensive'
import { PAYMENTS_URL } from '@/lib/studentPortalState'
import { cn } from '@/lib/utils'
import { Sheet } from '../Sheet'
import { Stepper, type StepperStep } from '../Stepper'
import { termName } from '../student-labels'
import type { RequestStatusIcon, RequestStatusTone } from '../status'
import { CourseOpening } from './CourseMinimum'
import { CourseSchedule } from './CourseSchedule'
import { seasonTone } from './course-season'
import '@/styles/student/courses.css'
import '@/styles/student/gates.css'

const STATUS_ICON: Record<RequestStatusIcon, LucideIcon> = { hourglass: Hourglass, check: CircleCheckBig, alert: TriangleAlert, ban: Ban }
// Same tones as the re-enrollment pill; `.cc-status` calls the neutral one «muted».
const PILL_TONE: Record<RequestStatusTone, string> = { warn: 'warn', ok: 'ok', bad: 'bad', neutral: 'muted' }
const STEP_ICONS: LucideIcon[] = [Send, Wallet, CircleCheckBig]

interface EnrollmentTicketProps {
  item: StudentEnrollment
  /** Where the identity document stands: the payment is only asked once it is approved. */
  documentStatus?: string
  onCancel: (item: StudentEnrollment) => void
  /** Season icon of the band (sun, snowflake or book). */
  seasonIcon: ReactNode
  /** Press feedback classes of the CTA button. */
  pressClass: string
}

/**
 * One course request as a ticket: status and flow (Solicitud → Pago → Inscripción, or Anulada with its reason), Registro's
 * observation, what is missing to open the course, class dates and schedule, and the payment.
 */
export function EnrollmentTicket({ item, documentStatus, onCancel, seasonIcon, pressClass }: EnrollmentTicketProps) {
  const t = useStudentT()
  const ticket = ticketView(item, { documentStatus, today: getTodayInBolivia() }, t)
  const { payment } = ticket
  const live = ticket.status !== 'anulada'
  const opening = live ? openingView(item, t) : null
  const StatusIcon = STATUS_ICON[ticket.icon]
  const season = seasonTone(item.term_code)
  const steps: StepperStep[] = ticket.steps.map((label, index) => ({
    label,
    icon: ticket.status === 'observada' && index === 2 ? TriangleAlert : ticket.status === 'anulada' && index === 1 ? Ban : STEP_ICONS[index],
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
            {payment.documentLink && <Link to={DOCUMENT_PATH} className="cc-doc-link">{t('ci.pay.uploadDocument')}<ArrowRight aria-hidden="true" /></Link>}
          </section>
        )}

        {opening && <CourseOpening view={opening} />}
        {live && <CourseSchedule course={item} />}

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
