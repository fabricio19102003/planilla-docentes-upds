import type { ReactNode } from 'react'

import { DisplayFigure, Eyebrow, InfoTip, Sheet } from '@/components/student'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { formatBs, type ReenrollmentPlans } from '@/lib/reenrollmentState'
import { costsNothing, priceText } from '@/lib/studentSteps'
import { plansTotal } from '@/lib/reenrollmentPlans'
import type { FirstPayment } from '@/lib/studentReenrollmentTypes'
import { semesterEstimate } from './reenrollment-view'

interface SummarySheetProps {
  /** The plans of the current choice, from the API; null while there are none to price. */
  plans: ReenrollmentPlans | null
  /** The plan is being asked again after a change of subjects. */
  updating: boolean
  /** Why the plan could not be calculated, when it could not. */
  error: string | null
  /** What the choice pays first, line by line, while it is being chosen. */
  firstPayment?: FirstPayment | null
  /** Why the choice on screen must not be paid now. */
  hold?: { title: string; text: string } | null
  /** Formatted date the seat is kept until; null while the term is stopped; omitted when unknown. */
  seatUntil?: string | null
  /** The comprobante (receipt ticket with its download button). */
  children: ReactNode
}

/**
 * «Costo estimado del semestre»: the SIPAD estimate, labelled as such. The plan and the amounts are those the API computed for the
 * subjects the student checked; the comprobante below lists them line by line.
 */
export function SummarySheet({ plans, updating, error, firstPayment = null, hold = null, seatUntil, children }: SummarySheetProps) {
  const t = useStudentT()
  const estimate = semesterEstimate(plans, t)
  return (
    <Sheet depth={3} padding="md" className="rm-summary">
      <Eyebrow>{t('sum.eyebrow')}</Eyebrow>
      <h2 className="rm-summary-title">{estimate.title}</h2>
      {estimate.plan && (
        <p className="rm-scholarship">
          {estimate.plan}
          <InfoTip label={t('sum.feesTip')} content={t('sum.feesTipText', { total: formatBs(plansTotal(plans)) })} />
        </p>
      )}
      {estimate.review && (
        <div className="rm-review" role="note">
          <b>{estimate.review.title}</b>
          <span>{estimate.review.detail}</span>
        </div>
      )}
      <div className="rm-total" aria-live="polite">
        <span className="rm-total-label">{estimate.totalLabel}</span>
        {plans && <DisplayFigure value={estimate.total} prefix="Bs" size="lg" className="rm-total-figure" />}
        <p className="rm-total-note" data-error={error ? '' : undefined}>{error ?? (updating ? t('money.plans.updating') : estimate.note)}</p>
      </div>
      {hold && (
        <section className="rm-hold" aria-labelledby="rm-hold-title" role="status">
          <h3 id="rm-hold-title" className="rm-first-title">{hold.title}</h3>
          <p className="rm-first-until">{hold.text}</p>
        </section>
      )}
      {firstPayment?.amount === 0 && !costsNothing(firstPayment) && <p className="rm-first-until" role="status">{t('first.paidNote')}</p>}
      {firstPayment && (firstPayment.amount > 0 || costsNothing(firstPayment)) && (
        <section className="rm-first" aria-labelledby="rm-first-title">
          <h3 id="rm-first-title" className="rm-first-title">{t('first.title')}</h3>
          <ul className="gt-due-lines">
            {firstPayment.lines.map((line) => <li key={line.label}><span>{line.label}</span><b>{priceText(line.amount, t)}</b></li>)}
          </ul>
          <p className="rm-first-total"><span>{t('receipt.total')}</span><b>{priceText(firstPayment.amount, t)}</b></p>
          {seatUntil !== undefined && <p className="rm-first-until">{seatUntil === null ? t('first.paused') : t('first.until', { date: seatUntil })}</p>}
        </section>
      )}
      {children}
    </Sheet>
  )
}
