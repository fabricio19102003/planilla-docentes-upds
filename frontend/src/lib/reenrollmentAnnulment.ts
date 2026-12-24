// Registro annuls a re-enrollment and reopens the one it annulled (enrollment-order S25).

const ANNULLABLE = ['por_pagar', 'pendiente', 'observada']

export function canAnnul(status: string): boolean {
  return ANNULLABLE.includes(status)
}

/** Only what Registro annulled: not what the student cancelled nor a seat released for lack of payment. */
export function canReopenAnnulled(request: { status: string; annulled_at?: string | null }): boolean {
  return request.status === 'anulada' && Boolean(request.annulled_at)
}

export const ANNUL_CONSEQUENCE = 'Se libera el cupo y el estudiante recibe un aviso, sin el motivo. Si la Cuota 1 de su elección está pagada, '
  + 'se abre un ticket financiero «Pago sin inscripción» y no podrá volver a elegir con ese pago.'

export const REOPEN_CONSEQUENCE = 'Al reabrirla se vuelve a ocupar el cupo, si el grupo tiene lugar, y se cierra el ticket de pago abierto. '
  + 'Si ya está pagada y el documento lo permite, vuelve al tablero; si no, espera el pago.'

export function annulmentSummary(request: { name: string; group: string }, reason: string) {
  return {
    title: 'Anular la solicitud', confirmLabel: 'Anular solicitud', tone: 'destructive' as const,
    rows: [{ label: 'Estudiante', value: request.name }, { label: 'Grupo', value: request.group }, { label: 'Motivo', value: reason.trim() }],
    consequence: ANNUL_CONSEQUENCE,
  }
}
