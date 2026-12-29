// Registro annuls a re-enrollment and reopens the one it annulled (enrollment-order S25).

const ANNULLABLE = ['por_pagar', 'pendiente', 'observada']

export function canAnnul(status: string): boolean {
  return ANNULLABLE.includes(status)
}

export const REOPEN_CONSEQUENCE = 'Al reabrirla se vuelve a ocupar el cupo, si el grupo tiene lugar, y se cierra el ticket de pago abierto. '
  + 'Si ya está pagada y el documento lo permite, vuelve al tablero; si no, espera el pago.'

interface ClosedRequest { status?: string; annulled_at?: string | null; released_at?: string | null }

/** Any request without a seat; the server says why when it cannot be reopened. */
export function canReopen(request: ClosedRequest): boolean {
  return request.status === 'anulada'
}

/** Why the request has no seat and what reopening it does. */
export function reopenNotice({ annulled_at: annulled, released_at: released }: ClosedRequest): { title: string; text: string } {
  if (released) {
    return {
      title: 'Lugar liberado por falta de pago',
      text: 'Si su pago ya está registrado o se cerró como utilizable, al reabrirla se vuelve a ocupar el cupo, si el grupo tiene lugar. Si no, el sistema explica por qué no se puede.',
    }
  }
  if (annulled) return { title: 'Anulada por Registro', text: REOPEN_CONSEQUENCE }
  return {
    title: 'Anulada por el estudiante',
    text: 'Se puede reabrir si tiene un pago cerrado en su ticket como utilizable y el grupo tiene cupo. Si no, el sistema explica qué hacer.',
  }
}

export const ANNUL_CONSEQUENCE = 'Se libera el cupo y el estudiante recibe un aviso, sin el motivo. Si tiene pagada alguna Cuota 1 del período, '
  + 'se abre un ticket financiero «Pago sin inscripción» y no podrá volver a elegir mientras no lo cierres como utilizable.'

export function annulmentSummary(request: { name: string; group: string }, reason: string) {
  return {
    title: 'Anular la solicitud', confirmLabel: 'Anular solicitud', tone: 'destructive' as const,
    rows: [{ label: 'Estudiante', value: request.name }, { label: 'Grupo', value: request.group }, { label: 'Motivo', value: reason.trim() }],
    consequence: ANNUL_CONSEQUENCE,
  }
}
