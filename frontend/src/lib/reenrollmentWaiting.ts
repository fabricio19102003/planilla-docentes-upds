// Staff side of the requests that wait for their payment (enrollment-order S15-S17, S20).

import { formatDateInBolivia } from './boliviaDates.ts'
import {
  formatBs, type BadgeVariant, type ObservationReason, type PaymentDue, type ReenrollmentWindow,
} from './reenrollmentState.ts'
import type { ToPay } from './studentReenrollmentTypes.ts'

export const WAITING_PAGE_SIZE = 25
const FREE = 'Sin costo'

export interface WaitingRow {
  id: number
  student_id: number
  document_number: string
  full_name: string
  is_foreign: boolean
  target_semester: number
  main_group_code: string
  main_group_shift: string
  plan: { category: string | null; label: string | null }
  /** Lines of the plan that is charged in place of the chosen one. */
  charged_instead: string[]
  first_payment: PaymentDue | null
  /** What the student still owes, with what the payment report demands besides the choice. */
  to_pay: ToPay | null
  term_ends_on: string | null
  paused_reason: 'ticket' | 'documento' | 'mapeo' | 'plazo_vencido' | null
  /** The last day passed without everything paid by then. */
  term_over: boolean
  chosen_at: string
}

export interface WaitingList {
  window: ReenrollmentWindow | null
  items: WaitingRow[]
  total: number
  page: number
  page_size: number
  /** Requests whose payment is in a plantilla without a concept. */
  waiting_for_mapping: number
}

export function mappingWaitText(count: number | undefined): string | null {
  if (!count) return null
  return count === 1
    ? '1 solicitud pagó y espera que asignes el concepto de una plantilla.'
    : `${count} solicitudes pagaron y esperan que asignes el concepto de una plantilla.`
}

export function waitingQueryParams(windowId: number, search: string, page: number): Record<string, string | number> {
  const term = search.trim()
  return { window_id: windowId, page, page_size: WAITING_PAGE_SIZE, ...(term ? { search: term } : {}) }
}

export function seatTermView(row: Pick<WaitingRow, 'term_ends_on' | 'paused_reason'>, today: string): { label: string; variant: BadgeVariant } {
  if (row.paused_reason === 'plazo_vencido') return { label: 'Decide Registro: el plazo terminó', variant: 'error' }
  if (row.paused_reason === 'ticket') return { label: 'Plazo detenido: ticket financiero abierto', variant: 'error' }
  if (row.paused_reason === 'mapeo') return { label: 'Plazo detenido: falta el concepto de una plantilla', variant: 'error' }
  if (row.paused_reason === 'documento' || !row.term_ends_on) return { label: 'Plazo detenido: documento en revisión', variant: 'outline' }
  if (row.term_ends_on === today) return { label: 'Reserva hasta hoy', variant: 'warning' }
  return row.term_ends_on > today
    ? { label: `Reserva hasta el ${formatDateInBolivia(row.term_ends_on)}`, variant: 'info' }
    : { label: `Plazo vencido el ${formatDateInBolivia(row.term_ends_on)}: espera un corte completo`, variant: 'warning' }
}

export function firstPaymentText(due: PaymentDue | null): string {
  if (!due) return '—'
  return due.amount === 0 ? FREE : formatBs(due.amount)
}

export function owedView(
  { to_pay: toPay, first_payment: first, paused_reason: paused, term_over: over }:
  Pick<WaitingRow, 'to_pay' | 'first_payment'> & Partial<Pick<WaitingRow, 'paused_reason' | 'term_over'>>,
): { amount: string; detail: string[] } {
  if (!toPay) {
    return paused === 'ticket' || paused === 'mapeo' || paused === 'plazo_vencido'
      ? { amount: '—', detail: ['En revisión: no se le pide pagar'] }
      : { amount: firstPaymentText(first), detail: [] }
  }
  if (toPay.complete || toPay.amount === 0) {
    const free = toPay.lines.length > 0 && toPay.lines.every((line) => line.amount === 0)
    return { amount: free ? FREE : 'Nada', detail: [over ? 'Pagó después del plazo: Registro lo revisará' : 'Todo pagado, en validación'] }
  }
  const paid = toPay.lines.filter((line) => line.state === 'paid').reduce((sum, line) => sum + line.amount, 0)
  const missing = toPay.lines.filter((line) => line.state === 'pending').map((line) => line.label)
  return { amount: formatBs(toPay.amount), detail: paid > 0 ? [...missing, `Ya pagó ${formatBs(paid)}`] : missing }
}

/** «Cambio de materias» unlocks a choice the student can only change while the window is open. */
export function subjectChangeBlock(reason: ObservationReason | '', windowOpen: boolean | undefined): string | null {
  return reason === 'cambio_materias' && windowOpen === false
    ? 'La rematrícula está cerrada: el estudiante ya no podría cambiar su elección.'
    : null
}

// ── Window days ──────────────────────────────────────────────────────────────

export const DEFAULT_SEAT_DAYS = 3
export const DEFAULT_PAYMENT_DAYS = 5

function within(value: string, low: number, high: number): boolean {
  return /^\d+$/.test(value) && Number(value) >= low && Number(value) <= high
}

export function windowDaysProblem(seatDays: string, paymentDays: string): string | null {
  if (!within(seatDays, 1, 30)) return 'Los días de reserva van de 1 a 30.'
  if (!within(paymentDays, 0, 60)) return 'Los días para pagar van de 0 a 60.'
  return null
}

export function addDays(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10)
}

const days = (value: string) => `${value} ${value === '1' ? 'día' : 'días'}`

/** What the two numbers of the window form mean; null while they are not valid. */
export function windowDaysText(seatDays: string, paymentDays: string, endsOn: string): string | null {
  if (windowDaysProblem(seatDays, paymentDays)) return null
  const payment = endsOn
    ? `Se puede pagar hasta el ${formatDateInBolivia(addDays(endsOn, Number(paymentDays)))}, ${days(paymentDays)} después del cierre.`
    : `Se puede pagar ${days(paymentDays)} después del cierre.`
  return `Cada elección reserva el cupo ${days(seatDays)}. ${payment}`
}

export function observationHint(reason: ObservationReason | ''): string | null {
  return reason === 'cambio_materias'
    ? 'Esta observación desbloquea la elección: el estudiante puede cambiar sus materias y conserva el cupo.'
    : null
}
