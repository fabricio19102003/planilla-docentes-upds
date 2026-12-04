import { Eyebrow, Sheet } from '@/components/student'
import { studentPaymentCopy, type PaymentSummary } from '@/lib/reenrollmentState'

/** The student's own payment status from the payment-portal report, with the time of the last import. */
export function PaymentStatusCard({ payment }: { payment: PaymentSummary }) {
  const copy = studentPaymentCopy(payment)
  return (
    <section className="rm-flow" data-tone={copy.tone === 'bad' ? 'bad' : undefined} aria-label="Estado de tus pagos">
      <Sheet depth={2} padding="md" className="space-y-2">
        <Eyebrow>Estado de tus pagos</Eyebrow>
        <p className="rm-status">
          <span className="rm-pill" data-tone={copy.tone === 'neutral' ? undefined : copy.tone}>
            <span aria-hidden="true" className="rm-pill-dot" />
            {copy.title}
          </span>
        </p>
        {copy.reasons.length > 0 && (
          <ul className="space-y-0.5 text-sm">
            {copy.reasons.map((reason) => <li key={reason}>{reason}</li>)}
          </ul>
        )}
        <p className="text-xs text-muted-foreground">
          {copy.updated}. Registro la actualiza con el reporte del portal de pagos; si pagaste hace poco puede tardar en aparecer.
        </p>
      </Sheet>
    </section>
  )
}
