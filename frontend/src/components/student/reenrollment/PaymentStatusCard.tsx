import type { CSSProperties } from 'react'

import { CircleAlert, CircleCheck, CircleHelp, ExternalLink } from 'lucide-react'

import { Eyebrow, Meter, ProgressRing, Sheet } from '@/components/student'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import type { PaymentSummary } from '@/lib/reenrollmentState'
import { PAYMENTS_URL } from '@/lib/studentPortalState'
import '@/styles/student/gates.css'
import { paymentText } from '../student-labels'
import { paymentBlocks } from './reenrollment-view'

const TONE_ICON = { ok: CircleCheck, bad: CircleAlert, neutral: CircleHelp } as const

/** Share of the amount already paid, as a whole percent. */
function paidPercent(paid: number, total: number): number {
  return total > 0 ? Math.round((paid / total) * 100) : 0
}

/**
 * The student's payments from the imported payment report: «Ya pagaste» (per plan of the report, with its date) and
 * «Te falta pagar» (with the reasons and the one place to pay cuotas: pagos.upds.edu.bo). The SIPAD estimate lives in the summary.
 */
export function PaymentStatusCard({ payment }: { payment: PaymentSummary }) {
  const t = useStudentT()
  const copy = paymentText(payment, t)
  const tone = copy.tone
  const Icon = TONE_ICON[tone]
  const blocks = paymentBlocks(payment, t)
  const paid = blocks.paid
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
          {paid && (
            <section className="gt-money-block" aria-labelledby="gt-money-paid">
              <h3 id="gt-money-paid" className="gt-money-title">{paid.title}</h3>
              <p className="gt-money-amount">{paid.amount}</p>
              <p className="gt-money-source">{paid.source}</p>
              <p className="gt-money-plan">{paid.planLabel}</p>
              <ul className="gt-pay-list" aria-label={paid.planLabel}>
                {paid.plans.map((plan, index) => (
                  <li key={plan.name} className="gt-pay-item" style={{ '--gt-i': index } as CSSProperties}>
                    <div className="gt-pay-item-head"><b>{plan.name}</b></div>
                    <Meter value={plan.pagadas} max={Math.max(plan.cuotas, 1)} segments label={t('paycard.installmentsLabel', { name: plan.name })}
                      tone={plan.done ? 'ok' : 'warn'} valueText={t('paycard.installmentsText', { paid: plan.pagadas, total: plan.cuotas })} />
                    <p className="gt-pay-item-amount">{plan.text}</p>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section className="gt-money-block" data-due={blocks.due.text ? 'none' : 'some'} aria-labelledby="gt-money-due">
            <h3 id="gt-money-due" className="gt-money-title">{blocks.due.title}</h3>
            <p className="gt-money-amount">{blocks.due.amount}</p>
            {blocks.due.text && <p className="gt-money-source">{blocks.due.text}</p>}
            {blocks.due.reasons.length > 0 && (
              <ul className="gt-pay-reasons" aria-label={t('paycard.reasons')}>
                {blocks.due.reasons.map((reason) => <li key={reason}>{reason}</li>)}
              </ul>
            )}
            <p className="gt-money-channel">{blocks.due.channel}</p>
          </section>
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
