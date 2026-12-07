import type { CSSProperties } from 'react'

import { CircleAlert, CircleCheck, CircleHelp, ExternalLink } from 'lucide-react'

import { Eyebrow, Meter, ProgressRing, Sheet } from '@/components/student'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { plural } from '@/i18n/student/core'
import { formatBs, type PaymentSummary } from '@/lib/reenrollmentState'
import { PAYMENTS_URL } from '@/lib/studentPortalState'
import '@/styles/student/gates.css'
import { paymentText } from '../student-labels'

const TONE_ICON = { ok: CircleCheck, bad: CircleAlert, neutral: CircleHelp } as const

/** Share of the amount already paid, as a whole percent. */
function paidPercent(paid: number, total: number): number {
  return total > 0 ? Math.round((paid / total) * 100) : 0
}

/** The student's own payment status from the payment-portal report: state, progress per plantilla, totals and how to pay. */
export function PaymentStatusCard({ payment }: { payment: PaymentSummary }) {
  const t = useStudentT()
  const copy = paymentText(payment, t)
  const tone = copy.tone
  const Icon = TONE_ICON[tone]
  const paid = payment.paid && payment.paid.plantillas.length > 0 ? payment.paid : null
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
          {paid && (
            <ProgressRing value={paidPercent(paid.totals.monto_pagado, paid.totals.monto_total)} size={84} stroke={8} label={t('paycard.ring')} className="gt-pay-ring" />
          )}
        </header>
        {paid && (
          <>
            <dl className="gt-pay-totals">
              <div><dt>{t('paycard.paid')}</dt><dd>{formatBs(paid.totals.monto_pagado)}</dd></div>
              <div><dt>{t('paycard.pending')}</dt><dd>{formatBs(paid.totals.monto_pendiente)}</dd></div>
              <div><dt>{t('paycard.total')}</dt><dd>{formatBs(paid.totals.monto_total)}</dd></div>
            </dl>
            <ul className="gt-pay-list" aria-label={t('paycard.byTemplate')}>
              {paid.plantillas.map((item, index) => {
                const done = item.pagadas >= item.cuotas
                return (
                  <li key={item.plantilla} className="gt-pay-item" style={{ '--gt-i': index } as CSSProperties}>
                    <div className="gt-pay-item-head">
                      <b>{item.plantilla}</b>
                      <span>{plural(t, item.cuotas, 'paycard.installments.one', 'paycard.installments.other', { paid: item.pagadas, total: item.cuotas })}</span>
                    </div>
                    <Meter value={item.pagadas} max={Math.max(item.cuotas, 1)} segments label={t('paycard.installmentsLabel', { name: item.plantilla })}
                      tone={done ? 'ok' : 'warn'} valueText={t('paycard.installmentsText', { paid: item.pagadas, total: item.cuotas })} />
                    <p className="gt-pay-item-amount">{t('paycard.amountOf', { paid: formatBs(item.monto_pagado), total: formatBs(item.monto_total) })}</p>
                  </li>
                )
              })}
            </ul>
          </>
        )}
        {copy.reasons.length > 0 && (
          <ul className="gt-pay-reasons" aria-label={t('paycard.reasons')}>
            {copy.reasons.map((reason) => <li key={reason}>{reason}</li>)}
          </ul>
        )}
        <div className="gt-pay-cta">
          <a className="gt-pay-link" href={PAYMENTS_URL} target="_blank" rel="noopener noreferrer">
            {t('paycard.goPay')}<ExternalLink aria-hidden="true" />
            <span className="gt-sr">{t('paycard.newTab')}</span>
          </a>
          <p className="gt-pay-note">
            {t('paycard.note')}
          </p>
        </div>
        <p className="gt-pay-updated">{copy.updated}.</p>
      </Sheet>
    </section>
  )
}
