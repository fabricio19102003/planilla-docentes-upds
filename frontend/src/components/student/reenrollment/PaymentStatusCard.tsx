import type { CSSProperties } from 'react'

import { CircleAlert, CircleCheck, CircleHelp, ExternalLink } from 'lucide-react'

import { Eyebrow, Meter, ProgressRing, Sheet } from '@/components/student'
import { formatBs, studentPaymentCopy, type PaymentSummary } from '@/lib/reenrollmentState'
import { PAYMENTS_URL } from '@/lib/studentPortalState'
import '@/styles/student/gates.css'

const TONE_ICON = { ok: CircleCheck, bad: CircleAlert, neutral: CircleHelp } as const

/** Share of the amount already paid, as a whole percent. */
function paidPercent(paid: number, total: number): number {
  return total > 0 ? Math.round((paid / total) * 100) : 0
}

/** The student's own payment status from the payment-portal report: state, progress per plantilla, totals and how to pay. */
export function PaymentStatusCard({ payment }: { payment: PaymentSummary }) {
  const copy = studentPaymentCopy(payment)
  const tone = copy.tone
  const Icon = TONE_ICON[tone]
  const paid = payment.paid && payment.paid.plantillas.length > 0 ? payment.paid : null
  return (
    <section className="gt-pay" data-tone={tone} aria-label="Estado de tus pagos">
      <Sheet depth={2} padding="md" className="gt-pay-sheet">
        <header className="gt-pay-head">
          <div className="gt-pay-state">
            <Eyebrow>Estado de tus pagos</Eyebrow>
            <p className="gt-pay-badge" role="status">
              <span aria-hidden="true" className="gt-pay-badge-icon"><Icon /></span>
              {copy.title}
            </p>
          </div>
          {paid && (
            <ProgressRing value={paidPercent(paid.totals.monto_pagado, paid.totals.monto_total)} size={84} stroke={8} label="Monto pagado" className="gt-pay-ring" />
          )}
        </header>
        {paid && (
          <>
            <dl className="gt-pay-totals">
              <div><dt>Pagado</dt><dd>{formatBs(paid.totals.monto_pagado)}</dd></div>
              <div><dt>Pendiente</dt><dd>{formatBs(paid.totals.monto_pendiente)}</dd></div>
              <div><dt>Total</dt><dd>{formatBs(paid.totals.monto_total)}</dd></div>
            </dl>
            <ul className="gt-pay-list" aria-label="Pagos por plantilla">
              {paid.plantillas.map((item, index) => {
                const done = item.pagadas >= item.cuotas
                return (
                  <li key={item.plantilla} className="gt-pay-item" style={{ '--gt-i': index } as CSSProperties}>
                    <div className="gt-pay-item-head">
                      <b>{item.plantilla}</b>
                      <span>{item.pagadas} de {item.cuotas} {item.cuotas === 1 ? 'cuota pagada' : 'cuotas pagadas'}</span>
                    </div>
                    <Meter value={item.pagadas} max={Math.max(item.cuotas, 1)} segments label={`Cuotas pagadas de ${item.plantilla}`}
                      tone={done ? 'ok' : 'warn'} valueText={`${item.pagadas} de ${item.cuotas} cuotas`} />
                    <p className="gt-pay-item-amount">{formatBs(item.monto_pagado)} de {formatBs(item.monto_total)}</p>
                  </li>
                )
              })}
            </ul>
          </>
        )}
        {copy.reasons.length > 0 && (
          <ul className="gt-pay-reasons" aria-label="Qué falta pagar">
            {copy.reasons.map((reason) => <li key={reason}>{reason}</li>)}
          </ul>
        )}
        <div className="gt-pay-cta">
          <a className="gt-pay-link" href={PAYMENTS_URL} target="_blank" rel="noopener noreferrer">
            Ir al portal de pagos<ExternalLink aria-hidden="true" />
            <span className="gt-sr"> (se abre en una pestaña nueva)</span>
          </a>
          <p className="gt-pay-note">
            Pagá en pagos.upds.edu.bo. Tu estado se actualiza cuando Registro importa el próximo reporte, así que si pagaste hace poco puede tardar en aparecer.
          </p>
        </div>
        <p className="gt-pay-updated">{copy.updated}.</p>
      </Sheet>
    </section>
  )
}
