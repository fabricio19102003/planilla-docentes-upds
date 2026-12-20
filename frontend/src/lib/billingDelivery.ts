// Confirmation and result of the billing e-mail send (UX wave 1, S4 / FIN H6).
import { formatPeriod } from './planillaGenerationGuard.ts'

export interface EmailSendResult {
  sent: number
  failed: number
  skipped: number
}

type FigureTone = 'success' | 'destructive' | 'warning' | 'neutral'

export function buildEmailConfirmSummary(input: { count: number; month: number; year: number }) {
  return {
    title: 'Enviar correos de facturación',
    confirmLabel: 'Enviar correos',
    tone: 'default' as const,
    rows: [
      { label: 'Docentes', value: String(input.count) },
      { label: 'Período', value: formatPeriod(input.month, input.year) },
      { label: 'Canal', value: 'Correo electrónico' },
    ],
    consequence: 'Cada docente recibe su facturación en su correo; el envío no se puede deshacer.',
    warning: null,
  }
}

/** Sent, failed and skipped are always shown (also when 0), with a note that says if the send fell short. */
export function describeEmailResult(result: EmailSendResult, selected: number) {
  const { sent, failed, skipped } = result
  const accounted = sent + failed + skipped
  const figures: Array<{ label: string; tone: FigureTone }> = [
    { label: `${sent} enviado(s)`, tone: sent > 0 ? 'success' : 'neutral' },
    { label: `${failed} fallido(s)`, tone: failed > 0 ? 'destructive' : 'neutral' },
    { label: `${skipped} omitido(s)`, tone: skipped > 0 ? 'warning' : 'neutral' },
  ]

  let note: string
  if (sent === 0) {
    note = failed === 0 && accounted === skipped
      ? 'No se envió ningún correo: todos los docentes seleccionados quedaron omitidos.'
      : 'No se envió ningún correo.'
  } else if (accounted !== selected) {
    note = `La suma de enviados, fallidos y omitidos (${accounted}) no coincide con los ${selected} docentes seleccionados.`
  } else if (failed === 0 && skipped === 0) {
    note = `Se enviaron los ${sent} correos.`
  } else {
    const rest = [
      failed > 0 ? `${failed} ${failed === 1 ? 'falló' : 'fallaron'}` : null,
      skipped > 0 ? `${skipped} se omitieron (por ejemplo, ya enviados o sin cuenta de usuario)` : null,
    ].filter(Boolean).join('; ')
    note = `Se enviaron ${sent} de ${selected} correos; ${rest}.`
  }

  const clean = sent > 0 && failed === 0 && skipped === 0 && accounted === selected
  return { title: 'Resultado del envío de correos', tone: clean ? ('success' as const) : ('warning' as const), figures, note }
}
