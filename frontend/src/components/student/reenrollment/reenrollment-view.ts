// Pure view helpers of the editorial Rematrícula (turno icons, seats meter, request flow). No React, so they run under node --test.

import { tEs, type MessageKey, type Translate } from '../../../i18n/student/core.ts'
import { formatDateInBolivia } from '../../../lib/boliviaDates.ts'
import { formatExpiry } from '../../../lib/migrationDocumentsState.ts'
import { latestSubmission, rejectionReason } from '../../../lib/migrationSubmissions.ts'
import { planLines, planReview, plansTotal, planName, type PlanReview } from '../../../lib/reenrollmentPlans.ts'
import {
  formatBs, formatImportTime, type GroupBlock, type GroupOption, type PaymentSummary, type ReenrollmentPlans, type RequestItem,
} from '../../../lib/reenrollmentState.ts'
import type { FirstPayment, Seat, StudentGates, StudentObservationReason, ToPay } from '../../../lib/studentReenrollmentTypes.ts'
import { PAYMENTS_URL, shiftLabel, type GroupChoices } from '../../../lib/studentPortalState.ts'
import { formatCompletedDate } from '../../../lib/studentReceipt.ts'
import {
  costsNothing, firstPaymentTotal, hasPaidMoney, owesNothing, priceText, reviewMessage, termOverText,
} from '../../../lib/studentSteps.ts'
import type { StudentConfirmSummary } from '../confirm-dialog.ts'
import { requestStatusView, type RequestStatus } from '../status.ts'
import { blockLine, itemGroupText, itemScheduleText, paymentText, shiftTurno, weekdayName } from '../student-labels.ts'

export type { RequestStatus } from '../status.ts'

export type ShiftIcon = 'sun' | 'sunset' | 'moon'
export type SeatsTone = 'ok' | 'warn' | 'bad'

const SHIFT_ICONS: Record<string, ShiftIcon> = { M: 'sun', T: 'sunset', N: 'moon' }
const SEGMENTS_MAX = 40
// A group with this share of its seats (or less) left reads as "casi lleno".
const FEW_SEATS_SHARE = 0.2

export function shiftIconName(shift: string): ShiftIcon {
  return SHIFT_ICONS[shift] ?? 'sun'
}

export function shiftTurnoName(shift: string, t: Translate = tEs): string {
  return shiftTurno(shift, t)
}

interface SeatsSource {
  capacity: number | null
  free: number | null
  is_full: boolean
}

export interface GroupSeats {
  free: number
  capacity: number
  occupied: number
  /** "39 de 40 libres" */
  text: string
  tone: SeatsTone
  full: boolean
  /** Segments of the seats bar: one per seat, at most 40. */
  segments: number
}

/** The seats of a group as the meter shows them; null when the group has no capacity data. */
export function groupSeats(group: SeatsSource, t: Translate = tEs): GroupSeats | null {
  if (group.capacity === null || group.free === null) return null
  const { capacity, free } = group
  const full = group.is_full
  const tone: SeatsTone = full ? 'bad' : capacity > 0 && free / capacity <= FEW_SEATS_SHARE ? 'warn' : 'ok'
  return {
    free,
    capacity,
    occupied: Math.max(0, capacity - free),
    text: t('seats.text', { free, capacity }),
    tone,
    full,
    segments: Math.min(Math.max(capacity, 1), SEGMENTS_MAX),
  }
}

export interface RequestFlow {
  steps: { label: string }[]
  /** Index of the current step; steps.length marks all of them as done. */
  current: number
  label: string
  tone: 'warn' | 'ok' | 'bad' | 'neutral'
  hint: string
}

interface FlowSpec {
  steps: MessageKey[]
  current: number
}

const MAIN_STEPS: MessageKey[] = ['flow.step.sent', 'flow.step.review', 'flow.step.done']
const FLOWS: Record<RequestStatus, FlowSpec> = {
  por_pagar: { steps: MAIN_STEPS, current: 0 },
  pendiente: { steps: MAIN_STEPS, current: 1 },
  realizada: { steps: MAIN_STEPS, current: 3 },
  observada: { steps: ['flow.step.sent', 'flow.step.observed', 'flow.step.done'], current: 1 },
  anulada: { steps: ['flow.step.sent', 'flow.step.cancelled'], current: 1 },
}

export function requestFlow(status: RequestStatus, t: Translate = tEs): RequestFlow {
  const { steps, current } = Object.hasOwn(FLOWS, status) ? FLOWS[status] : FLOWS.pendiente
  const look = requestStatusView(status, t)
  return { steps: steps.map((key) => ({ label: t(key) })), current, label: look.label, tone: look.tone, hint: look.hint }
}

interface GroupLike {
  code: string
  shift: string
}

/** "M-01 · Mañana · 1 recursado": what the sticky bar says about the request being built. */
export function chosenSummary(group: GroupLike | undefined, recursadoCount: number, t: Translate = tEs): string {
  const who = group ? `${group.code} · ${shiftLabel(group.shift, t)}` : t('chosen.none')
  const recursado = recursadoCount === 0 ? t('chosen.noRecursado') : t(recursadoCount === 1 ? 'chosen.recursado.one' : 'chosen.recursado.other', { count: recursadoCount })
  return `${who} · ${recursado}`
}

const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
type ChosenBlock = GroupBlock & { group_code: string }

function blockOrder(a: ChosenBlock, b: ChosenBlock): number {
  const day = (block: ChosenBlock) => (WEEKDAYS.includes(block.weekday) ? WEEKDAYS.indexOf(block.weekday) : WEEKDAYS.length)
  const key = (block: ChosenBlock) => [day(block), block.start_time, block.subject_code, block.group_code, block.end_time] as const
  const [left, right] = [key(a), key(b)]
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] < right[index]) return -1
    if (left[index] > right[index]) return 1
  }
  return 0
}

/**
 * The first schedule clash among the blocks of the chosen main group and of the groups chosen for each recursado/pending subject,
 * as the message the server answers (same text), or null. Mirrors the server: same weekday, start < other end and other start < end;
 * blocks that only touch do not clash; order is weekday, start, subject code.
 */
export function firstChoiceClash(
  mainGroup: GroupOption | undefined,
  choices: GroupChoices,
  groupsBySemester: Record<string, GroupOption[]>,
  t: Translate = tEs,
): string | null {
  const byId = new Map(Object.values(groupsBySemester).flat().map((group) => [group.id, group]))
  const chosen: ChosenBlock[] = (mainGroup?.blocks ?? []).map((block) => ({ ...block, group_code: mainGroup!.code }))
  for (const [code, groupId] of Object.entries(choices)) {
    const group = groupId === '' ? undefined : byId.get(groupId)
    for (const block of group?.blocks ?? []) {
      if (block.subject_code === code) chosen.push({ ...block, group_code: group!.code })
    }
  }
  chosen.sort(blockOrder)
  for (let index = 0; index < chosen.length; index += 1) {
    const first = chosen[index]
    for (const second of chosen.slice(index + 1)) {
      if (second.weekday !== first.weekday) continue
      if (first.subject_code === second.subject_code && first.group_code === second.group_code) continue
      if (first.start_time < second.end_time && second.start_time < first.end_time) {
        const start = first.start_time > second.start_time ? first.start_time : second.start_time
        const end = first.end_time < second.end_time ? first.end_time : second.end_time
        return t('clash.msg', { first: first.subject_name, firstGroup: first.group_code, second: second.subject_name, secondGroup: second.group_code, day: weekdayName(first.weekday, t), start, end })
      }
    }
  }
  return null
}

export type NextActionTone = 'info' | 'success' | 'warning' | 'error'

export interface NextAction {
  tone: NextActionTone
  /** The situation, in one line. */
  title: string
  /** The one thing the student does next (or "nothing: wait"). */
  body: string
  /** Extra lines under the body, e.g. the payment reasons that block the request. */
  details: string[]
  /** What Registro wrote, shown as the main text when its reason says nothing («Otro»); the body then only guides. */
  lead?: string
}

export interface NextActionInput {
  window: { is_open: boolean } | null
  /** The closing date, already formatted for the student; omitted when unknown. */
  windowEnds?: string
  request: {
    status: RequestStatus; observation_reason?: StudentObservationReason | null; observation_label?: string | null
    observation_message?: string | null; annulled_notice?: string | null
  } | null
  /** The server lets the student choose (again). */
  canChoose?: boolean
  paymentStatus?: string
  paymentReasons?: string[]
  /** What the server says of a seat released for lack of payment, when that is why the request is cancelled. */
  released?: string | null
}

const OBSERVED_BODY: Record<StudentObservationReason, MessageKey> = {
  documentos_migracion: 'next.observed.docs',
  pago_pendiente: 'next.observed.pay',
  cambio_materias: 'next.observed.subjects',
  otro: 'next.observed.open',
}

/** Where the student stands and what to do next, outside the «Por pagar» card: no window, closed, not chosen, sent, observed, completed or cancelled. */
export function nextAction(input: NextActionInput, t: Translate = tEs): NextAction {
  const { window, windowEnds, request, paymentStatus, paymentReasons = [], released } = input
  const open = window?.is_open ?? false
  if (released && (!request || request.status === 'anulada')) {
    return { tone: 'warning', title: t('next.released.title'), body: released, details: [] }
  }
  if (request?.status === 'anulada' && request.annulled_notice) {
    const details = input.canChoose && open ? [t('next.cancelled.open')] : []
    return { tone: 'warning', title: t('next.annulled.title'), body: request.annulled_notice, details }
  }
  if (!request) {
    if (!window) return { tone: 'info', title: t('home.noWindow'), body: t('next.noWindow.body'), details: [] }
    if (!open) return { tone: 'info', title: t('next.closed.title'), body: t('next.closed.body'), details: [] }
    const until = windowEnds ? t('next.notSent.until', { date: windowEnds }) : ''
    return { tone: 'info', title: t('next.notSent.title'), body: t('next.notSent.body', { until }), details: [] }
  }
  if (request.status === 'realizada') {
    return { tone: 'success', title: t('next.done.title'), body: t('next.done.body'), details: [] }
  }
  if (request.status === 'anulada') {
    return { tone: 'info', title: t('next.cancelled.title'), body: t(open ? 'next.cancelled.open' : 'next.cancelled.closed'), details: [] }
  }
  if (request.status === 'observada') {
    // «Otro» tells nothing: the headline says Registro has a note and the note itself leads.
    if (request.observation_reason === 'otro') {
      const lead = request.observation_message?.trim() || undefined
      return { tone: 'error', title: t('next.observed.titleOther'), lead, body: t(open ? 'next.observed.openLead' : 'next.observed.closedLead'), details: [] }
    }
    const label = request.observation_label ?? t('next.observed.fallback')
    const message = request.observation_message ? `${request.observation_message} ` : ''
    const body: MessageKey = open ? OBSERVED_BODY[request.observation_reason ?? 'otro'] ?? 'next.observed.open' : 'next.observed.closed'
    return { tone: 'error', title: t('next.observed.title', { label }), body: t(body, { message }), details: [] }
  }
  if (request.status !== 'pendiente') return { tone: 'info', title: t('next.unknown.title'), body: t('next.unknown.body'), details: [] }
  if (paymentStatus === 'no_al_dia') {
    return { tone: 'warning', title: t('next.review.title'), body: t('next.review.unpaid'), details: paymentReasons }
  }
  return { tone: 'info', title: t('next.review.title'), body: t('next.review.sent'), details: [] }
}

/** What just happened: a first choice, a change of it, or the request reaching Registro. */
export type SubmitKind = 'elegida' | 'guardada' | 'enviada'

const SENT_TITLES: Record<SubmitKind, MessageKey> = {
  elegida: 'sent.chosen.title', guardada: 'sent.saved.title', enviada: 'sent.sent.title',
}

/** A first choice (or a new one after cancelling) is "elegida"; changes to a live request are "guardada". */
export function submitKind(request: { status: RequestStatus } | null | undefined): SubmitKind {
  return request && request.status !== 'anulada' ? 'guardada' : 'elegida'
}

/** The one line the page adds right after saving; it must outlive the refetch that remounts the form. */
export function sentNotice(kind: SubmitKind, t: Translate = tEs): string {
  return t(SENT_TITLES[kind])
}

export interface ConfirmSubmitInput {
  kind: SubmitKind
  semester: number | null
  groupLabel: string
  /** One line per extra subject: "Anatomía (recursado) · T-02". */
  extras: string[]
  /** «Plan sin beca: 5 cuotas × 1.650 Bs = 8.250 Bs»; omitted while the plans are not known. */
  plan?: string | null
  /** Formatted informative total. */
  total: string
  /** What is paid first, line by line. */
  firstPayment?: FirstPayment | null
  /** Formatted date the seat is kept until; null while the term is stopped; omitted when unknown. */
  seatUntil?: string | null
  /** Registro observed the request to change the subjects. */
  observed?: boolean
  /** Registro is looking at the payments of this request: no amount nor term is promised. */
  underReview?: boolean
  /** The server's message of that review, told on a first choice (there are no changes to speak of yet). */
  reviewText?: string | null
  /** The term of the saved choice ran out: saving does not extend it, so no date nor first payment. */
  overText?: string | null
}

function choiceConsequence(seatUntil: string | null | undefined, t: Translate): string {
  if (seatUntil === null) return t('confirm.choosePaused')
  return seatUntil ? t('confirm.chooseConsequence', { date: seatUntil }) : t('confirm.chooseNoDate')
}

/** The summary the confirmation dialog shows: the choice, the plan, the first payment and until when the seat is kept. */
export function confirmSubmitSummary({ kind, semester, groupLabel, extras, plan, total, firstPayment, seatUntil, observed, underReview, reviewText, overText }: ConfirmSubmitInput, t: Translate = tEs): StudentConfirmSummary {
  const first = kind === 'elegida'
  const label = t(first ? 'confirm.choose' : 'confirm.save')
  const free = firstPayment ? costsNothing(firstPayment) : false
  const paid = firstPayment?.amount === 0 && !free
  // The server words the reason of a review (the payments, the document): a change quotes it, never a fixed one.
  const reason = reviewText ?? t('enab.pay.review')
  const consequence = underReview ? (first ? reason : t('confirm.reviewConsequence', { message: reason }))
    : overText ? overText
    : observed ? t('confirm.resubmitConsequence')
    : !first ? t('confirm.saveConsequence')
    : free ? t('confirm.chooseFree') : paid ? t('confirm.choosePaid') : choiceConsequence(seatUntil, t)
  return {
    tone: 'primary',
    icon: first ? 'send' : 'save',
    title: label,
    description: t('rm.confirmDesc'),
    confirmLabel: label,
    rows: [
      { label: t('confirm.semester'), value: semester === null ? '—' : String(semester) },
      { label: t('confirm.group'), value: groupLabel },
      { label: t('confirm.extras'), value: extras.length > 0 ? extras.join(', ') : t('confirm.none') },
      ...(plan ? [{ label: t('confirm.plan'), value: plan }] : []),
      { label: t('confirm.total'), value: total },
      ...(firstPayment && !underReview && !overText ? [
        ...firstPayment.lines.map((line) => ({ label: line.label, value: priceText(line.amount, t) })),
        { label: t('confirm.firstPayment'), value: firstPaymentTotal(firstPayment, t) },
      ] : []),
    ],
    consequence,
  }
}

/** The summary of the confirmation before cancelling the request: the term and the group whose places are released. */
export function cancelRequestSummary(request: { term_code: string; main_group: { code: string } }, t: Translate = tEs): StudentConfirmSummary {
  return {
    tone: 'danger',
    icon: 'cancel',
    title: t('rm.cancelButton'),
    description: t('dlg.review'),
    confirmLabel: t('rm.cancelButton'),
    rows: [
      { label: t('rm.cancelPeriod'), value: request.term_code },
      { label: t('confirm.group'), value: request.main_group.code },
    ],
    consequence: t('rm.cancelConsequence'),
  }
}

// enrollment-order S14: the four steps of the request, in order, as `gates.step` says where the student is.

export type EnablementKey = 'documento' | 'eleccion' | 'pago' | 'solicitud'
/** `waiting`: nothing to do but wait for Registro. */
export type EnablementState = 'done' | 'current' | 'waiting' | 'locked'

export interface EnablementStep {
  key: EnablementKey
  label: string
  state: EnablementState
  /** Short state label shown as a badge: "Falta subir", "En revisión", "Por pagar"... */
  status: string
  /** The situation, or why the step is locked and what to do next. */
  text: string
  /** 'bad' needs attention (rejected, observed), 'warn' asks to wait before acting. */
  tone?: 'bad' | 'warn'
}

export interface Enablement {
  steps: EnablementStep[]
  /** The step the student is at; null when everything is done. */
  current: EnablementKey | null
}

export interface EnablementRequest {
  status: RequestStatus
  observation_reason?: StudentObservationReason | null
  observation_label?: string | null
  observation_message?: string | null
  main_group?: { code: string }
  seat?: Seat | null
}

export interface EnablementView {
  request: EnablementRequest | null
  gates?: StudentGates
  to_pay?: ToPay | null
  financial_status?: string
  financial_message?: string | null
  window?: { is_open?: boolean } | null
  /** Last day of the open window, already formatted; the choice step says it. */
  windowEnds?: string
}

export interface SubmissionLike {
  id?: number
  status: 'en_revision' | 'aprobado' | 'rechazado'
  rejection_reason?: string | null
  expires_on?: string | null
}

type StepBody = Omit<EnablementStep, 'key' | 'label'>

const step = (state: EnablementState, status: string, text: string, tone?: 'bad' | 'warn'): StepBody => (
  tone ? { state, status, text, tone } : { state, status, text }
)

const SENT_STATUSES: string[] = ['pendiente', 'observada', 'realizada']

function documentStep({ gates, request }: EnablementView, submissions: SubmissionLike[], t: Translate): StepBody {
  const foreign = gates?.is_foreign === true
  const latest = latestSubmission(submissions)
  switch (gates?.document_status) {
    case 'aprobado':
      return step('done', t('enab.mig.approved'), t(foreign ? 'enab.doc.approvedForeign' : 'enab.doc.approvedCedula'))
    case 'en_revision': {
      // «Ya puedes elegir» only to a student who still can: never once chosen, held, closed or blocked.
      const canChoose = (!request || request.status === 'anulada') && gates.step !== 'anulada' && gates.step !== 'cerrada'
      const key = !canChoose ? 'enab.doc.reviewOnly' : foreign ? 'enab.doc.reviewForeign' : 'enab.doc.reviewCedula'
      return step('waiting', t('enab.mig.review'), t(key))
    }
    case 'sin_documento':
      return step('current', t('enab.mig.missing'), t(foreign ? 'enab.doc.missingForeign' : 'enab.doc.missingCedula'))
    case 'rechazado':
      return step('current', t('enab.mig.rejected'), t('enab.doc.rejected', { reason: rejectionReason(latest ?? {}, t) }), 'bad')
    case 'vencido': {
      const text = latest?.expires_on ? `${t('mig.status.expired', { date: formatExpiry(latest.expires_on) })} ${t('enab.doc.again')}` : t('enab.doc.expired')
      return step('current', t('mig.badge.vencido'), text, 'bad')
    }
    default:
      return step('waiting', t('request.unknown'), t('enab.doc.unknown'))
  }
}

function choiceStep({ request, gates, windowEnds }: EnablementView, t: Translate): StepBody {
  const live = request && request.status !== 'anulada' ? request : null
  if (live) {
    if (live.status === 'observada' && live.observation_reason === 'cambio_materias' && gates?.can_edit) {
      return step('current', t('enab.choice.change'), t('enab.choice.changeText'), 'bad')
    }
    const saved = live.main_group ? t('enab.choice.savedText', { group: live.main_group.code }) : t('enab.choice.savedNoGroup')
    const editable = live.status === 'por_pagar' && gates?.can_edit ? ` ${t('enab.choice.canEdit')}` : ''
    return step('done', t('enab.choice.saved'), `${saved}${editable}`)
  }
  if (gates?.step === 'anulada') return step('locked', t('enab.choice.annulled'), t('enab.choice.annulledText'))
  if (gates?.step === 'cerrada') return step('locked', t('enab.choice.closed'), t('next.closed.title'))
  if (gates?.step === 'documento') return step('locked', t('enab.req.locked'), t('enab.choice.needsDocument'))
  const until = windowEnds ? t('next.notSent.until', { date: windowEnds }) : ''
  return step('current', t('enab.choice.pending'), `${t('enab.choice.pendingText')}${until}`)
}

function waitingPaymentStep({ request, gates, to_pay: toPay, financial_status: financialStatus, financial_message: message }: EnablementView, t: Translate): StepBody {
  const holdsDocument = gates?.step === 'documento'
  const nothingOwed = toPay ? owesNothing(toPay) : false
  // A lapsed document is solved in the document step: the payment step only says whether something is still owed.
  if (gates?.document_lapsed) {
    return gates.payment_registered
      ? step('waiting', t('enab.pay.registered'), t('due.paidAll'))
      : step('locked', t('due.hold'), message ?? t('due.uploadAgain'), 'warn')
  }
  if (gates?.step === 'revision_pago' || financialStatus === 'en_revision') return step('current', t('due.hold'), message ?? t('enab.pay.review'), 'warn')
  const over = termOverText(request?.seat, t)
  if (over) return step('current', t('due.over'), over, 'warn')
  const free = toPay ? costsNothing(toPay) : false
  if (nothingOwed && holdsDocument) return step('waiting', t(free ? 'line.free' : 'enab.pay.registered'), t(free ? 'due.freeAll' : 'due.paidAll'))
  if (holdsDocument && gates.is_foreign && gates.document_status === 'en_revision') return step('locked', t('due.hold'), t('enab.pay.holdDocument'))
  if (holdsDocument) return step('locked', t('enab.pay.due'), t('due.uploadAgain'))
  if (toPay ? nothingOwed : gates?.payment_registered) return step('waiting', t(free ? 'line.free' : 'enab.pay.registered'), t('due.validating'))
  const seat = request?.seat
  const amount = toPay ? toPay.amount : seat?.first_payment?.amount ?? null
  const partly = toPay ? hasPaidMoney(toPay) : false
  let text = t('enab.pay.dueNoDate')
  if (seat && seat.term_ends_on === null) text = t('due.paused')
  else if (seat?.term_ends_on && amount !== null) {
    text = t(partly ? 'enab.pay.partText' : 'enab.pay.dueText', { amount: formatBs(amount), date: formatDateInBolivia(seat.term_ends_on) })
  }
  return step('current', t(partly ? 'enab.pay.part' : 'enab.pay.due'), text)
}

function paymentStep(view: EnablementView, t: Translate): StepBody {
  const { request, to_pay: toPay } = view
  if (request?.status === 'por_pagar') return waitingPaymentStep(view, t)
  if (!request || !SENT_STATUSES.includes(request.status)) {
    const review = reviewMessage(view, t)
    if (review) return step('locked', t('due.hold'), review, 'warn')
    // Blocked from choosing again: paying will not open «después de elegir».
    return step('locked', t('enab.pay.locked'), t(view.gates?.step === 'anulada' ? 'enab.choice.annulledText' : 'enab.pay.afterChoice'))
  }
  // A choice Registro sent back before it was fully paid.
  if (request.status === 'observada' && toPay && !toPay.complete) return waitingPaymentStep(view, t)
  return step('done', t('enab.pay.confirmed'), t('enab.pay.confirmedText'))
}

function requestStep({ request }: EnablementView, t: Translate): StepBody {
  if (!request || request.status === 'anulada' || request.status === 'por_pagar') return step('locked', t('enab.req.locked'), t('enab.req.lockedText'))
  if (request.status === 'pendiente') return step('waiting', t('enab.req.sent'), t('enab.req.sentText'))
  if (request.status === 'realizada') return step('done', t('enab.req.done'), t('enab.req.doneText'))
  if (request.status !== 'observada') return step('waiting', t('request.unknown'), t('next.unknown.body'))
  const label = request.observation_label ?? t('next.observed.fallback')
  const message = request.observation_message
  // «Otro» adds nothing to the message: the badge already says it is observed.
  const generic = request.observation_reason === 'otro'
  return step('current', t('enab.req.observed'), message ? (generic ? message : t('enab.req.observedText', { label, message })) : label, 'bad')
}

/** Document → choice → payment → request, each with its state. Shared by Home and the Rematrícula page. */
export function enablementSteps(view: EnablementView, submissions: SubmissionLike[] = [], t: Translate = tEs): Enablement {
  const steps: EnablementStep[] = [
    { key: 'documento', label: t('enab.document'), ...documentStep(view, submissions, t) },
    { key: 'eleccion', label: t('enab.choice'), ...choiceStep(view, t) },
    { key: 'pago', label: t('enab.payment'), ...paymentStep(view, t) },
    { key: 'solicitud', label: t('enab.request'), ...requestStep(view, t) },
  ]
  const current = steps.find((item) => item.state === 'current') ?? [...steps].reverse().find((item) => item.state === 'waiting')
  return { steps, current: current?.key ?? null }
}

// payment plans: money told once and right. The estimate is the plans of the API; what was paid comes from the imported report.

export interface SemesterEstimate {
  title: string
  /** «Tu plan: Beca Desafío (20%)»; null while the plans are not known. */
  plan: string | null
  lines: ReturnType<typeof planLines>
  total: number
  totalLabel: string
  note: string
  /** The «Registro lo revisará» highlight of a diferenciado plan. */
  review: PlanReview | null
}

/** «Costo estimado del semestre»: the plans of the API (semester + reprobadas). Informative only. */
export function semesterEstimate(plans: ReenrollmentPlans | null | undefined, t: Translate = tEs): SemesterEstimate {
  return {
    title: t('sum.title'),
    plan: plans ? t('money.estimate.plan', { label: planName(plans.semester, t) }) : null,
    lines: planLines(plans, t),
    total: plansTotal(plans),
    totalLabel: t('sum.totalDue'),
    note: t('money.estimate.note'),
    review: planReview(plans, t),
  }
}

export interface PaidBlock {
  title: string
  amount: string
  /** «Según el reporte de pagos · Último reporte importado el 07/12/2026 08:35» */
  source: string
  planLabel: string
  plantillas: { name: string; text: string; done: boolean; pagadas: number; cuotas: number; stateLabel: string }[]
}

/** «Ya pagaste», per plantilla of the report; null while it has no cuota of the period. */
export function paidBlock(payment: Partial<Pick<PaymentSummary, 'paid' | 'last_import_at'>> | undefined, t: Translate = tEs): PaidBlock | null {
  const report = payment?.paid && payment.paid.plantillas.length > 0 ? payment.paid : null
  if (!report) return null
  const updated = payment?.last_import_at ? t('pay.lastImport', { date: formatImportTime(payment.last_import_at) }) : t('pay.noImport')
  return {
    title: t('money.paid.title'),
    amount: priceText(report.totals.monto_pagado, t),
    source: t('money.paid.source', { updated }),
    planLabel: t('money.plan'),
    plantillas: report.plantillas.map((item) => {
      const done = item.pagadas >= item.cuotas
      return {
        name: item.plantilla,
        text: item.monto_total === 0 ? t('line.free')
          : t('money.planText', { paid: item.pagadas, total: item.cuotas, paidAmount: formatBs(item.monto_pagado), totalAmount: formatBs(item.monto_total) }),
        done,
        pagadas: item.pagadas,
        cuotas: item.cuotas,
        stateLabel: t(done ? 'paycard.planPaid' : 'paycard.planPending'),
      }
    }),
  }
}

// student-ux-pass S5: regular shifts first (mañana, tarde, noche), special groups such as EXTRA last.

const SHIFT_ORDER = ['M', 'T', 'N']

/** A group outside the mañana/tarde/noche shifts (e.g. EXTRA): Registro's special group. */
export function isExtraGroup(group: { shift: string }): boolean {
  return !SHIFT_ORDER.includes(group.shift)
}

export function orderGroups<G extends { shift: string; code: string }>(groups: G[]): G[] {
  const rank = (group: G) => (isExtraGroup(group) ? SHIFT_ORDER.length : SHIFT_ORDER.indexOf(group.shift))
  return [...groups].sort((a, b) => rank(a) - rank(b) || a.code.localeCompare(b.code, 'es'))
}

// student-ux-pass S2 / qa-round S5: the final view of a completed request: the hero, every subject by kind with its group and
// schedule, the plans with their cuotas, the payment and the way to the official receipt.

export type CompletedKind = 'regular' | 'recursado' | 'pendiente'

export interface CompletedSubject {
  name: string
  code: string | null
  kind: CompletedKind
  /** «M-02 · Mañana», or null while Registro has not assigned one. */
  group: string | null
  schedule: string[]
}

export interface CompletedFact {
  key: 'semester' | 'group' | 'shift' | 'completed' | 'by'
  label: string
  value: string
}

export interface CompletedSection {
  kind: CompletedKind
  title: string
  subjects: CompletedSubject[]
}

interface CompletedRequest {
  term_code: string
  target_semester: number
  handled_at: string | null
  main_group: { id: number; code: string; shift: string }
  items: Pick<RequestItem, 'kind' | 'subject_code' | 'subject_name' | 'group'>[]
  snapshot?: { regular: { code: string | null; name: string }[]; plans?: ReenrollmentPlans }
}

const COMPLETED_KINDS: CompletedKind[] = ['regular', 'recursado', 'pendiente']

export function completedView(request: CompletedRequest, mainGroups: { id: number; blocks?: GroupBlock[] }[], t: Translate = tEs) {
  const main = request.main_group
  const group = `${main.code} · ${shiftLabel(main.shift, t)}`
  const blocks = mainGroups.find((option) => option.id === main.id)?.blocks ?? []
  const regular: CompletedSubject[] = (request.snapshot?.regular ?? []).map((subject) => {
    const own = blocks.filter((block) => block.subject_code === subject.code)
    return { name: subject.name, code: subject.code, kind: 'regular', group, schedule: own.length > 0 ? own.map((block) => blockLine(block, t)) : [t('item.scheduleTbd')] }
  })
  const extras: CompletedSubject[] = request.items.map((item) => ({
    name: item.subject_name, code: item.subject_code, kind: item.kind,
    group: item.group ? itemGroupText(item, t) : null,
    schedule: itemScheduleText(item, t),
  }))
  const subjects = [...regular, ...extras]
  const completed = formatCompletedDate(request.handled_at)
  const facts: (CompletedFact | null)[] = [
    { key: 'semester', label: t('done.hero.semester'), value: String(request.target_semester) },
    { key: 'group', label: t('done.hero.group'), value: main.code },
    { key: 'shift', label: t('done.hero.shift'), value: shiftLabel(main.shift, t) },
    completed ? { key: 'completed', label: t('done.hero.completed'), value: completed } : null,
    { key: 'by', label: t('done.hero.by'), value: t('done.hero.byValue') },
  ]
  const plans = request.snapshot?.plans
  return {
    group,
    subjects,
    hero: {
      title: t('done.hero.title'),
      lead: t('done.hero.lead'),
      term: request.term_code,
      termLabel: t('done.hero.term', { term: request.term_code }),
      facts: facts.filter((fact): fact is CompletedFact => fact !== null),
    },
    sections: COMPLETED_KINDS.flatMap((kind): CompletedSection[] => {
      const own = subjects.filter((subject) => subject.kind === kind)
      return own.length > 0 ? [{ kind, title: t(`done.section.${kind}`), subjects: own }] : []
    }),
    plans: planLines(plans, t),
    planTotal: plans ? formatBs(plansTotal(plans)) : null,
  }
}

/** The payment status of the completed view: the student's own state, what is missing, and the one place to pay. */
export function completedPayment(payment: PaymentSummary | undefined, t: Translate = tEs) {
  const copy = paymentText(payment ?? { status: 'sin_configurar', reasons: [], last_import_at: null, manual_review: [] }, t)
  return { tone: copy.tone, title: copy.title, reasons: copy.reasons, updated: copy.updated, url: PAYMENTS_URL, note: t('receipt.payAt') }
}
