import { Eyebrow, Sheet } from '@/components/student'
import { studentPaymentCopy, type PaymentSummary } from '@/lib/reenrollmentState'
import { PAYMENTS_URL } from '@/lib/studentPortalState'

/** The student's own payment status from the payment-portal report, how to pay, and when the report was imported. */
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
        <p className="rm-pay-guide">
          Para enviar tu rematrícula tenés que estar al día. Pagá en el portal de pagos de la UPDS:{' '}
          <a href={PAYMENTS_URL} target="_blank" rel="noopener noreferrer">pagos.upds.edu.bo</a>.
          Tu estado se actualiza cuando Registro importa el próximo reporte, así que si pagaste hace poco puede tardar en aparecer.
        </p>
        <p className="text-xs text-muted-foreground">{copy.updated}.</p>
      </Sheet>
    </section>
  )
}
