// Pure view helpers of the editorial Rematrícula (turno icons, seats meter, request flow). No React, so they run under node --test.

import { tEs, type MessageKey, type Translate } from '../../../i18n/student/core.ts'
import type { GroupBlock, GroupOption } from '../../../lib/reenrollmentState.ts'
import { shiftLabel, type GroupChoices } from '../../../lib/studentPortalState.ts'
import { shiftTurno, weekdayName } from '../student-labels.ts'

export type ShiftIcon = 'sun' | 'sunset' | 'moon'
export type SeatsTone = 'ok' | 'warn' | 'bad'

/** Same cap as studentReceipt / estimateAmounts: only the first three recursado subjects are charged. */
export const RECURSADO_CHARGED_MAX = 3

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

export type RequestStatus = 'pendiente' | 'realizada' | 'observada' | 'anulada'

export interface RequestFlow {
  steps: { label: string }[]
  /** Index of the current step; steps.length marks all of them as done. */
  current: number
  label: string
  tone: 'warn' | 'ok' | 'bad'
  hint: string
}

interface FlowSpec {
  steps: MessageKey[]
  current: number
  tone: RequestFlow['tone']
}

const MAIN_STEPS: MessageKey[] = ['flow.step.sent', 'flow.step.review', 'flow.step.done']
const FLOWS: Record<RequestStatus, FlowSpec> = {
  pendiente: { steps: MAIN_STEPS, current: 1, tone: 'warn' },
  realizada: { steps: MAIN_STEPS, current: 3, tone: 'ok' },
  observada: { steps: ['flow.step.sent', 'flow.step.observed', 'flow.step.done'], current: 1, tone: 'bad' },
  anulada: { steps: ['flow.step.sent', 'flow.step.cancelled'], current: 1, tone: 'warn' },
}

/** The student can cancel a pending or observed request only while the window is open. */
export function canCancelRequest(status: RequestStatus, windowOpen: boolean): boolean {
  return windowOpen && (status === 'pendiente' || status === 'observada')
}

export function requestFlow(status: RequestStatus, t: Translate = tEs): RequestFlow {
  const { steps, current, tone } = FLOWS[status]
  return { steps: steps.map((key) => ({ label: t(key) })), current, label: t(`request.${status}`), tone, hint: t(`flow.hint.${status}`) }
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
}

export interface NextActionInput {
  window: { is_open: boolean } | null
  /** The closing date, already formatted for the student; omitted when unknown. */
  windowEnds?: string
  request: { status: RequestStatus; observation_label?: string | null; observation_message?: string | null } | null
  paymentStatus?: string
  paymentReasons?: string[]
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
    const label = request.observation_label ?? t('next.observed.fallback')
    const message = request.observation_message ? `${request.observation_message} ` : ''
    return { tone: 'error', title: t('next.observed.title', { label }), body: t(open ? 'next.observed.open' : 'next.observed.closed', { message }), details: [] }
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

/** What the student reads once the request reached Registro; it must outlive the refetch that remounts the form. */
export function sentNotice(kind: SubmitKind, t: Translate = tEs): { title: string; body: string } {
  const key = kind === 'guardada' ? 'saved' : 'sent'
  return { title: t(`sent.${key}.title`), body: t(`sent.${key}.body`) }
}

export interface ConfirmSubmitInput {
  kind: SubmitKind
  semester: number | null
  groupLabel: string
  /** One line per extra subject: "Anatomía (recursado) · T-02". */
  extras: string[]
  /** Formatted informative total. */
  total: string
}

/** The summary the confirmation dialog shows before sending: what the student is about to send. */
export function confirmSubmitSummary({ kind, semester, groupLabel, extras, total }: ConfirmSubmitInput, t: Translate = tEs) {
  const sending = kind === 'enviada'
  return {
    title: t(sending ? 'confirm.send' : 'confirm.save'),
    confirmLabel: t(sending ? 'confirm.send' : 'confirm.save'),
    rows: [
      { label: t('confirm.semester'), value: semester === null ? '—' : String(semester) },
      { label: t('confirm.group'), value: groupLabel },
      { label: t('confirm.extras'), value: extras.length > 0 ? extras.join(', ') : t('confirm.none') },
      { label: t('confirm.total'), value: total },
    ],
    consequence: t(sending ? 'confirm.sendConsequence' : 'confirm.saveConsequence'),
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
}

export interface Enablement {
  steps: EnablementStep[]
  /** The migration document (foreign) and the payment are done: the request can be built and sent. */
  unlocked: boolean
}

export interface EnablementView {
  payment?: { status: string; reasons: string[] }
  gates?: { is_foreign: boolean; migration_regularizado: boolean | null }
  request: { status: RequestStatus } | null
}

export interface SubmissionLike {
  id?: number
  status: 'en_revision' | 'aprobado' | 'rechazado'
  rejection_reason?: string | null
}

function migrationStep(regularizado: boolean, submissions: SubmissionLike[], t: Translate): EnablementStep {
  const base = { key: 'migration' as const, label: t('enab.migration'), details: [] }
  if (regularizado) return { ...base, state: 'done', status: t('enab.mig.approved'), text: t('enab.mig.approvedText') }
  if (submissions.some((item) => item.status === 'en_revision')) {
    return { ...base, state: 'current', status: t('enab.mig.review'), text: t('enab.mig.reviewText') }
  }
  const rejected = submissions.filter((item) => item.status === 'rechazado').sort((a, b) => (b.id ?? 0) - (a.id ?? 0))[0]
  if (rejected) {
    return { ...base, state: 'current', status: t('enab.mig.rejected'), text: t('enab.mig.rejectedText', { reason: rejected.rejection_reason ?? t('enab.mig.noReason') }) }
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
  if (live) request = { ...base, state: 'done', status: t('enab.req.sent'), text: t('enab.req.sentText') }
  else if (unlocked) request = { ...base, state: 'current', status: t('enab.req.available'), text: t('enab.req.availableText') }
  else {
    request = {
      ...base, state: 'locked', status: t('enab.req.locked'),
      text: t(migrationDone ? 'enab.req.lockedPay' : 'enab.req.lockedBoth'),
    }
  }
  return { steps: [...(migration ? [migration] : []), payment, request], unlocked }
}

/** The group selection and the form stay locked while the student could send a request but a previous step is missing. */
export function gatesLockRequest(
  enablement: Pick<Enablement, 'unlocked'>,
  { window, request }: { window: { is_open: boolean } | null | undefined; request: { status: RequestStatus } | null },
): boolean {
  const canSend = (window?.is_open ?? false) && (!request || request.status === 'anulada')
  return canSend && !enablement.unlocked
}
