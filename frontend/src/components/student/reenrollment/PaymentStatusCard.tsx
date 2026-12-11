import type { CSSProperties } from 'react'

import { CircleAlert, CircleCheck, CircleHelp, ExternalLink } from 'lucide-react'

import { Eyebrow, Meter, ProgressRing, Sheet } from '@/components/student'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import type { PaymentDue, PaymentSummary, ReenrollmentPlans } from '@/lib/reenrollmentState'
import { PAYMENTS_URL } from '@/lib/studentPortalState'
import '@/styles/student/gates.css'
import { paymentText } from '../student-labels'
import { paymentBlocks } from './reenrollment-view'

const TONE_ICON = { ok: CircleCheck, bad: CircleAlert, neutral: CircleHelp } as const

/** What the plan block and «te falta pagar» follow: the subjects the student has checked. */
export interface PaymentQuote {
  plans: ReenrollmentPlans | null
  due: PaymentDue | null
  updating: boolean
  error: string | null
}

/** Share of the amount already paid, as a whole percent. */
function paidPercent(paid: number, total: number): number {
  return total > 0 ? Math.round((paid / total) * 100) : 0
}

/**
 * The student's payments: «Ya pagaste» (per plantilla of the report, paid or pending), «Te falta pagar» (the exact amount of the
 * cuota 1 with its lines and its source), «Tu plan de pagos» (cuota × cuotas = total, pay all at once or cuota by cuota) and the one
 * place to pay every cuota: pagos.upds.edu.bo.
 */
export function PaymentStatusCard({ payment, quote }: { payment: PaymentSummary; quote?: PaymentQuote }) {
  const t = useStudentT()
  const copy = paymentText(payment, t)
  const tone = copy.tone
  const Icon = TONE_ICON[tone]
  const blocks = paymentBlocks(payment, { plans: quote?.plans, quoteDue: quote?.due }, t)
  const paid = blocks.paid
  const plansBlock = blocks.plans
  const totals = payment.paid?.totals
  return (
    <section className="gt-pay" data-tone={tone} aria-label={t('paycard.label')}>
      <Sheet depth={2} padding="md" className="gt-pay-sheet">
        <header className="gt-pay-head">
          <div className="gt-pay-state">
            <Eyebrow>{t('paycard.label')}</Eyebrow>
            <p className="gt-pay-badge" role="status">
              <span aria-hidden="true" className="gt-pay-badge-icon"><Icon /></span>
              {copy.title}
            </p>
          </div>
          {paid && totals && (
            <ProgressRing value={paidPercent(totals.monto_pagado, totals.monto_total)} size={84} stroke={8} label={t('paycard.ring')} className="gt-pay-ring" />
          )}
        </header>
        <div className="gt-money">
          <section className="gt-money-block" data-due={blocks.due.text ? 'none' : 'some'} aria-labelledby="gt-money-due">
            <h3 id="gt-money-due" className="gt-money-title">{blocks.due.title}</h3>
            <p className="gt-money-amount">{blocks.due.amount}</p>
            {blocks.due.text && <p className="gt-money-source">{blocks.due.text}</p>}
            {blocks.due.lines.length > 0 && (
              <ul className="gt-due-lines" aria-label={t('money.due.lines')}>
                {blocks.due.lines.map((line) => <li key={line.label}><span>{line.label}</span><b>{line.amount}</b></li>)}
              </ul>
            )}
            {blocks.due.source && <p className="gt-money-source">{blocks.due.source}</p>}
            {blocks.due.reasons.length > 0 && (
              <ul className="gt-pay-reasons" aria-label={t('paycard.reasons')}>
                {blocks.due.reasons.map((reason) => <li key={reason}>{reason}</li>)}
              </ul>
            )}
            <p className="gt-money-channel">{blocks.due.channel}</p>
          </section>
          {plansBlock && (
            <section className="gt-money-block" aria-labelledby="gt-money-plans">
              <h3 id="gt-money-plans" className="gt-money-title">{plansBlock.title}</h3>
              {plansBlock.review && (
                <div className="gt-plan-review" role="note">
                  <b>{plansBlock.review.title}</b>
                  <span>{plansBlock.review.detail}</span>
                </div>
              )}
              <ul className="gt-plan-lines" aria-label={plansBlock.title}>
                {plansBlock.lines.map((line) => (
                  <li key={line.key}>
                    <span>{line.label}</span>
                    <b>{line.formula}</b>
                  </li>
                ))}
              </ul>
              <p className="gt-money-amount">{plansBlock.total}</p>
              <p className="gt-money-source" aria-live="polite">{quote?.error ?? (quote?.updating ? t('money.plans.updating') : plansBlock.note)}</p>
              {plansBlock.limitNote && <p className="gt-money-source">{plansBlock.limitNote}</p>}
            </section>
          )}
          {paid && (
            <section className="gt-money-block" aria-labelledby="gt-money-paid">
              <h3 id="gt-money-paid" className="gt-money-title">{paid.title}</h3>
              <p className="gt-money-amount">{paid.amount}</p>
              <p className="gt-money-source">{paid.source}</p>
              <p className="gt-money-plan">{paid.planLabel}</p>
              <ul className="gt-pay-list" aria-label={paid.planLabel}>
                {paid.plantillas.map((plan, index) => (
                  <li key={plan.name} className="gt-pay-item" data-state={plan.done ? 'paid' : 'pending'} style={{ '--gt-i': index } as CSSProperties}>
                    <div className="gt-pay-item-head"><b>{plan.name}</b><span className="gt-pay-item-state">{plan.stateLabel}</span></div>
                    <Meter value={plan.pagadas} max={Math.max(plan.cuotas, 1)} segments label={t('paycard.installmentsLabel', { name: plan.name })}
                      tone={plan.done ? 'ok' : 'warn'} valueText={t('paycard.installmentsText', { paid: plan.pagadas, total: plan.cuotas })} />
                    <p className="gt-pay-item-amount">{plan.text}</p>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
        <div className="gt-pay-cta">
          <a className="gt-pay-link" href={PAYMENTS_URL} target="_blank" rel="noopener noreferrer">
            {t('paycard.goPay')}<ExternalLink aria-hidden="true" />
            <span className="gt-sr">{t('paycard.newTab')}</span>
          </a>
          <p className="gt-pay-note">
            {t('paycard.note')}
          </p>
        </div>
        {!paid && <p className="gt-pay-updated">{copy.updated}.</p>}
      </Sheet>
    </section>
  )
}
