// Pure rules of the order document → choice → payment → request: the seat, what to pay and when to ask again.
// No React and no alias imports, so node --test can run them.

import { tEs, type Translate } from '../i18n/student/core.ts'
import { formatDateInBolivia } from './boliviaDates.ts'
import { formatBs, type PaymentSummary } from './reenrollmentState.ts'
import type { FirstPayment, Seat, StudentGates } from './studentReenrollmentTypes.ts'

/** How often the portal asks again while something outside it may change. */
export const STUDENT_REFETCH_MS = 60_000

/** The last day a new choice keeps its seat: today plus the days of the window, never after the payment deadline. */
export function seatEndsOn(today: string, seatDays: number, deadline: string): string {
  const [year, month, day] = today.split('-').map(Number)
  const end = new Date(Date.UTC(year, month - 1, day + seatDays)).toISOString().slice(0, 10)
  return end < deadline ? end : deadline
}

interface RefreshableView {
  request: { status: string } | null
  gates?: Pick<StudentGates, 'document_status'>
}

/** Ask again only while the document is in review or a choice waits for its payment. */
export function reenrollmentRefetchInterval(view: RefreshableView | undefined): number | false {
  if (!view) return false
  return view.request?.status === 'por_pagar' || view.gates?.document_status === 'en_revision' ? STUDENT_REFETCH_MS : false
}

export interface WaitingPaymentInput {
  window: { is_open: boolean } | null
  request: { status: string; seat?: Seat | null; snapshot?: { first_payment?: FirstPayment | null } } | null
  gates: StudentGates
  first_payment?: FirstPayment | null
  financial_message?: string | null
  payment?: Pick<PaymentSummary, 'status' | 'reasons'>
}

export interface WaitingPayment {
  /** `due`: pay it; `hold`: do not pay yet; `paid`: a payment is registered and Registro is validating it. */
  tone: 'due' | 'hold' | 'paid'
  title: string
  amount: string | null
  lines: { label: string; amount: string }[]
  /** Formatted last day to pay; null while the term is stopped. */
  lastDay: string | null
  notes: string[]
  /** What the last payment report says is still owed besides this payment. */
  reasons: string[]
  showLink: boolean
  canEdit: boolean
  canCancel: boolean
}

/** «Por pagar»: what a waiting choice has to pay, until when, or why not yet. Null for any other request. */
export function waitingPayment(view: WaitingPaymentInput, t: Translate = tEs): WaitingPayment | null {
  const { request, gates, window } = view
  if (!request || request.status !== 'por_pagar') return null
  // The first payment of the choice as it was reserved, never the `due` of the report.
  const first = request.seat?.first_payment ?? request.snapshot?.first_payment ?? view.first_payment ?? null
  const lastDay = request.seat?.term_ends_on ? formatDateInBolivia(request.seat.term_ends_on) : null
  const open = window?.is_open ?? false
  const base = {
    amount: first ? formatBs(first.amount) : null,
    lines: (first?.lines ?? []).map((line) => ({ label: line.label, amount: formatBs(line.amount) })),
    lastDay,
    reasons: view.payment?.status === 'no_al_dia' ? view.payment.reasons : [],
    canEdit: gates.can_edit === true,
    canCancel: gates.can_cancel === true,
  }
  const hold = (notes: string[]): WaitingPayment => ({ ...base, tone: 'hold', title: t('due.hold'), notes, showLink: false })
  if (gates.step === 'revision_pago') {
    return hold([view.financial_message ?? t('due.holdReview'), ...(lastDay ? [] : [t('due.paused')])])
  }
  if (gates.step === 'documento' && gates.is_foreign && gates.document_status === 'en_revision') return hold([t('due.holdDocument')])

  const paid = gates.payment_registered === true
  const notes: string[] = []
  if (gates.step === 'documento') notes.push(t('due.uploadAgain'))
  if (paid) notes.push(t('due.paidNote'))
  else if (!open && lastDay) notes.push(t('due.closed', { date: lastDay }))
  if (!lastDay) notes.push(view.financial_message ?? t('due.paused'))
  return { ...base, tone: paid ? 'paid' : 'due', title: t(paid ? 'due.paidTitle' : 'due.title'), notes, showLink: true }
}
