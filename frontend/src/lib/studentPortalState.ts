// Pure helpers for the student portal re-enrollment form.
import type { Eligibility, GroupOption, PaymentSummary, ReenrollmentRequest, ReenrollmentWindow } from '@/lib/reenrollmentState'

export interface StudentReenrollmentView {
  window: Pick<ReenrollmentWindow, 'is_open'> & Partial<ReenrollmentWindow> | null
  eligibility: Pick<Eligibility, 'target_semester' | 'recursado' | 'pending' | 'scholarship' | 'recursado_fee'> & Partial<Eligibility>
  main_groups: Pick<GroupOption, 'id'>[] | GroupOption[]
  groups_by_semester?: Record<string, GroupOption[]>
  request: Pick<ReenrollmentRequest, 'status'> & Partial<ReenrollmentRequest> | null
  payment?: Pick<PaymentSummary, 'status' | 'reasons'>
  gates?: { is_foreign: boolean; migration_regularizado: boolean | null }
}

/** Subject code -> group id, or '' when it is not taken. The student no longer chooses these: Registro assigns them. */
export type GroupChoices = Record<string, number | ''>

const RECURSADO_CHARGED_MAX = 3
const SHIFTS: Record<string, string> = { M: 'Mañana', T: 'Tarde', N: 'Noche' }

export function shiftLabel(shift: string): string {
  return SHIFTS[shift] ?? shift
}

export function groupLabel(group: GroupOption): string {
  const base = `${group.code} · ${shiftLabel(group.shift)}`
  if (group.free === null) return base
  if (group.is_full) return `${base} · sin cupos`
  return `${base} · ${group.free} ${group.free === 1 ? 'cupo libre' : 'cupos libres'}`
}

/** The student only chooses the main group; Registro adds and schedules every recursado and pendiente subject. */
export function buildSubmission(mainGroupId: number) {
  return { main_group_id: mainGroupId }
}

/** Every offered recursado and pendiente subject is taken (no opt-out); the receipt reads them as chosen. */
export function offeredChoices(eligibility: Pick<StudentReenrollmentView['eligibility'], 'recursado' | 'pending'>): GroupChoices {
  const choices: GroupChoices = {}
  for (const subject of [...eligibility.recursado, ...eligibility.pending]) {
    // Truthy placeholder: the real group is assigned by Registro later; the receipt only needs "taken or not".
    if (subject.code) choices[subject.code] = 1
  }
  return choices
}

export function estimateAmounts(eligibility: StudentReenrollmentView['eligibility']) {
  const recursadoChosen = eligibility.recursado.length
  const recursadoCharged = Math.min(recursadoChosen, RECURSADO_CHARGED_MAX)
  const { scholarship } = eligibility
  return {
    scholarshipLabel: scholarship.label,
    cuota: scholarship.cuota,
    cuotas: scholarship.cuotas,
    cuotasTotal: scholarship.total,
    recursadoChosen,
    recursadoCharged,
    recursadoTotal: recursadoCharged * eligibility.recursado_fee.per_subject,
  }
}

export const PAYMENTS_URL = 'https://pagos.upds.edu.bo/'

/** Why payment or the migration document stops the student from sending, as the API words it; null when neither does. */
export function sendGateProblem(view: Pick<StudentReenrollmentView, 'payment' | 'gates'>): string | null {
  const { payment, gates } = view
  // Same order as the server: the migration document first, then the payment.
  if (gates?.is_foreign && gates.migration_regularizado === false) {
    return 'Para enviar tu rematrícula tenés que tener aprobado un documento migratorio.'
  }
  if (payment?.status === 'sin_configurar') return 'Registro todavía no cargó el control de pagos. Volvé a intentar más tarde.'
  if (payment?.status === 'no_al_dia') {
    return `Para enviar tu rematrícula tenés que estar al día en el portal de pagos: ${payment.reasons[0] ?? 'revisá tus cuotas'}`
  }
  return null
}

/** Why the form cannot be sent yet, in the student's words; null when it can. */
export function submissionProblem(view: StudentReenrollmentView, mainGroupId: number | null): string | null {
  if (view.eligibility.target_semester === null) return 'No encontramos tu historial académico; acercate a Registro.'
  if (!view.window?.is_open) return 'La rematrícula no está abierta.'
  if (view.request?.status === 'realizada') return 'Tu rematrícula ya fue realizada.'
  const gate = sendGateProblem(view)
  if (gate) return gate
  if (view.main_groups.length === 0) return 'Todavía no hay grupos abiertos para tu semestre; consultá en Registro.'
  if (mainGroupId === null) return 'Elegí el grupo de tu semestre.'
  return null
}
