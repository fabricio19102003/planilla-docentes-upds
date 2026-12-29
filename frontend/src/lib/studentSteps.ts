// Pure rules of the order document → choice → payment → request: the seat, what to pay and when to ask again.
// No React and no alias imports, so node --test can run them.

import { tEs, type MessageKey, type Translate } from '../i18n/student/core.ts'
import { formatDateInBolivia } from './boliviaDates.ts'
import { formatBs, type PaymentSummary } from './reenrollmentState.ts'
import type { FirstPayment, Seat, StudentGates, ToPay, ToPayLine } from './studentReenrollmentTypes.ts'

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
  changes?: { current: { status: string } | null } | null
}

/** Ask again only while the document is in review, a choice waits for its payment or a change waits for Registro. */
export function reenrollmentRefetchInterval(view: RefreshableView | undefined): number | false {
  if (!view) return false
  const waiting = view.request?.status === 'por_pagar' || view.gates?.document_status === 'en_revision' || view.changes?.current?.status === 'pendiente'
  return waiting ? STUDENT_REFETCH_MS : false
}

export interface WaitingPaymentInput {
  window: { is_open: boolean } | null
  request: {
    status: string; observation_reason?: string | null; seat?: Seat | null; snapshot?: { first_payment?: FirstPayment | null }
  } | null
  gates: StudentGates
  first_payment?: FirstPayment | null
  to_pay?: ToPay | null
  financial_status?: string
  financial_message?: string | null
  payment?: Pick<PaymentSummary, 'status' | 'reasons' | 'paid'>
}

export interface PaymentLine {
  label: string
  amount: string
  /** Demanded by the payment report besides the choice. */
  fromReport: boolean
}

export interface WaitingPayment {
  /** `due`: pay what is missing; `hold`: do not pay yet; `paid`: nothing is missing and Registro is validating it. */
  tone: 'due' | 'hold' | 'paid'
  title: string
  amountLabel: string
  amount: string | null
  /** Heading of the settled lines of `to_pay`. */
  paidTitle: string
  /** What is pending (without `to_pay`, the whole first payment). */
  lines: PaymentLine[]
  paidLines: PaymentLine[]
  /** Formatted last day to pay; null while the term is stopped. */
  lastDay: string | null
  notes: string[]
  /** What the last payment report says is still owed besides this payment (only without `to_pay`). */
  reasons: string[]
  showLink: boolean
  /** The card offers the guided upload: a lapsed document holds the request and the student has to send it again. */
  upload: boolean
  canEdit: boolean
  canCancel: boolean
}

const PLAN_LINE = /^Cuota 1 del plan (.+)$/
const PLAN_NAMES: Record<string, MessageKey> = {
  'Sin beca': 'scholarship.sin_beca', 'Beca Desafío': 'scholarship.desafio', 'Beca Fundador': 'scholarship.fundador',
}

/** The lines the server writes in Spanish for a plan, in the student's language; any other label as it came. */
export function paymentLineLabel(label: string, t: Translate = tEs): string {
  const plan = PLAN_LINE.exec(label)?.[1]
  if (plan) return t('line.plan', { plan: Object.hasOwn(PLAN_NAMES, plan) ? t(PLAN_NAMES[plan]) : plan })
  return label === 'Cuota 1 de materias reprobadas' ? t('line.failed') : label
}

/** A line or a choice charged at 0 Bs is «Sin costo», never «0 Bs». */
export function priceText(amount: number, t: Translate = tEs): string {
  return amount === 0 ? t('line.free') : formatBs(amount)
}

/** Whether a payment has lines and none of them costs anything. */
export function costsNothing(payment: { amount: number; lines: { amount: number }[] }): boolean {
  return payment.amount === 0 && payment.lines.length > 0 && payment.lines.every((line) => line.amount === 0)
}

/** Whether money of the choice was received: a line settled at 0 Bs is not a payment. */
export function hasPaidMoney(toPay: ToPay): boolean {
  return toPay.lines.some((line) => line.state === 'paid' && line.amount > 0)
}

/** The total of a first payment: its amount, «Sin costo» when nothing has a price, or «Ya pagado». */
export function firstPaymentTotal(payment: { amount: number; lines: { amount: number }[] }, t: Translate = tEs): string {
  if (costsNothing(payment)) return t('line.free')
  return payment.amount === 0 ? t('first.paid') : formatBs(payment.amount)
}

/**
 * What a choice being made pays: what is pending of `to_pay`, and the first payment without it. Its free lines are
 * listed too, except once everything that had a price is paid.
 */
export function shownPayment(toPay: ToPay | null | undefined, first: FirstPayment | null | undefined, t: Translate = tEs): FirstPayment | null {
  const translated = (line: { label: string; amount: number }) => ({ label: paymentLineLabel(line.label, t), amount: line.amount })
  if (!toPay) return first ? { ...first, lines: first.lines.map(translated) } : null
  const free = toPay.amount > 0 || !hasPaidMoney(toPay)
  const lines = toPay.lines.filter((line) => line.state === 'pending' || (free && line.amount === 0))
  return { amount: toPay.amount, lines: lines.map(translated) }
}

/** The server's message while Registro looks at the payments of the choice; null when nothing holds them. */
export function reviewMessage(answer: { financial_status?: string; financial_message?: string | null }, t: Translate = tEs): string | null {
  return answer.financial_status === 'en_revision' ? answer.financial_message ?? t('due.holdReview') : null
}

/** What a waiting choice reads once its term ran out; null while it runs, is stopped or was paid in time. */
export function termOverText(seat: Seat | null | undefined, t: Translate = tEs): string | null {
  return seat?.term_over && seat.term_ends_on ? t('due.overText', { date: formatDateInBolivia(seat.term_ends_on) }) : null
}

/** Nothing left to pay: never shown as «0 Bs». */
export function owesNothing(toPay: ToPay): boolean {
  return toPay.complete || toPay.amount === 0
}

/** Why a student with money paid cannot cancel (nor, when frozen, change) the choice, and who to ask. */
function lockNote(hasMoney: boolean, gates: StudentGates, t: Translate): string | null {
  if (!hasMoney || gates.can_cancel) return null
  return t(gates.can_edit ? 'due.noCancel' : 'due.locked')
}

/** «Por pagar»: what a waiting choice still has to pay, until when, or why not yet. Null for any other request. */
export function waitingPayment(view: WaitingPaymentInput, t: Translate = tEs): WaitingPayment | null {
  const { request, gates, window } = view
  if (!request || request.status !== 'por_pagar') return null
  const toPay = view.to_pay ?? null
  // Without `to_pay`: the first payment of the choice as it was reserved, never the `due` of the report.
  const first = request.seat?.first_payment ?? request.snapshot?.first_payment ?? view.first_payment ?? null
  const lastDay = request.seat?.term_ends_on ? formatDateInBolivia(request.seat.term_ends_on) : null
  const open = window?.is_open ?? false
  const toLine = (line: { label: string; amount: number; source?: ToPayLine['source'] | string }): PaymentLine => (
    { label: paymentLineLabel(line.label, t), amount: priceText(line.amount, t), fromReport: line.source === 'report' }
  )
  const paidLines = toPay?.lines.filter((line) => line.state === 'paid') ?? []
  const pending = toPay ? formatBs(toPay.amount) : first ? priceText(first.amount, t) : null
  const complete = toPay ? owesNothing(toPay) : gates.payment_registered === true
  const free = toPay !== null && costsNothing(toPay)
  const paidMoney = toPay !== null && hasPaidMoney(toPay)
  const inReview = gates.step === 'documento' && gates.document_status === 'en_revision'
  // The document holds a foreign student's choice: no line is sent then, only what the report already shows.
  const heldByDocument = inReview && gates.is_foreign
  const registered = heldByDocument && (gates.payment_registered === true || (view.payment?.paid?.totals.monto_pagado ?? 0) > 0)
  const lock = lockNote(paidMoney || registered || gates.payment_registered === true, gates, t)
  const base = {
    amountLabel: t(toPay ? 'due.pendingLabel' : 'due.amountLabel'),
    amount: toPay && complete ? null : pending,
    paidTitle: t(paidMoney ? 'due.paidLines' : 'due.freeLines'),
    lines: (toPay ? toPay.lines.filter((line) => line.state === 'pending') : first?.lines ?? []).map(toLine),
    paidLines: paidLines.map(toLine),
    lastDay,
    reasons: !toPay && view.payment?.status === 'no_al_dia' ? view.payment.reasons : [],
    canEdit: gates.can_edit === true,
    canCancel: gates.can_cancel === true,
    upload: false,
  }
  // While Finance and Registro look at the payments, nothing of them is shown: no plantilla, reason nor amount.
  const hold = (notes: string[], over: Partial<WaitingPayment> = {}): WaitingPayment => (
    { ...base, tone: 'hold', title: t('due.hold'), ...over, notes: lock ? [...notes, lock] : notes, showLink: false }
  )
  if (gates.step === 'revision_pago' || view.financial_status === 'en_revision') {
    const kept = registered ? [t('due.registered')] : []
    const lapsed = gates.document_lapsed
    // A lapsed document to upload stops the term because of the student, not because Registro is looking.
    const paused = lastDay || lapsed === 'subir' ? [] : [t('due.paused')]
    // With everything paid there is no payment to hold back: the title says what happens to the document.
    const paidTitle = lapsed && gates.payment_registered === true
      ? { title: t(lapsed === 'subir' ? 'due.uploadTitle' : 'due.documentReviewTitle') } : {}
    return hold([view.financial_message ?? t('due.holdReview'), ...kept, ...paused],
      { amount: null, lines: [], paidLines: [], reasons: [], upload: lapsed === 'subir', ...paidTitle })
  }
  const over = termOverText(request.seat, t)
  if (over) {
    const notes = gates.step === 'documento' ? [over, t('due.uploadAgainPaid')] : [over]
    return hold(notes, { title: t('due.over'), amount: null, lines: [], paidLines: [], reasons: [] })
  }
  // With everything paid there is nothing to hold back: only the document is missing.
  const allPaid = toPay !== null && owesNothing(toPay)
  // Without a payment period the server holds nothing back, and still nothing is to be paid before the document.
  if (heldByDocument && !allPaid) return hold([t('due.holdDocument')], { amount: null, lines: [], paidLines: [], reasons: [] })

  const partly = !complete && paidMoney
  const notes: string[] = []
  if (gates.step === 'documento' && !(allPaid && inReview)) notes.push(t(allPaid ? 'due.uploadAgainPaid' : 'due.uploadAgain'))
  if (complete) notes.push(t(gates.step !== 'documento' ? 'due.validating' : free ? 'due.freeAll' : 'due.paidAll'))
  if (allPaid && inReview) notes.push(t('due.paidWaitDocument'))
  if (partly) notes.push(t('due.part', { paid: formatBs(paidLines.reduce((sum, line) => sum + line.amount, 0)) }))
  if (!complete && !open && lastDay) notes.push(t('due.closed', { date: lastDay }))
  if (!lastDay) notes.push(view.financial_message ?? t('due.paused'))
  if (base.canEdit && request.observation_reason === 'cambio_materias') notes.push(t('due.unlocked'))
  if (lock) notes.push(lock)
  return {
    ...base,
    tone: complete ? 'paid' : 'due',
    title: t(complete ? (free ? 'line.free' : 'due.paidTitle') : partly ? 'due.partTitle' : 'due.title'),
    notes,
    showLink: !(toPay && complete),
  }
}
