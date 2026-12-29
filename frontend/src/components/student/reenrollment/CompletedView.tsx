import { CalendarClock, CalendarDays, CircleAlert, CircleCheck, CircleCheckBig, CircleHelp, ExternalLink, QrCode, Wallet } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'

import { Eyebrow, Sheet } from '@/components/student'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { canDownloadReceipt } from '@/lib/reenrollmentPlans'
import type { GroupOption, PaymentSummary } from '@/lib/reenrollmentState'
import type { StudentReenrollmentRequest } from '@/lib/studentReenrollmentTypes'
import '@/styles/student/gates.css'
import { GroupChangeNotice } from './GroupChangeNotice'
import { ReceiptDownload } from './ReceiptDownload'
import { completedPayment, completedView } from './reenrollment-view'

const PAYMENT_ICON = { ok: CircleCheck, bad: CircleAlert, neutral: CircleHelp } as const

interface CompletedViewProps {
  request: StudentReenrollmentRequest
  mainGroups: GroupOption[]
  payment?: PaymentSummary
  /** The changes of the request, right under the hero. */
  children?: ReactNode
}

type View = ReturnType<typeof completedView>

/** Every subject of the request by kind with its group and schedule; the link to the schedule only makes sense once Registro completed it. */
export function SubjectsCard({ view, withScheduleLink = true }: { view: View; withScheduleLink?: boolean }) {
  const t = useStudentT()
  return (
    <Sheet depth={2} padding="md" className="rm-done-card">
      <h3 className="rm-done-sub">{t('done.subjects')}</h3>
      {view.sections.map((section) => (
        <section key={section.kind} className="rm-done-section" data-kind={section.kind} aria-label={section.title}>
          <h4 className="rm-done-kind">{section.title}<span>{section.subjects.length}</span></h4>
          <ul className="rm-done-list">
            {section.subjects.map((subject) => (
              <li key={`${subject.kind}-${subject.code ?? subject.name}`} className="rm-done-item">
                <div className="rm-done-id">
                  <b>{subject.name}</b>
                  <span>{[subject.code, subject.group ?? t('done.unassigned')].filter(Boolean).join(' · ')}</span>
                </div>
                <p className="rm-done-sched"><CalendarClock aria-hidden="true" />{subject.schedule.join(' · ')}</p>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {withScheduleLink && <Link to="/estudiante/horario" className="rm-done-link"><CalendarDays aria-hidden="true" />{t('done.schedule')}</Link>}
    </Sheet>
  )
}

/** The plans with their cuotas and the informative total. */
export function PlansCard({ view }: { view: View }) {
  const t = useStudentT()
  return (
    <Sheet depth={2} padding="md" className="rm-done-card" as="section">
      <h3 className="rm-done-sub">{t('done.plans')}</h3>
      {view.plans.length === 0 && <p className="rm-note">{t('done.plansNone')}</p>}
      {view.plans.length > 0 && (
        <>
          <ul className="rm-done-plans" aria-label={t('done.plans')}>
            {view.plans.map((line) => (
              <li key={line.key}>
                <span>{line.label}</span>
                <b>{line.formula}</b>
              </li>
            ))}
          </ul>
          <p className="rm-done-total"><span>{t('receipt.total')}</span><b>{view.planTotal}</b></p>
        </>
      )}
    </Sheet>
  )
}

/**
 * The final view of a completed request: a «Rematrícula realizada» hero (term, semester, main group and shift, date, Registro),
 * every subject by kind with its group and schedule (or «Grupo por asignar»), the plans with their cuotas, the payment status
 * with the link to pagos.upds.edu.bo, the way to the schedule and the official receipt. No group picker or total: there is
 * nothing left to choose here.
 */
export function CompletedView({ request, mainGroups, payment, children }: CompletedViewProps) {
  const t = useStudentT()
  const view = completedView(request, mainGroups, t)
  const pay = completedPayment(payment, t)
  const PayIcon = PAYMENT_ICON[pay.tone]
  return (
    <section className="rm-done" aria-labelledby="rm-done-title">
      <GroupChangeNotice change={request.group_change} />
      <Sheet depth={3} padding="none" className="rm-done-hero">
        <span aria-hidden="true" className="rm-done-seal"><CircleCheckBig /></span>
        <div className="rm-done-intro">
          <Eyebrow>{view.hero.termLabel}</Eyebrow>
          <h2 id="rm-done-title" className="rm-done-title">{view.hero.title}</h2>
          <p className="rm-done-lead">{view.hero.lead}</p>
        </div>
        <dl className="rm-done-facts">
          {view.hero.facts.map((fact) => (
            <div key={fact.key} className="rm-done-fact" data-fact={fact.key}>
              <dt>{fact.label}</dt>
              <dd>{fact.value}</dd>
            </div>
          ))}
        </dl>
      </Sheet>

      {children}

      <SubjectsCard view={view} />

      <div className="rm-done-cols">
        <PlansCard view={view} />

        <Sheet depth={2} padding="md" className="rm-done-card rm-done-pay" as="section">
          <h3 className="rm-done-sub">{t('done.payment')}</h3>
          <p className="rm-done-paystate" data-tone={pay.tone} role="status">
            <PayIcon aria-hidden="true" />{pay.title}
          </p>
          {pay.reasons.length > 0 && (
            <ul className="gt-pay-reasons" aria-label={t('paycard.reasons')}>
              {pay.reasons.map((reason) => <li key={reason}>{reason}</li>)}
            </ul>
          )}
          <p className="rm-done-paynote"><Wallet aria-hidden="true" />{pay.note}</p>
          <a className="rm-done-paylink" href={pay.url} target="_blank" rel="noopener noreferrer">
            {t('paycard.goPay')}<ExternalLink aria-hidden="true" />
            <span className="gt-sr">{t('paycard.newTab')}</span>
          </a>
        </Sheet>
      </div>

      {canDownloadReceipt(request) && (
        <Sheet depth={2} padding="md" className="rm-done-card rm-done-receipt" as="section">
          <div className="rm-done-receipt-text">
            <h3 className="rm-done-sub"><QrCode aria-hidden="true" />{t('done.receipt.title')}</h3>
            <p>{t('done.receipt.desc')}</p>
          </div>
          <ReceiptDownload term={request.term_code} />
        </Sheet>
      )}
    </section>
  )
}
