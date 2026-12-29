// Pure helpers of the Registro board and the period metrics of re-enrollment requests.

import { formatDateInBolivia } from './boliviaDates.ts'
import { kindLabel } from './financialTickets.ts'
import { paymentBlockReason, type Assignee, type InboxFilters, type InboxRow, type RequestEvent, type RequestStatusValue, type WindowMetrics } from './reenrollmentState.ts'

export const BOARD_COLUMNS: RequestStatusValue[] = ['pendiente', 'observada', 'realizada', 'anulada']
/** The columns of the board: «Anulada» (the student's own cancellations, usually empty) shows only when asked. */
export function boardColumns(showCancelled: boolean): RequestStatusValue[] {
  return showCancelled ? BOARD_COLUMNS : BOARD_COLUMNS.filter((status) => status !== 'anulada')
}

/** How many filters of the inbox are in force: the status only counts in the table (the board always shows every status). */
export function activeFilterCount(filters: Pick<InboxFilters, 'status' | 'semester' | 'search' | 'foreign' | 'assignee' | 'group'>, view: InboxView): number {
  const active = [
    view === 'table' && filters.status !== '',
    filters.semester !== '',
    filters.group !== undefined && filters.group !== '',
    filters.foreign !== 'all',
    filters.assignee !== undefined && filters.assignee !== '',
    filters.search.trim() !== '',
  ]
  return active.filter(Boolean).length
}

export const BOARD_PAGE_SIZE = 30
export type InboxView = 'board' | 'table'
export const VIEW_STORAGE_KEY = 'reenrollment-inbox-view'

export type DropAction =
  | { kind: 'none' }
  | { kind: 'complete' }
  | { kind: 'observe' }
  | { kind: 'reopen' }
  | { kind: 'refuse'; reason: string }

/** What dropping a card of column ``from`` on column ``to`` asks for; the API keeps enforcing every rule. */
export function dropAction(from: RequestStatusValue, to: RequestStatusValue): DropAction {
  if (from === to) return { kind: 'none' }
  if (from === 'anulada') return { kind: 'refuse', reason: 'La solicitud está anulada y el tablero no la mueve: ábrela para ver si se puede reabrir.' }
  if (to === 'anulada') {
    return {
      kind: 'refuse',
      reason: from === 'realizada'
        ? 'Para anular una rematrícula realizada, ábrela, reábrela como pendiente y usa «Anular».'
        : 'El tablero no anula solicitudes: ábrela y usa «Anular».',
    }
  }
  if (to === 'realizada') return { kind: 'complete' }
  if (to === 'observada') return { kind: 'observe' }
  return { kind: 'reopen' }
}

/** Why a card cannot be completed from the board (documents, payment), as the sheet words it; null when it can. */
export function boardCompleteBlock(
  row: Pick<InboxRow, 'is_foreign' | 'migration_regularizado' | 'payment'> & Partial<Pick<InboxRow, 'unscheduled_count'>>,
): string | null {
  if (row.is_foreign && row.migration_regularizado === false) {
    return 'Documentos migratorios pendientes. Regístralos desde el detalle del estudiante antes de marcarla como realizada.'
  }
  const payment = paymentBlockReason(row.payment)
  if (payment) return payment
  return (row.unscheduled_count ?? 0) > 0 ? 'Asigna grupo a las materias de recursado' : null
}

export function parseView(value: string | null): InboxView {
  return value === 'table' ? 'table' : 'board'
}

export function assigneeLabel(assignee: Assignee | null | undefined): string {
  return assignee ? assignee.full_name : 'Sin asignar'
}

/** What to say when a move takes a ticket from somebody else (or frees theirs); null when it was nobody's or mine. */
export function takenFromNote(previous: Assignee | null | undefined, { userId, freed = false }: { userId: number | undefined; freed?: boolean }): string | null {
  if (!previous || userId === undefined || previous.id === userId) return null
  return `Antes estaba a cargo de ${previous.full_name}; ${freed ? 'quedó sin responsable' : 'ahora está a tu cargo'}.`
}

/** Whether the next «Tomar» makes sense: nobody has the ticket yet or somebody else does. */
/** Who is responsible now. `expectedUserId` goes only when taking: who the screen showed, so the server refuses if
 * somebody else took it meanwhile. Choosing somebody on purpose leaves it out. */
export interface AssigneeChange { userId: number | null; expectedUserId?: number | null }

export function assigneeBody({ userId, expectedUserId }: AssigneeChange) {
  return { user_id: userId, ...(expectedUserId === undefined ? {} : { expected_user_id: expectedUserId }) }
}

export function canTake(assignee: Assignee | null | undefined, currentUserId: number | undefined): boolean {
  return currentUserId !== undefined && assignee?.id !== currentUserId
}

/** «Ver más» page to load next, or undefined when the column is complete. */
export function nextBoardPage(page: number, pageSize: number, total: number): number | undefined {
  return page * pageSize < total ? page + 1 : undefined
}

/** Median time to handle a request: minutes under an hour, hours under two days, days beyond; «—» when unknown. */
export function medianLabel(hours: number | null): string {
  if (hours === null) return '—'
  const number = (value: number) => value.toLocaleString('es-BO', { maximumFractionDigits: 1 })
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`
  if (hours < 48) return `${number(hours)} h`
  return `${number(hours / 24)} días`
}

/** «2026-12-10» to «10/12». */
export function shortDay(date: string): string {
  const [, month, day] = date.split('-')
  return `${day}/${month}`
}

export function completedChartData(metrics: Pick<WindowMetrics, 'completed_per_day'>): { day: string; count: number }[] {
  return metrics.completed_per_day.map((entry) => ({ day: shortDay(entry.date), count: entry.count }))
}

const PAYMENT_CHART_LABELS = { al_dia: 'Al día', no_al_dia: 'Con pagos pendientes', sin_configurar: 'Sin controlar' } as const
const PAYMENT_CHART_FILL = { al_dia: 'var(--color-success)', no_al_dia: 'var(--color-destructive)', sin_configurar: 'var(--color-muted-foreground)' } as const

export function paymentChartData(metrics: Pick<WindowMetrics, 'pending_by_payment'>) {
  return (Object.keys(PAYMENT_CHART_LABELS) as (keyof typeof PAYMENT_CHART_LABELS)[]).map((state) => ({
    state, label: PAYMENT_CHART_LABELS[state], count: metrics.pending_by_payment[state], fill: PAYMENT_CHART_FILL[state],
  }))
}

export interface MetricTile { key: string; label: string; value: string; hint?: string }

export function metricTiles(metrics: WindowMetrics): MetricTile[] {
  return [
    { key: 'pendiente', label: 'Pendientes', value: String(metrics.by_status.pendiente) },
    { key: 'observada', label: 'Observadas', value: String(metrics.by_status.observada) },
    { key: 'realizada', label: 'Realizadas', value: String(metrics.by_status.realizada) },
    { key: 'anulada', label: 'Anuladas', value: String(metrics.by_status.anulada) },
    { key: 'sin-asignar', label: 'Pendientes sin asignar', value: String(metrics.pending_unassigned) },
    { key: 'mediana', label: 'Mediana de atención', value: medianLabel(metrics.median_hours_to_handle), hint: 'Desde el último envío hasta que Registro la marcó como realizada u observada' },
  ]
}

const EVENT_LABELS: Record<RequestEvent['kind'], string> = {
  submitted: 'Envió la solicitud',
  resubmitted: 'Reenvió la solicitud',
  cancelled: 'Anuló la solicitud',
  completed: 'Marcó la solicitud como realizada',
  observed: 'Observó la solicitud',
  reopened: 'Reabrió la solicitud',
  assigned: 'Asignó la solicitud',
  unassigned: 'Quitó el responsable',
  note: 'Nota interna',
  scheduled: 'Asignó un grupo',
  chosen: 'Eligió grupo y materias',
  expired: 'Se liberó el cupo',
  payment_validated: 'Pago validado: se envió a Registro',
  plan_ticket_opened: 'Abrió un ticket financiero',
  plan_ticket_resolved: 'Cerró un ticket financiero',
  annulled: 'Anuló la solicitud',
  term_extended: 'Dio más plazo',
}

/** One line of the history: «Ana Pérez · Observó la solicitud (Pago pendiente)». */
export function eventTitle(event: Pick<RequestEvent, 'kind' | 'actor_name' | 'details'>): string {
  const details = event.details ?? {}
  let suffix = ''
  if (event.kind === 'observed' && typeof details.label === 'string') suffix = ` (${details.label})`
  if (event.kind === 'assigned' && typeof details.assignee_name === 'string') suffix = ` a ${details.assignee_name}`
  if (event.kind === 'term_extended' && typeof details.last_payment_day === 'string') suffix = ` hasta el ${formatDateInBolivia(details.last_payment_day)}`
  if (event.kind === 'expired' && typeof details.last_payment_day === 'string') suffix = `: no pagó hasta el ${formatDateInBolivia(details.last_payment_day)}`
  if ((event.kind === 'plan_ticket_opened' || event.kind === 'plan_ticket_resolved') && typeof details.kind === 'string') suffix = ` (${kindLabel(details.kind)})`
  return `${event.actor_name} · ${EVENT_LABELS[event.kind]}${suffix}`
}
