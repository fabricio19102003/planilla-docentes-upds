// Staff side of the financial tickets (enrollment-order S5, S24).

import { conceptLabel, isChargeConcept } from './payments.ts'
import { requestPath } from './reenrollmentRequestLink.ts'
import { formatBs, type Assignee, type BadgeVariant } from './reenrollmentState.ts'

export const TICKET_KINDS = ['plan_distinto', 'cobro_faltante', 'pago_fuera_de_plazo', 'curso_no_abierto', 'pago_sin_inscripcion'] as const
export type FinancialTicketKind = (typeof TICKET_KINDS)[number]
export type FinancialTicketStatus = 'abierto' | 'resuelto'
export type TicketSourceType = 'rematricula' | 'intensivo'

export interface FinancialTicket {
  id: number
  kind: FinancialTicketKind
  status: FinancialTicketStatus
  /** `id` is null when the student paid a course without ever requesting it. */
  source: { type: TicketSourceType; id: number | null; course_id?: number | null } | null
  term_code: string | null
  student: { id: number; full_name: string; document_number: string }
  assignee: Assignee | null
  opened_at: string
  resolved_at: string | null
  resolved_via: 'reporte' | 'registro' | 'eleccion' | null
}

export interface ExpectedConcept { concept: string; label: string; amount: number; cuotas: number }
export interface AssignedPlantilla { concept: string | null; plantilla: string; amount: number; cuotas: number }

export interface FinancialTicketDetail extends FinancialTicket {
  expected: ExpectedConcept[]
  assigned: AssignedPlantilla[]
  payment_period: { year: number; period: number } | null
  reason: string | null
  resolved_by: Assignee | null
}

export interface FinancialCounters {
  abierto: number
  resuelto: number
  sin_responsable: number
  abiertos_por_tipo: Partial<Record<FinancialTicketKind, number>>
}

export interface FinancialTicketPage {
  items: FinancialTicket[]
  total: number
  page: number
  page_size: number
  counters: FinancialCounters
}

// ── Blocking a re-enrollment ─────────────────────────────────────────────────

export interface OpenTicket { id: number; kind: FinancialTicketKind }

export function financialTicketPath(id: number): string {
  return `/financial-tickets?ticket=${id}`
}

/** Why a request with an open ticket cannot be completed, as the API says it. */
export function openTicketBlockReason(ticket: OpenTicket | null | undefined): string | null {
  return ticket ? 'No se puede completar: hay un ticket financiero abierto' : null
}

// ── Words ────────────────────────────────────────────────────────────────────

const KINDS: Record<FinancialTicketKind, { label: string; help: string }> = {
  plan_distinto: {
    label: 'Plan distinto al elegido',
    help: 'Finanzas suscribió al estudiante a un plan que no es el de su elección. Mientras esté abierto, el estudiante no debe pagar.',
  },
  cobro_faltante: {
    label: 'Falta un cobro',
    help: 'A la suscripción del estudiante le falta una plantilla que su elección exige. Mientras esté abierto, el estudiante no debe pagar.',
  },
  pago_fuera_de_plazo: {
    label: 'Pago fuera de plazo',
    help: 'El pago tiene fecha posterior al plazo y el cupo ya no está reservado. Hay que verlo con Finanzas.',
  },
  curso_no_abierto: {
    label: 'Curso no abierto',
    help: 'El estudiante pagó un curso intensivo que no se abrió. Hay que devolver o trasladar su pago con Finanzas.',
  },
  pago_sin_inscripcion: {
    label: 'Pago sin inscripción',
    help: 'Hay un pago de un curso intensivo sin una inscripción vigente: anulada, cancelada antes de importar el pago o nunca pedida.',
  },
}

export function kindLabel(kind: string): string {
  return KINDS[kind as FinancialTicketKind]?.label ?? kind.replaceAll('_', ' ')
}

const ANNULLED_REENROLLMENT_HELP = 'La solicitud de rematrícula anulada tiene la Cuota 1 pagada. Hay que devolver o trasladar ese pago con Finanzas.'

export function kindHelp(kind: string, source?: FinancialTicket['source']): string {
  if (kind === 'pago_sin_inscripcion' && source?.type === 'rematricula') return ANNULLED_REENROLLMENT_HELP
  return KINDS[kind as FinancialTicketKind]?.help ?? 'Revisa el caso con Finanzas.'
}

export const KIND_ITEMS = TICKET_KINDS.map((value) => ({ value, label: kindLabel(value) }))

export function financialStatus(status: FinancialTicketStatus): { label: string; variant: BadgeVariant } {
  return status === 'abierto' ? { label: 'Abierto', variant: 'warning' } : { label: 'Resuelto', variant: 'success' }
}

export function openTicketsLabel(count: number): string {
  if (count === 0) return 'No hay tickets abiertos'
  return count === 1 ? '1 ticket financiero abierto' : `${count} tickets financieros abiertos`
}

const RESOLVED_VIA = {
  reporte: 'Se cerró solo: el reporte de pagos ya coincide',
  registro: 'Lo cerró Registro',
  eleccion: 'Se cerró solo: ya no aplica porque la elección o la inscripción cambió',
}

export function resolutionText(ticket: Pick<FinancialTicket, 'resolved_via'>): string | null {
  return ticket.resolved_via ? RESOLVED_VIA[ticket.resolved_via] : null
}

export function ticketSource(ticket: Pick<FinancialTicket, 'source' | 'term_code'>): { label: string; to: string | null; action: string | null } {
  const { source, term_code: term } = ticket
  if (!source) return { label: 'Sin solicitud asociada', to: null, action: null }
  const request = source.type === 'rematricula'
  const label = `${request ? 'Rematrícula' : 'Curso intensivo'}${term ? ` ${term}` : ''}`
  if (source.id === null) {
    return !request && source.course_id != null
      ? { label, to: `/intensive-courses?course=${source.course_id}`, action: 'Ver curso' }
      : { label, to: null, action: null }
  }
  return request
    ? { label, to: requestPath(source.id), action: 'Ver solicitud' }
    : { label, to: `/intensive-courses?enrollment=${source.id}`, action: 'Ver inscripción' }
}

const money = (amount: number, cuotas: number) => `${formatBs(amount)} × ${cuotas} ${cuotas === 1 ? 'cuota' : 'cuotas'}`

function listed(names: string[]): string {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} y ${names.at(-1)}`
}

/** What the choice expects against what Finanzas subscribed, in sentences. */
export function planComparison({ expected, assigned }: Pick<FinancialTicketDetail, 'expected' | 'assigned'>) {
  const wanted = new Set(expected.map((item) => item.concept))
  const found = new Set(assigned.map((item) => item.concept))
  const extra = assigned.map((item) => item.concept)
    .filter((code): code is string => code !== null && !isChargeConcept(code) && !wanted.has(code))
  const missing = expected.filter((item) => !found.has(item.concept))
  const summary: string[] = []
  if (expected.length > 0) {
    if (extra.length > 0) summary.push(`Está suscrito a un plan que no eligió: ${listed([...new Set(extra)].map(conceptLabel))}.`)
    if (missing.length > 0) summary.push(`No tiene ninguna plantilla de: ${listed(missing.map((item) => item.label))}.`)
  }
  return {
    expected: expected.map((item) => `${item.label}: ${money(item.amount, item.cuotas)}`),
    assigned: assigned.map((item) =>
      `«${item.plantilla}» ${item.concept ? `cobra ${conceptLabel(item.concept)}` : 'no tiene concepto asignado'}: ${money(item.amount, item.cuotas)}`),
    summary,
  }
}

// ── Closing ──────────────────────────────────────────────────────────────────

export const REASON_MIN = 5
export const REASON_MAX = 500

export function resolveProblem(reason: string): string | null {
  const length = reason.trim().length
  return length < REASON_MIN || length > REASON_MAX ? `El motivo debe tener entre ${REASON_MIN} y ${REASON_MAX} caracteres.` : null
}

export function resolveConsequence(ticket: Pick<FinancialTicket, 'kind' | 'source'>): string {
  const course = ticket.source?.type === 'intensivo'
  switch (ticket.kind) {
    case 'plan_distinto':
    case 'cobro_faltante':
      return 'La solicitud sigue su curso aunque las plantillas no coincidan: se da por buena la suscripción actual y, si ya está pagada y el documento lo permite, se envía a Registro.'
    case 'pago_fuera_de_plazo':
      return course
        ? 'Solo cierra el ticket: no lo inscribe en el curso ni devuelve el pago. Anota lo acordado con Finanzas.'
        : 'Solo cierra el ticket: no recupera el cupo liberado ni devuelve el pago. Anota lo acordado con Finanzas.'
    case 'pago_sin_inscripcion':
      if (ticket.source?.type === 'rematricula') {
        return 'Solo cierra el ticket: la devolución o el traslado del pago se hace con Finanzas, fuera de este sistema. Una vez cerrado, el estudiante ya no podrá volver a elegir con ese pago. Si la anuló Registro, todavía puede reabrirla desde la solicitud.'
      }
      return 'Solo cierra el ticket: la devolución o el traslado del pago se hace con Finanzas, fuera de este sistema. Una vez cerrado, el estudiante ya no podrá usar ese pago para volver a inscribirse.'
    default:
      return 'Solo cierra el ticket: la devolución o el traslado del pago se hace con Finanzas, fuera de este sistema.'
  }
}

// ── Filters ──────────────────────────────────────────────────────────────────

export const FINANCIAL_PAGE_SIZE = 25

export interface FinancialFilters {
  status: FinancialTicketStatus | ''
  kind: FinancialTicketKind | ''
  source: TicketSourceType | ''
  /** `me`, `none` or the id of a staff member; empty for everybody. */
  assignee: string
  search: string
  page: number
}

export function emptyFinancialFilters(): FinancialFilters {
  return { status: 'abierto', kind: '', source: '', assignee: '', search: '', page: 1 }
}

export function financialQueryParams(filters: FinancialFilters): Record<string, string | number> {
  const params: Record<string, string | number> = {}
  for (const name of ['status', 'kind', 'source', 'assignee'] as const) if (filters[name]) params[name] = filters[name]
  if (filters.search.trim()) params.search = filters.search.trim()
  return { ...params, page: filters.page, page_size: FINANCIAL_PAGE_SIZE }
}

export function withFinancialFilter(filters: FinancialFilters, patch: Partial<FinancialFilters>): FinancialFilters {
  return { ...filters, page: 1, ...patch }
}
