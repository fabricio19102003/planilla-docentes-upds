// Registro annuls a re-enrollment and reopens the one it annulled (enrollment-order S25).

const ANNULLABLE = ['por_pagar', 'pendiente', 'observada']

export function canAnnul(status: string): boolean {
  return ANNULLABLE.includes(status)
}

export const REOPEN_CONSEQUENCE = 'Al reabrirla se vuelve a ocupar el cupo, si el grupo tiene lugar, y se cierra el ticket de pago abierto. '
  + 'Si ya está pagada y el documento lo permite, vuelve al tablero; si no, espera el pago.'

interface ClosedRequest { status?: string; annulled_at?: string | null; released_at?: string | null }

/** What Registro annulled and what the system released for lack of payment; never what the student cancelled. */
export function canReopen(request: ClosedRequest): boolean {
  return request.status === 'anulada' && Boolean(request.annulled_at || request.released_at)
}

/** Why the request has no seat and what reopening it does. */
export function reopenNotice({ released_at: released }: ClosedRequest): { title: string; text: string } {
  return released
    ? {
        title: 'Lugar liberado por falta de pago',
        text: 'Si su pago ya está registrado o se cerró como utilizable, al reabrirla se vuelve a ocupar el cupo, si el grupo tiene lugar. Si no, el sistema explica por qué no se puede.',
      }
    : { title: 'Anulada por Registro', text: REOPEN_CONSEQUENCE }
}

export const ANNUL_CONSEQUENCE = 'Se libera el cupo y el estudiante recibe un aviso, sin el motivo. Si la Cuota 1 de su elección está pagada, '
  + 'se abre un ticket financiero «Pago sin inscripción» y no podrá volver a elegir con ese pago.'

export function annulmentSummary(request: { name: string; group: string }, reason: string) {
  return {
    title: 'Anular la solicitud', confirmLabel: 'Anular solicitud', tone: 'destructive' as const,
    rows: [{ label: 'Estudiante', value: request.name }, { label: 'Grupo', value: request.group }, { label: 'Motivo', value: reason.trim() }],
    consequence: ANNUL_CONSEQUENCE,
  }
}
