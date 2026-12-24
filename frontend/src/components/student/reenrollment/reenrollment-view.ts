// Pure view helpers of the editorial Rematrícula (turno icons, seats meter, request flow). No React, so they run under node --test.

import { tEs, type MessageKey, type Translate } from '../../../i18n/student/core.ts'
import { formatExpiry } from '../../../lib/migrationDocumentsState.ts'
import { rejectionReason } from '../../../lib/migrationSubmissions.ts'
import { dueSummary, planLines, planReview, plansLimitNote, plansTotal, planName, type PlanReview } from '../../../lib/reenrollmentPlans.ts'
import {
  formatBs, formatImportTime, type GroupBlock, type GroupOption, type ObservationReason, type PaymentDue, type PaymentSummary,
  type ReenrollmentPlans, type RequestItem,
} from '../../../lib/reenrollmentState.ts'
import { PAYMENTS_URL, shiftLabel, type GroupChoices } from '../../../lib/studentPortalState.ts'
import { formatCompletedDate } from '../../../lib/studentReceipt.ts'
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
  pendiente: { steps: MAIN_STEPS, current: 1 },
  realizada: { steps: MAIN_STEPS, current: 3 },
  observada: { steps: ['flow.step.sent', 'flow.step.observed', 'flow.step.done'], current: 1 },
  anulada: { steps: ['flow.step.sent', 'flow.step.cancelled'], current: 1 },
}

/** The student can cancel a pending or observed request only while the window is open. */
export function canCancelRequest(status: RequestStatus, windowOpen: boolean): boolean {
  return windowOpen && (status === 'pendiente' || status === 'observada')
}

export function requestFlow(status: RequestStatus, t: Translate = tEs): RequestFlow {
  const { steps, current } = FLOWS[status]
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
  request: { status: RequestStatus; observation_reason?: ObservationReason | null; observation_label?: string | null; observation_message?: string | null } | null
  paymentStatus?: string
  paymentReasons?: string[]
}

const OBSERVED_BODY: Record<ObservationReason, MessageKey> = {
  documentos_migracion: 'next.observed.docs',
  pago_pendiente: 'next.observed.pay',
  otro: 'next.observed.open',
}

/** Where the student stands and what to do next: no window, closed, not sent, pending, observed, completed or cancelled. The send gates (migration, payment) live in the enablement tracker. */
export function nextAction(input: NextActionInput, t: Translate = tEs): NextAction {
  const { window, windowEnds, request, paymentStatus, paymentReasons = [] } = input
  const open = window?.is_open ?? false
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
    const body: MessageKey = open ? OBSERVED_BODY[request.observation_reason ?? 'otro'] : 'next.observed.closed'
    return { tone: 'error', title: t('next.observed.title', { label }), body: t(body, { message }), details: [] }
  }
  if (paymentStatus === 'no_al_dia') {
    return { tone: 'warning', title: t('next.review.title'), body: t('next.review.unpaid'), details: paymentReasons }
  }
  if (paymentStatus === 'al_dia') return { tone: 'info', title: t('next.review.title'), body: t('next.review.paid'), details: [] }
  return { tone: 'info', title: t('next.review.title'), body: t('next.review.wait'), details: [] }
}

export type SubmitKind = 'enviada' | 'guardada'

/** A first send (or a resend after cancelling) is "enviada"; changes to a live request are "guardada". */
export function submitKind(request: { status: RequestStatus } | null | undefined): SubmitKind {
  return request && request.status !== 'anulada' ? 'guardada' : 'enviada'
}

/** The one line the status block adds right after a send or a save; it must outlive the refetch that remounts the form. */
export function sentNotice(kind: SubmitKind, t: Translate = tEs): string {
  return t(kind === 'guardada' ? 'sent.saved.title' : 'sent.sent.title')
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
}

/** The summary the confirmation dialog shows before sending: what the student is about to send. */
export function confirmSubmitSummary({ kind, semester, groupLabel, extras, plan, total }: ConfirmSubmitInput, t: Translate = tEs): StudentConfirmSummary {
  const sending = kind === 'enviada'
  return {
    tone: 'primary',
    icon: sending ? 'send' : 'save',
    title: t(sending ? 'confirm.send' : 'confirm.save'),
    description: t('rm.confirmDesc'),
    confirmLabel: t(sending ? 'confirm.send' : 'confirm.save'),
    rows: [
      { label: t('confirm.semester'), value: semester === null ? '—' : String(semester) },
      { label: t('confirm.group'), value: groupLabel },
      { label: t('confirm.extras'), value: extras.length > 0 ? extras.join(', ') : t('confirm.none') },
      ...(plan ? [{ label: t('confirm.plan'), value: plan }] : []),
      { label: t('confirm.total'), value: total },
    ],
    consequence: t(sending ? 'confirm.sendConsequence' : 'confirm.saveConsequence'),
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

export type EnablementKey = 'migration' | 'payment' | 'request'
export type EnablementState = 'done' | 'current' | 'locked'

export interface EnablementStep {
  key: EnablementKey
  label: string
  state: EnablementState
  /** Short state label shown as a badge: "Falta subir", "En revisión", "Pendiente", "Bloqueado"... */
  status: string
  /** The situation, or why the step is locked and what to do next. */
  text: string
  /** Extra lines, e.g. the payment reasons. */
  details: string[]
  /** 'bad' paints a step that needs attention red (an observed request). */
  tone?: 'bad'
}

export interface Enablement {
  steps: EnablementStep[]
  /** The migration document (foreign) and the payment are done: the request can be sent. */
  unlocked: boolean
  /** The migration document is done (or not needed): the student can already choose subjects and see the plan, before paying. */
  formOpen: boolean
}

export interface EnablementView {
  payment?: { status: string; reasons: string[] }
  gates?: { is_foreign: boolean; migration_regularizado: boolean | null }
  request: { status: RequestStatus; observation_reason?: ObservationReason | null; observation_label?: string | null; observation_message?: string | null } | null
  /** Last day of the open window, already formatted; the open request step says it. */
  windowEnds?: string
}

export interface SubmissionLike {
  id?: number
  status: 'en_revision' | 'aprobado' | 'rechazado'
  rejection_reason?: string | null
  expires_on?: string | null
}

function migrationStep(regularizado: boolean, submissions: SubmissionLike[], t: Translate): EnablementStep {
  const base = { key: 'migration' as const, label: t('enab.migration'), details: [] }
  if (regularizado) return { ...base, state: 'done', status: t('enab.mig.approved'), text: t('enab.mig.approvedText') }
  if (submissions.some((item) => item.status === 'en_revision')) {
    return { ...base, state: 'current', status: t('enab.mig.review'), text: t('enab.mig.reviewText') }
  }
  const latest = [...submissions].sort((a, b) => (b.id ?? 0) - (a.id ?? 0))[0]
  if (latest?.status === 'rechazado') {
    return { ...base, state: 'current', status: t('enab.mig.rejected'), text: t('enab.mig.rejectedText', { reason: rejectionReason(latest, t) }) }
  }
  // The server says the student is not cleared, so an approval with an expiry date is an expired one.
  if (latest?.expires_on) {
    return { ...base, state: 'current', status: t('mig.badge.vencido'), text: `${t('mig.status.expired', { date: formatExpiry(latest.expires_on) })} ${t('enab.mig.missingText')}` }
  }
  return { ...base, state: 'current', status: t('enab.mig.missing'), text: t('enab.mig.missingText') }
}

function paymentStep(payment: EnablementView['payment'], locked: boolean, t: Translate): EnablementStep {
  const base = { key: 'payment' as const, label: t('enab.payment'), details: [] as string[] }
  if (locked) return { ...base, state: 'locked', status: t('enab.pay.locked'), text: t('enab.pay.lockedText') }
  if (payment?.status === 'al_dia') return { ...base, state: 'done', status: t('enab.pay.confirmed'), text: t('enab.pay.confirmedText') }
  if (payment?.status === 'no_al_dia') {
    return { ...base, state: 'current', status: t('enab.pay.pending'), text: t('enab.pay.pendingText'), details: payment.reasons }
  }
  return { ...base, state: 'current', status: t('enab.pay.uncontrolled'), text: t('gate.noControl') }
}

/** The three steps to send the request, in order: migration document (foreign only), payment, request. A step waits for the previous. */
export function enablementSteps(view: EnablementView, submissions: SubmissionLike[] = [], t: Translate = tEs): Enablement {
  const foreign = view.gates?.is_foreign === true
  const migration = foreign ? migrationStep(view.gates?.migration_regularizado === true, submissions, t) : null
  const migrationDone = migration === null || migration.state === 'done'
  const payment = paymentStep(view.payment, !migrationDone, t)
  const unlocked = migrationDone && payment.state === 'done'
  const live = view.request !== null && view.request.status !== 'anulada'
  const base = { key: 'request' as const, label: t('enab.request'), details: [] }
  let request: EnablementStep
  if (view.request?.status === 'observada') {
    const label = view.request.observation_label ?? t('next.observed.fallback')
    const message = view.request.observation_message
    // «Otro» adds nothing to the message: the status already says it is observed.
    const generic = view.request.observation_reason === 'otro'
    request = { ...base, state: 'current', tone: 'bad', status: t('enab.req.observed'), text: message ? (generic ? message : t('enab.req.observedText', { label, message })) : label }
  } else if (view.request?.status === 'realizada') request = { ...base, state: 'done', status: t('enab.req.done'), text: t('enab.req.doneText') }
  else if (live) request = { ...base, state: 'done', status: t('enab.req.sent'), text: t('enab.req.sentText') }
  else if (unlocked) {
    const until = view.windowEnds ? t('next.notSent.until', { date: view.windowEnds }) : ''
    request = { ...base, state: 'current', status: t('enab.req.available'), text: `${t('enab.req.availableText')}${until}` }
  }
  else {
    request = {
      ...base, state: 'locked', status: t('enab.req.locked'),
      text: t(migrationDone ? 'enab.req.lockedPay' : 'enab.req.lockedBoth'),
    }
  }
  return { steps: [...(migration ? [migration] : []), payment, request], unlocked, formOpen: migrationDone }
}

/** The group selection and the form stay locked while the student could send a request but the migration document is missing; the payment only gates the send. */
export function gatesLockRequest(
  enablement: Pick<Enablement, 'formOpen'>,
  { window, request }: { window: { is_open: boolean } | null | undefined; request: { status: RequestStatus } | null },
): boolean {
  const canSend = (window?.is_open ?? false) && (!request || request.status === 'anulada')
  return canSend && !enablement.formOpen
}

// payment plans: money told once and right. Each block names its source: the imported payment report (what was paid and what is
// left) or the SIPAD plans of the API (plan of the semester + reprobadas). Every cuota is paid at pagos.upds.edu.bo.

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

export interface PaymentBlocks {
  paid: {
    title: string
    amount: string
    /** «Según el reporte de pagos · Último reporte importado el 07/12/2026 08:35» */
    source: string
    planLabel: string
    plantillas: { name: string; text: string; done: boolean; pagadas: number; cuotas: number; stateLabel: string }[]
  } | null
  due: { title: string; amount: string; text: string | null; source: string | null; lines: { label: string; amount: string }[]; reasons: string[]; channel: string }
  plans: { title: string; lines: ReturnType<typeof planLines>; total: string; note: string; limitNote: string | null; review: PlanReview | null } | null
}

interface PaymentBlocksOptions {
  /** The plans of the current subject choice; the plans block is null without them. */
  plans?: ReenrollmentPlans | null
  /** The amount of the quote of the current choice: it wins over the amount of the page load. */
  quoteDue?: PaymentDue | null
}

/** «Ya pagaste», «Te falta pagar» (exact amount, never 0 while not al día) and «Tu plan de pagos». */
export function paymentBlocks(
  payment: Pick<PaymentSummary, 'paid' | 'reasons' | 'status' | 'last_import_at'> & Partial<Pick<PaymentSummary, 'due'>>,
  { plans = null, quoteDue = null }: PaymentBlocksOptions = {},
  t: Translate = tEs,
): PaymentBlocks {
  const report = payment.paid && payment.paid.plantillas.length > 0 ? payment.paid : null
  const updated = payment.last_import_at ? t('pay.lastImport', { date: formatImportTime(payment.last_import_at) }) : t('pay.noImport')
  const due = dueSummary(payment, plans, quoteDue, t)
  const reasons = payment.status === 'no_al_dia' ? payment.reasons : []
  return {
    paid: report && {
      title: t('money.paid.title'),
      amount: formatBs(report.totals.monto_pagado),
      source: t('money.paid.source', { updated }),
      planLabel: t('money.plan'),
      plantillas: report.plantillas.map((item) => {
        const done = item.pagadas >= item.cuotas
        return {
          name: item.plantilla,
          text: t('money.planText', { paid: item.pagadas, total: item.cuotas, paidAmount: formatBs(item.monto_pagado), totalAmount: formatBs(item.monto_total) }),
          done,
          pagadas: item.pagadas,
          cuotas: item.cuotas,
          stateLabel: t(done ? 'paycard.planPaid' : 'paycard.planPending'),
        }
      }),
    },
    due: {
      title: t('money.due.title'),
      amount: formatBs(due.amount),
      text: due.amount === 0 && reasons.length === 0 ? t('money.due.none') : null,
      source: due.amount > 0 ? t(due.source === 'computed' ? 'money.due.sourceComputed' : 'money.due.sourceReport') : null,
      lines: due.lines.map((line) => ({ label: line.label, amount: formatBs(line.amount) })),
      reasons,
      channel: t('money.due.channel'),
    },
    plans: plans && {
      title: t('money.plans.title'),
      lines: planLines(plans, t),
      total: formatBs(plansTotal(plans)),
      note: t('money.plans.payNote'),
      limitNote: plansLimitNote(plans, t),
      review: planReview(plans, t),
    },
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
