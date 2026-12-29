// Staff side of intensive enrollment tickets: types, payment and action rules, and the cross-course filters.

import type { StaffCourseStatus } from './intensiveCourses.ts'
import { formatBs, requestStatus, type Assignee, type BadgeVariant, type RequestEvent, type RequestStatusValue, type SheetTone } from './reenrollmentState.ts'

/** `por_pagar` is a request waiting for its payment: not an enrollment yet. */
export type TicketStatus = RequestStatusValue | 'por_pagar'
export type TicketPaymentStatus = 'pagado' | 'pendiente' | 'sin_control'
export type TicketObservationReason = 'documentos' | 'pago_pendiente' | 'otro'

export interface TicketPayment {
  status: TicketPaymentStatus
  amount: number | null
  plantilla: string | null
  /** Spanish sentence of the server («Te falta pagar 1.600 Bs»). */
  label?: string
  /** Where the student pays. */
  url?: string
}

export interface TicketObservation {
  /** documentos, pago_pendiente, otro, or curso_cancelado for the enrollments of a cancelled course. */
  reason: string
  label?: string
  message: string
}

export interface Ticket {
  id: number
  course: { id: number; term_code: string; subject: { id: number; code: string; name: string } }
  student: { id: number; full_name: string; document_number: string }
  status: TicketStatus
  observation: TicketObservation | null
  payment: TicketPayment
  assignee: Assignee | null
  enrolled_at: string
  handled_at: string | null
  /** Paid on time and still waiting for the document. */
  held_by_document?: boolean
}

export interface TicketDetail extends Ticket { events: RequestEvent[] }

export interface TicketPage { items: Ticket[]; total: number; page: number; page_size: number }

/** A request that already paid and is not enrolled yet (its document, a late payment) waits for something else. */
export function ticketStatusView(status: TicketStatus, payment?: TicketPaymentStatus): { label: string; variant: BadgeVariant } {
  if (status !== 'por_pagar') return requestStatus(status)
  return { label: payment === 'pagado' ? 'En espera' : 'Esperando pago', variant: 'info' }
}

// ── Payment ──────────────────────────────────────────────────────────────────

const PAYMENT_BADGES: Record<TicketPaymentStatus, { label: string; variant: BadgeVariant }> = {
  pagado: { label: 'Pagado', variant: 'success' },
  pendiente: { label: 'Pendiente', variant: 'warning' },
  sin_control: { label: 'Sin control', variant: 'outline' },
}

export function ticketPaymentBadge(payment: Pick<TicketPayment, 'status'>) {
  return PAYMENT_BADGES[payment.status]
}

/** «1.600 Bs» next to the badge when the server knows the amount. */
export function ticketPaymentAmount(payment: Pick<TicketPayment, 'amount'>): string | null {
  return payment.amount === null ? null : formatBs(payment.amount)
}

export function ticketPaymentNote(payment: Pick<TicketPayment, 'label'>): string | null {
  return payment.label ?? null
}

export function ticketPaymentTone(status: TicketPaymentStatus): SheetTone {
  return { pagado: 'success', pendiente: 'warning', sin_control: 'neutral' }[status] as SheetTone
}

// ── Actions ──────────────────────────────────────────────────────────────────

export const TICKET_OBSERVATION_REASONS: { value: TicketObservationReason; label: string }[] = [
  { value: 'documentos', label: 'Documentos' },
  { value: 'pago_pendiente', label: 'Pago pendiente' },
  { value: 'otro', label: 'Otro' },
]

/** The observe form sends only with a reason chosen by Registro and a message of 5+ characters. */
export function observationReady(reason: TicketObservationReason | '', message: string): boolean {
  return reason !== '' && message.trim().length >= 5
}

/** Why «Enviar observación» is off, or null when it is allowed (same rule as `observationReady`). */
export function observationBlockReason(reason: TicketObservationReason | '', message: string): string | null {
  if (reason === '') return 'Elige el motivo para enviar la observación.'
  if (message.trim().length < 5) return 'Escribe el mensaje para el estudiante (al menos 5 caracteres).'
  return null
}

/**
 * Why «Marcar como realizada» is off, or null when it is allowed. The course status comes from the course query
 * and is left out while it loads; the server still answers 409 with its own message.
 */
export function completeBlockReason(ticket: Pick<Ticket, 'status' | 'payment'>, courseStatus: StaffCourseStatus | undefined): string | null {
  if (ticket.status !== 'pendiente') return null
  if (courseStatus === 'cancelled') return 'El curso fue cancelado'
  if (courseStatus === 'open') return 'El curso sigue abierto: confírmalo antes de marcar la inscripción como realizada'
  if (ticket.payment.status === 'sin_control') return 'Sin control de pagos: indica la plantilla del curso e importa el reporte de pagos'
  if (ticket.payment.status === 'pendiente') return 'Falta el pago: no figura en el reporte importado de la plantilla del curso'
  return null
}

/**
 * Whether «Reabrir» is offered: an observed or completed ticket, and an annulled or cancelled one with its payment. The
 * server says why when that payment cannot be used.
 */
export function canReopen(ticket: Pick<Ticket, 'status' | 'payment'>): boolean {
  if (ticket.status === 'anulada') return ticket.payment.status === 'pagado'
  return ticket.status === 'observada' || ticket.status === 'realizada'
}

export function reopenBlockReason(ticket: Pick<Ticket, 'status'>, courseStatus: StaffCourseStatus | undefined): string | null {
  return ticket.status === 'anulada' && courseStatus === 'cancelled'
    ? 'El curso no se abrió: no se puede reabrir la inscripción. Resuelve el pago con Finanzas (devolución o traslado) y ciérralo en su ticket.'
    : null
}

// ── Filters across courses ───────────────────────────────────────────────────

export const TICKET_PAGE_SIZE = 25

export interface TicketFilters {
  term_code: string
  course_id: string
  status: TicketStatus | ''
  payment: TicketPaymentStatus | ''
  search: string
  /** `me`, `none` or the id of a staff member; empty for everybody. */
  assignee: string
  page: number
}

export function emptyTicketFilters(): TicketFilters {
  return { term_code: '', course_id: '', status: '', payment: '', search: '', assignee: '', page: 1 }
}

export function ticketQueryParams(filters: TicketFilters): Record<string, string | number> {
  const params: Record<string, string | number> = {}
  if (filters.term_code.trim()) params.term_code = filters.term_code.trim()
  if (filters.course_id) params.course_id = Number(filters.course_id)
  if (filters.status) params.status = filters.status
  if (filters.payment) params.payment = filters.payment
  if (filters.search.trim()) params.search = filters.search.trim()
  if (filters.assignee) params.assignee = filters.assignee
  params.page = filters.page
  params.page_size = TICKET_PAGE_SIZE
  return params
}

const ALL_COURSES = 'all'

type CourseOption = { id: number; term_code: string; subject: { code: string } }

function inTerm(course: Pick<CourseOption, 'term_code'>, term: string): boolean {
  const wanted = term.trim().toUpperCase()
  return !wanted || course.term_code.toUpperCase().startsWith(wanted)
}

/** Options of the «Curso» filter: only the courses of the period typed in the «Período» filter. */
export function ticketCourseItems(courses: CourseOption[] | undefined, term: string): { value: string; label: string }[] {
  return [
    { value: ALL_COURSES, label: 'Todos los cursos' },
    ...(courses ?? []).filter((course) => inTerm(course, term))
      .map((course) => ({ value: String(course.id), label: `${course.subject.code} · ${course.term_code}` })),
  ]
}

/**
 * Any filter change goes back to the first page; a new period drops the chosen course when it belongs to another period.
 * Without the course list the course is always dropped, as it cannot be checked.
 */
export function withTicketFilter(filters: TicketFilters, patch: Partial<TicketFilters>, courses?: CourseOption[]): TicketFilters {
  const next = { ...filters, ...patch }
  if (!('page' in patch)) next.page = 1
  if ('term_code' in patch && patch.term_code !== filters.term_code && next.course_id) {
    const chosen = courses?.find((course) => String(course.id) === next.course_id)
    if (!chosen || !inTerm(chosen, next.term_code)) next.course_id = ''
  }
  return next
}

export function ticketPagination(page: number, pageSize: number, total: number) {
  const pages = Math.max(1, Math.ceil(total / pageSize))
  return { pages, hasPrev: page > 1, hasNext: page < pages, label: `Página ${page} de ${pages}` }
}

// ── Board (S53) ──────────────────────────────────────────────────────────────

export const INTENSIVE_COLUMN_LABELS: Record<TicketStatus, string> = {
  por_pagar: 'Esperando pago', pendiente: 'Pendiente', observada: 'Observada', realizada: 'Realizada', anulada: 'Anulada',
}

export function intensiveColumns(showCancelled: boolean): TicketStatus[] {
  const columns: TicketStatus[] = ['por_pagar', 'pendiente', 'observada', 'realizada']
  return showCancelled ? [...columns, 'anulada'] : columns
}

/** A column is one status under the other filters of the list. */
export function intensiveColumnFilters(column: TicketStatus, filters: TicketFilters): TicketFilters {
  return { ...filters, status: column, page: 1 }
}

/** The payment moves the waiting requests, and an annulled one without it goes nowhere. */
export function canDragTicket(ticket: Pick<Ticket, 'status' | 'payment'>): boolean {
  return ticket.status !== 'por_pagar' && (ticket.status !== 'anulada' || canReopen(ticket))
}

export function heldText(ticket: Pick<Ticket, 'held_by_document'>): string | null {
  return ticket.held_by_document ? 'Detenida por su documento' : null
}

export type TicketDropAction =
  | { kind: 'none' | 'complete' | 'observe' | 'reopen' }
  | { kind: 'refuse'; reason: string }

/** What dropping a request on a column asks for: only what its sheet offers in its state. */
export function intensiveDropAction(
  ticket: Pick<Ticket, 'status' | 'payment'>, to: TicketStatus, courseStatus: StaffCourseStatus | undefined,
): TicketDropAction {
  const from = ticket.status
  const refuse = (reason: string): TicketDropAction => ({ kind: 'refuse', reason })
  if (from === to) return { kind: 'none' }
  if (from === 'por_pagar' || to === 'por_pagar') return refuse('Las solicitudes de «Esperando pago» las mueve el pago: no se mueven a mano.')
  if (to === 'anulada') return refuse('El tablero no anula solicitudes: ábrela y usa «Anular».')
  if (from === 'anulada') {
    if (to !== 'pendiente') return refuse('Primero reábrela: suéltala en «Pendiente».')
    if (!canReopen(ticket)) return refuse('Solo se reabre una solicitud anulada que tiene su pago registrado.')
    const blocked = reopenBlockReason(ticket, courseStatus)
    return blocked ? refuse(blocked) : { kind: 'reopen' }
  }
  if (to === 'pendiente') return { kind: 'reopen' }
  if (from !== 'pendiente') {
    return refuse(to === 'realizada'
      ? 'Reábrela como pendiente antes de marcarla como realizada.'
      : 'Reábrela como pendiente antes de observarla.')
  }
  if (to === 'observada') return { kind: 'observe' }
  const blocked = completeBlockReason(ticket, courseStatus)
  return blocked ? refuse(blocked) : { kind: 'complete' }
}
