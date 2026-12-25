// Staff side of the financial tickets (enrollment-order S5, S24).

import { conceptLabel, isChargeConcept } from './payments.ts'
import { requestPath } from './reenrollmentRequestLink.ts'
import { formatBs, type Assignee, type BadgeVariant } from './reenrollmentState.ts'

export const TICKET_KINDS = ['plan_distinto', 'cobro_faltante', 'pago_fuera_de_plazo', 'curso_no_abierto', 'pago_sin_inscripcion'] as const
export type FinancialTicketKind = (typeof TICKET_KINDS)[number]
export type FinancialTicketStatus = 'abierto' | 'resuelto'
export type TicketPayment = 'usable' | 'not_usable'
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
  /** What Registro decided about the money of a closed ticket; null for any other. */
  payment: TicketPayment | null
}

export interface ExpectedConcept { concept: string; label: string; amount: number; cuotas: number }
export interface AssignedPlantilla { concept: string | null; plantilla: string; amount: number; cuotas: number }

/** An earlier decision about the money, kept when Registro corrects it. */
export interface OutcomeDecision { payment: TicketPayment; reason: string | null; by: Assignee | null; at: string }

export interface FinancialTicketDetail extends FinancialTicket {
  expected: ExpectedConcept[]
  assigned: AssignedPlantilla[]
  payment_period: { year: number; period: number } | null
  reason: string | null
  resolved_by: Assignee | null
  history: OutcomeDecision[]
  /** False once an enrollment used the payment. */
  correctable: boolean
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
    help: 'El estudiante pagó un curso intensivo que no se abrió. Hay que ver con Finanzas qué pasa con su pago.',
  },
  pago_sin_inscripcion: {
    label: 'Pago sin inscripción',
    help: 'Hay un pago de un curso intensivo sin una inscripción confirmada: anulada, cancelada antes de importar el pago, nunca pedida o frenada porque su documento no está aprobado.',
  },
}

export function kindLabel(kind: string): string {
  return KINDS[kind as FinancialTicketKind]?.label ?? kind.replaceAll('_', ' ')
}

const UNUSED_REENROLLMENT_HELP = 'Hay dinero pagado de una rematrícula sin efecto: solicitud anulada, lugar liberado o documento sin aprobar. Hay que ver con Finanzas qué pasa con ese pago.'

export function kindHelp(kind: string, source?: FinancialTicket['source']): string {
  if (kind === 'pago_sin_inscripcion' && source?.type === 'rematricula') return UNUSED_REENROLLMENT_HELP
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

function charges(concept: string | null): string {
  if (!concept) return 'no tiene concepto asignado'
  return concept === 'intensivo' ? 'cobra un curso intensivo' : `cobra ${conceptLabel(concept)}`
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
    assigned: assigned.map((item) => `«${item.plantilla}» ${charges(item.concept)}: ${money(item.amount, item.cuotas)}`),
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

// Closing a ticket about money (S28) decides whether that payment still counts.
const MONEY_KINDS: string[] = ['pago_fuera_de_plazo', 'pago_sin_inscripcion', 'curso_no_abierto']

export function asksPayment(kind: string): boolean {
  return MONEY_KINDS.includes(kind)
}

export const PAYMENT_CHOICES: { value: TicketPayment; label: string; consequence: string }[] = [
  {
    value: 'usable', label: 'El estudiante puede usar este pago para inscribirse',
    consequence: 'Puede inscribirse con él sin pagar de nuevo. Si se liberó su lugar, puedes reabrir la solicitud, si el grupo tiene cupo.',
  },
  {
    value: 'not_usable', label: 'El pago ya no sirve para inscribirse, por ejemplo porque se devolvió',
    consequence: 'El estudiante no podrá inscribirse con este pago. Si paga de nuevo, se abre otro ticket.',
  },
]

const NOT_OPENED_USABLE = 'El pago no se descarta, pero la inscripción a un curso que no se abrió no se puede reabrir: el traslado o la devolución se ve con Finanzas.'

/** The two outcomes, with what each one means for this kind of ticket. */
export function paymentChoices(kind: string): typeof PAYMENT_CHOICES {
  if (kind !== 'curso_no_abierto') return PAYMENT_CHOICES
  return PAYMENT_CHOICES.map((choice) => (choice.value === 'usable' ? { ...choice, consequence: NOT_OPENED_USABLE } : choice))
}

export function otherOutcome(payment: TicketPayment): TicketPayment {
  return payment === 'usable' ? 'not_usable' : 'usable'
}

/** The confirmation of a correction: what was decided, what it becomes and what that means. */
export function correctionSummary(ticket: Pick<FinancialTicket, 'kind' | 'payment'>, reason: string) {
  const before = ticket.payment ?? 'usable'
  const after = otherOutcome(before)
  return {
    title: 'Corregir el resultado del pago', confirmLabel: 'Corregir resultado',
    tone: after === 'not_usable' ? 'destructive' as const : 'default' as const,
    rows: [
      { label: 'Antes', value: paymentOutcome(before)! }, { label: 'Ahora', value: paymentOutcome(after)! },
      { label: 'Motivo', value: reason.trim() },
    ],
    consequence: paymentChoices(ticket.kind).find((choice) => choice.value === after)!.consequence,
  }
}

export function resolveConsequence(ticket: Pick<FinancialTicket, 'kind'>): string {
  return asksPayment(ticket.kind)
    ? 'La devolución o el traslado del dinero se hace con Finanzas, fuera de este sistema. Aquí solo queda anotado si ese pago todavía sirve.'
    : 'La solicitud sigue su curso aunque las plantillas no coincidan: se da por buena la suscripción actual y, si ya está pagada y el documento lo permite, se envía a Registro.'
}

export function resolveBlockReason(kind: string, reason: string, payment: TicketPayment | null): string | null {
  return resolveProblem(reason) ?? (asksPayment(kind) && !payment ? 'Elige qué pasa con el pago.' : null)
}

/** The body of the resolve call: only the money kinds say what happens to the payment. */
export function resolvePayload(kind: string, reason: string, payment: TicketPayment | null): { reason: string; payment?: TicketPayment } {
  return { reason: reason.trim(), ...(asksPayment(kind) && payment ? { payment } : {}) }
}

export function paymentOutcome(payment: TicketPayment | null | undefined): string | null {
  if (!payment) return null
  return payment === 'usable' ? 'El pago quedó disponible para inscribirse' : 'El pago ya no sirve para inscribirse'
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
