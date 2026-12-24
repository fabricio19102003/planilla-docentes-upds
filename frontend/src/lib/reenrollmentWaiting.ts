// Staff side of the requests that wait for their payment (enrollment-order S15-S17, S20).

import { formatDateInBolivia } from './boliviaDates.ts'
import {
  OBSERVATION_REASONS, formatBs, observationBlockReason as sharedBlockReason, observationReady as sharedReady,
  type BadgeVariant, type ObservationReason, type PaymentDue, type ReenrollmentWindow,
} from './reenrollmentState.ts'

export const WAITING_PAGE_SIZE = 25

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
  first_payment: PaymentDue | null
  term_ends_on: string | null
  paused_reason: 'ticket' | 'documento' | null
  chosen_at: string
}

export interface WaitingList {
  window: ReenrollmentWindow | null
  items: WaitingRow[]
  total: number
  page: number
  page_size: number
}

export function waitingQueryParams(windowId: number, search: string, page: number): Record<string, string | number> {
  const term = search.trim()
  return { window_id: windowId, page, page_size: WAITING_PAGE_SIZE, ...(term ? { search: term } : {}) }
}

export function seatTermView(row: Pick<WaitingRow, 'term_ends_on' | 'paused_reason'>, today: string): { label: string; variant: BadgeVariant } {
  if (row.paused_reason === 'ticket') return { label: 'Plazo detenido: ticket financiero abierto', variant: 'error' }
  if (row.paused_reason === 'documento' || !row.term_ends_on) return { label: 'Plazo detenido: documento en revisión', variant: 'outline' }
  if (row.term_ends_on === today) return { label: 'Reserva hasta hoy', variant: 'warning' }
  return row.term_ends_on > today
    ? { label: `Reserva hasta el ${formatDateInBolivia(row.term_ends_on)}`, variant: 'info' }
    : { label: `Venció el ${formatDateInBolivia(row.term_ends_on)}: espera un corte completo`, variant: 'warning' }
}

export function firstPaymentText(due: PaymentDue | null): string {
  return due ? formatBs(due.amount) : '—'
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

/** What Registro can choose when observing: «Cambio de materias» also lets the student change the choice. */
export type StaffObservationReason = ObservationReason | 'cambio_materias'

export const STAFF_OBSERVATION_REASONS: { value: StaffObservationReason; label: string }[] = [
  ...OBSERVATION_REASONS,
  { value: 'cambio_materias', label: 'Cambio de materias' },
]

// The shared rules only ask that some reason was chosen; which one does not matter to them.
export const observationReady = (reason: StaffObservationReason | '', message: string) => sharedReady(reason as ObservationReason | '', message)
export const observationBlockReason = (reason: StaffObservationReason | '', message: string) => sharedBlockReason(reason as ObservationReason | '', message)

export function observationHint(reason: StaffObservationReason | ''): string | null {
  return reason === 'cambio_materias'
    ? 'Esta observación desbloquea la elección: el estudiante puede cambiar sus materias y conserva el cupo.'
    : null
}
