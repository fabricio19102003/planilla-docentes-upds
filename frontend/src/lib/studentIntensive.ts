// Types and pure helpers of the student's winter/summer courses: class dates and weekly schedule, the enrollments missing to
// open a course, the request ticket (request → pay → enrolled) and its payment. No React and no alias imports, so they run
// under node --test.

import { tEs, type MessageKey, type Translate } from '../i18n/student/core.ts'
import { seasonTone } from '../components/student/courses/course-season.ts'
import type { StudentConfirmSummary } from '../components/student/confirm-dialog.ts'
import type { RequestStatusIcon, RequestStatusTone } from '../components/student/status.ts'
import { termName, weekdayTitle } from '../components/student/student-labels.ts'
import { formatDateInBolivia } from './boliviaDates.ts'
import { formatBs } from './reenrollmentState.ts'
import { documentNeeded } from './studentDocument.ts'
import { STUDENT_REFETCH_MS } from './studentSteps.ts'
import type { ScheduleEntry, StudentScheduleView } from './studentScheduleState.ts'

export type CourseStatus = 'open' | 'closed' | 'cancelled'
export type PaymentStatus = 'pagado' | 'pendiente' | 'sin_control'
export type EnrollmentStatus = 'por_pagar' | 'pendiente' | 'realizada' | 'observada' | 'anulada'

export interface CourseBlock {
  id: number
  /** 1 = Monday … 6 = Saturday. */
  weekday: number
  start_time: string
  end_time: string
  classroom: { id: number; code: string; name: string } | null
}

export type SubjectCategory = 'troncal' | 'complementaria'

export interface StudentCourse {
  id: number
  term_code: string
  subject: { id: number; code: string; name: string; category?: SubjectCategory | null }
  /** Fixed price per subject. */
  price: number
  /** Paid enrollments that cover the teacher's pay; `missing_enrolled` of them are still needed to open the course. */
  required_enrolled: number
  paid_enrolled: number
  missing_enrolled: number
  is_covered: boolean
  enrollment_starts_on: string
  enrollment_ends_on: string
  /** Last day a payment counts. */
  payment_ends_on: string
  is_enrollment_open: boolean
  theory_hours: number
  practice_hours: number
  status: CourseStatus
  teacher_name: string
  /** Optional: courses created before the schedule existed have none («Fechas por definir»). */
  classes_start_on?: string | null
  classes_end_on?: string | null
  blocks?: CourseBlock[]
  cancel_reason?: string | null
  /** Only on offered courses: the troncal/complementaria limit of the term blocks this enrollment, and the server's reason. */
  limit_blocked?: boolean
  limit_reason?: string | null
}

export interface EnrollmentObservation {
  reason: string
  label?: string
  message: string
}

export interface EnrollmentPayment {
  status: PaymentStatus
  amount: number | null
  /** Sentence of the server, already in the student's language; the portal builds its own copy from status and amount. */
  label?: string
  url?: string
}

export interface StudentEnrollment extends StudentCourse {
  enrolled_at: string
  enrollment: {
    id: number
    status: EnrollmentStatus
    observation: EnrollmentObservation | null
    payment: EnrollmentPayment
    enrolled_at: string
    /** The server's rule: only a request still to pay can be cancelled by the student. */
    can_cancel?: boolean
  }
}

/** What the student holds (every enrollment but the annulled ones) in one term. */
export interface TermHolding {
  term_code: string
  subjects: { code: string; name: string; category: SubjectCategory | null }[]
}

export interface StudentIntensiveView { document_status?: string; courses: StudentCourse[]; enrollments: StudentEnrollment[]; holdings?: TermHolding[] }

// ── Class dates and weekly schedule (S1) ─────────────────────────────────────────────────────────────────────

const MONTH_KEYS = [
  'ci.month.1', 'ci.month.2', 'ci.month.3', 'ci.month.4', 'ci.month.5', 'ci.month.6',
  'ci.month.7', 'ci.month.8', 'ci.month.9', 'ci.month.10', 'ci.month.11', 'ci.month.12',
] as const satisfies readonly MessageKey[]

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/

interface DateParts { year: number; month: number; day: number }

function dateParts(iso: string): DateParts | null {
  const match = ISO_DATE.exec(iso)
  if (!match) return null
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  return month >= 1 && month <= 12 ? { year, month, day } : null
}

const monthName = (parts: DateParts, t: Translate) => t(MONTH_KEYS[parts.month - 1])
const dayMonth = (parts: DateParts, t: Translate) => t('ci.date.dm', { day: parts.day, month: monthName(parts, t) })
const dayMonthYear = (parts: DateParts, t: Translate) => t('ci.date.dmy', { day: parts.day, month: monthName(parts, t), year: parts.year })

/** «Clases del 5 al 30 de enero», or «Fechas por definir» while the course has no class dates. */
export function classDatesLabel(start: string | null | undefined, end: string | null | undefined, t: Translate = tEs): string {
  const from = start ? dateParts(start) : null
  const to = end ? dateParts(end) : null
  if (!from || !to) return t('ci.dates.tbd')
  if (start === end) return t('ci.dates.oneDay', { date: dayMonth(from, t) })
  if (from.year !== to.year) return t('ci.dates.range', { from: dayMonthYear(from, t), to: dayMonthYear(to, t) })
  if (from.month !== to.month) return t('ci.dates.range', { from: dayMonth(from, t), to: dayMonth(to, t) })
  return t('ci.dates.sameMonth', { from: from.day, to: to.day, month: monthName(to, t) })
}

const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const

export interface ScheduleLine { key: number; day: string; time: string; room: string }

/** The weekly blocks of a course in week order: day, time range and aula («Aula por asignar» when it has none). */
export function weeklySchedule(blocks: CourseBlock[] | undefined, t: Translate = tEs): ScheduleLine[] {
  return [...(blocks ?? [])]
    .sort((a, b) => a.weekday - b.weekday || a.start_time.localeCompare(b.start_time) || a.end_time.localeCompare(b.end_time))
    .map((block) => ({
      key: block.id,
      day: WEEKDAYS[block.weekday - 1] ? weekdayTitle(WEEKDAYS[block.weekday - 1], t) : String(block.weekday),
      time: `${block.start_time}–${block.end_time}`,
      room: block.classroom?.name || block.classroom?.code || t('ci.sched.roomTbd'),
    }))
}

// ── Mi horario ───────────────────────────────────────────────────────────────────────────────────────────────

export type RawScheduleEntry = Omit<ScheduleEntry, 'classroom'> & {
  classroom: ScheduleEntry['classroom'] | null
  /** Last class day of an intensive block; published-schedule entries have none. */
  effective_to?: string | null
}
export interface RawScheduleView extends Omit<StudentScheduleView, 'entries'> { entries: RawScheduleEntry[] }

export function isIntensiveEntry(entry: { source: string }): boolean {
  return entry.source === 'intensivo'
}

const NO_CLASSROOM = { code: '', name: '' }

/**
 * The schedule the components draw: a block without aula gets an empty classroom, an intensive block whose last class day
 * (effective_to) already passed disappears, and one the API flags is_upcoming, or whose first day (effective_from) is still
 * ahead, waits in «Próximo».
 */
export function normalizeSchedule(view: RawScheduleView, today: string): StudentScheduleView {
  const entries: ScheduleEntry[] = []
  for (const raw of view.entries) {
    const entry: ScheduleEntry = raw.classroom ? (raw as ScheduleEntry) : { ...raw, classroom: NO_CLASSROOM }
    if (!isIntensiveEntry(entry)) {
      entries.push(entry)
      continue
    }
    if (raw.effective_to && raw.effective_to < today) continue
    entries.push(entry.is_upcoming || entry.effective_from <= today ? entry : { ...entry, is_upcoming: true })
  }
  return { ...view, entries }
}

/** «Curso de verano» / «Curso de invierno»: the tag of an intensive block in Mi horario. */
export function intensiveTag(termCode: string, t: Translate = tEs): string {
  const season = seasonTone(termCode)
  return t(season === 'summer' ? 'ci.tag.summer' : season === 'winter' ? 'ci.tag.winter' : 'ci.tag.other')
}

// ── Offered courses and the enrollments missing to open them ─────────────────────────────────────────────────

/** «Inscripción desde 05/01/2027» for an open course whose enrollment has not started yet. */
export function enrollmentNote(
  course: Pick<StudentCourse, 'status' | 'enrollment_starts_on'>, today: string, t: Translate = tEs,
): string | null {
  if (course.status !== 'open' || today >= course.enrollment_starts_on) return null
  return t('ci.enrollFrom', { date: formatDateInBolivia(course.enrollment_starts_on) })
}

/** Badge variant of the course state, the one `courseStatusLabel` and `statusTone` already read. */
export function courseState(
  course: Pick<StudentCourse, 'status' | 'is_enrollment_open' | 'enrollment_starts_on'>, today: string,
): 'success' | 'info' | 'warning' | 'outline' | 'error' {
  if (course.status === 'cancelled') return 'error'
  if (course.status === 'closed') return 'outline'
  if (course.is_enrollment_open) return 'success'
  return today < course.enrollment_starts_on ? 'info' : 'warning'
}

export interface OpeningView {
  confirmed: boolean
  /** «Faltan 3 inscritos para abrir el curso», «Mínimo alcanzado» or, once Registro confirms, «Curso confirmado». */
  text: string
  /** Meter values: paid enrollments out of the ones the course needs. */
  value: number
  max: number
}

/** How far the course is from opening; null for a course that will not open or without the numbers. */
export function openingView(
  course: Pick<StudentCourse, 'status' | 'required_enrolled' | 'missing_enrolled' | 'paid_enrolled' | 'is_covered'>, t: Translate = tEs,
): OpeningView | null {
  const { required_enrolled: required, missing_enrolled: missing, paid_enrolled: paid } = course
  if (course.status === 'cancelled' || !Number.isFinite(required) || !Number.isFinite(missing)) return null
  const max = Math.max(required, 1)
  if (course.status === 'closed') return { confirmed: true, text: t('cc.confirmed'), value: max, max }
  if (course.is_covered || missing <= 0) return { confirmed: true, text: t('cc.covered'), value: max, max }
  return { confirmed: false, text: missing === 1 ? t('cc.missing.one') : t('cc.missing.other', { n: missing }), value: paid, max }
}

/** Ask again only while a request waits for its payment or the document is in review. */
export function intensiveRefetchInterval(view: Pick<StudentIntensiveView, 'document_status' | 'enrollments'> | undefined): number | false {
  if (!view) return false
  const waiting = view.enrollments.some((item) => item.enrollment.status === 'por_pagar' && item.status !== 'cancelled')
  return waiting || view.document_status === 'en_revision' ? STUDENT_REFETCH_MS : false
}

// ── Troncal / complementaria limit (intensive-subject-limits S1) ─────────────────────────────────────────────

export interface LimitSummary {
  /** «En cada curso de verano o invierno: 1 troncal o hasta 2 complementarias». */
  rule: string
  /** «Llevas: Anatomía Humana I (troncal)», one entry per term, or «Llevas: ninguna materia». */
  held: string
}

/** The rule and what the student already holds, shown above the courses; null when there is nothing to choose or hold. */
export function limitSummary(view: Pick<StudentIntensiveView, 'courses' | 'holdings'>, t: Translate = tEs): LimitSummary | null {
  const holdings = (view.holdings ?? []).filter((holding) => holding.subjects.length > 0)
  if (view.courses.length === 0 && holdings.length === 0) return null
  const subject = (item: TermHolding['subjects'][number]) => item.category ? `${item.name} (${t(`ci.cat.${item.category}`)})` : item.name
  const held = holdings.length === 0
    ? t('ci.limit.none')
    : holdings.map((holding) => t('ci.limit.term', { term: termName(holding.term_code, t), subjects: holding.subjects.map(subject).join(', ') })).join('; ')
  return { rule: t('ci.limit.rule'), held: t('ci.limit.held', { held }) }
}

// ── Requesting and cancelling ────────────────────────────────────────────────────────────────────────────────

/** The confirmation before requesting the course or before cancelling the request. */
export function enrollmentConfirmSummary(
  course: Pick<StudentCourse, 'term_code' | 'subject' | 'classes_start_on' | 'classes_end_on' | 'price' | 'payment_ends_on'>,
  action: 'enroll' | 'cancel',
  t: Translate = tEs,
): StudentConfirmSummary {
  const date = formatDateInBolivia(course.payment_ends_on)
  const rows = [
    { label: t('courses.confirm.subject'), value: `${course.subject.code} · ${course.subject.name}` },
    { label: t('courses.confirm.term'), value: termName(course.term_code, t) },
    { label: t('courses.confirm.dates'), value: classDatesLabel(course.classes_start_on, course.classes_end_on, t) },
    { label: t('courses.confirm.price'), value: formatBs(course.price) },
    { label: t('courses.confirm.payUntil'), value: date },
  ]
  if (action === 'enroll') {
    return {
      tone: 'primary', icon: 'enroll', title: t('courses.enrollTitle'), description: t('dlg.review'),
      confirmLabel: t('courses.enrollConfirm'), rows,
      consequence: t('courses.enrollConsequence', { amount: formatAmount(course.price), date }),
    }
  }
  return {
    tone: 'danger', icon: 'cancel', title: t('courses.cancelTitle'), description: t('dlg.review'),
    confirmLabel: t('courses.cancelTitle'), rows, consequence: t('courses.cancelConsequence'),
  }
}

/** The message after the student acts on a course: a request is still to be paid unless the payment was already in. */
export function enrollmentFeedback(
  action: 'enroll' | 'cancel', status: string | undefined, t: Translate = tEs, paid = false,
): { tone: 'info' | 'success'; text: string } {
  if (action === 'cancel') return { tone: 'success', text: t('courses.cancelled') }
  if (status === 'por_pagar' && paid) return { tone: 'info', text: t('courses.requestReceived') }
  return status === 'pendiente'
    ? { tone: 'success', text: t('courses.requestPaid') }
    : { tone: 'info', text: t('courses.requestSent') }
}

// ── Request ticket: request → pay → enrolled ─────────────────────────────────────────────────────────────────

interface StatusLook { label: MessageKey; tone: RequestStatusTone; icon: RequestStatusIcon; hint: MessageKey; current: number }

const LOOKS: Record<EnrollmentStatus, StatusLook> = {
  por_pagar: { label: 'ci.status.por_pagar', tone: 'warn', icon: 'hourglass', hint: 'ci.hint.por_pagar', current: 1 },
  pendiente: { label: 'ci.status.pendiente', tone: 'ok', icon: 'check', hint: 'ci.hint.pendiente', current: 3 },
  realizada: { label: 'ci.status.realizada', tone: 'ok', icon: 'check', hint: 'ci.hint.realizada', current: 3 },
  observada: { label: 'request.observada', tone: 'bad', icon: 'alert', hint: 'ci.hint.observada', current: 2 },
  anulada: { label: 'request.anulada', tone: 'neutral', icon: 'ban', hint: 'ci.hint.anulada', current: 1 },
}
/** A request still `por_pagar` whose payment is already in: only the enrollment is missing. */
const PAID_LOOK: StatusLook = { label: 'ci.status.paid', tone: 'warn', icon: 'hourglass', hint: 'ci.hint.paid', current: 2 }
const FREE_LOOK: StatusLook = { label: 'line.free', tone: 'warn', icon: 'hourglass', hint: 'ci.hint.free', current: 2 }
const UNKNOWN_LOOK: StatusLook = { label: 'request.unknown', tone: 'neutral', icon: 'hourglass', hint: 'ci.hint.unknown', current: 1 }

const OBSERVATION_REASONS = { documentos: 'ci.reason.documentos', pago_pendiente: 'ci.reason.pago_pendiente', otro: 'ci.reason.otro' } as const

export interface PaymentView {
  /** `due`: pay it; `hold`: not yet; `late`: the term passed; `paid`: received; `none`: the course cannot be paid yet. */
  kind: 'due' | 'hold' | 'late' | 'paid' | 'none'
  tone: 'warn' | 'bad' | 'ok' | 'neutral'
  title: string
  note: string | null
  showLink: boolean
  /** The student has to upload the identity document first. */
  documentLink: boolean
}

export interface TicketContext {
  documentStatus?: string
  today: string
}

export interface TicketView {
  status: EnrollmentStatus
  label: string
  tone: RequestStatusTone
  icon: RequestStatusIcon
  hint: string
  /** Labels of the flow (Solicitud → Pago → Inscripción). */
  steps: string[]
  current: number
  /** Registro's message of an observed ticket. */
  message: string | null
  observationReason: string | null
  /** Why a ticket is anulada. */
  reason: string | null
  payment: PaymentView | null
  canCancel: boolean
  /** Why the student can no longer cancel a live ticket. */
  cancelNote: string | null
}

const payment = (kind: PaymentView['kind'], tone: PaymentView['tone'], title: string, note: string | null = null): PaymentView => (
  { kind, tone, title, note, showLink: false, documentLink: false }
)

function coursePayment(item: StudentEnrollment, { documentStatus, today }: TicketContext, t: Translate): PaymentView | null {
  const { status, payment: money } = item.enrollment
  if (status === 'anulada') {
    return item.status === 'cancelled' && money.status === 'pagado' ? payment('paid', 'warn', t('ci.pay.financeReview')) : null
  }
  if (money.status === 'pagado') {
    const free = money.amount === 0
    if (free && (status !== 'por_pagar' || !documentNeeded(documentStatus))) {
      return payment('paid', 'ok', t('line.free'), status === 'por_pagar' ? t('ci.pay.awaitDocument') : null)
    }
    if (status !== 'por_pagar') return payment('paid', 'ok', t('ci.pay.paid'))
    // Received but not enrolled: the document is still pending, or the server says why (e.g. it arrived late).
    // An expired or rejected document: the money is safe and the student is the one who has to act.
    if (documentStatus === 'vencido' || documentStatus === 'rechazado') {
      return { ...payment('paid', 'warn', t('due.uploadTitle'), t('ci.pay.uploadAgainSafe')), documentLink: true }
    }
    if (documentNeeded(documentStatus)) return { ...payment('paid', 'warn', t('ci.pay.received'), t('ci.pay.uploadAgain')), documentLink: true }
    return documentStatus === 'aprobado'
      ? payment('paid', 'warn', money.label ?? t('ci.pay.received'))
      : payment('paid', 'warn', t('ci.pay.received'), t('ci.pay.awaitDocument'))
  }
  if (status !== 'por_pagar') return null
  if (money.status === 'sin_control') return payment('none', 'neutral', t('ci.pay.noControl'), t('ci.pay.noControlNote'))
  const date = formatDateInBolivia(item.payment_ends_on)
  if (documentNeeded(documentStatus)) return { ...payment('hold', 'warn', t('ci.pay.holdUpload'), t('ci.pay.holdDate', { date })), documentLink: true }
  if (documentStatus !== 'aprobado') return payment('hold', 'warn', t('ci.pay.holdReview'), t('ci.pay.holdDate', { date }))
  if (today > item.payment_ends_on) return payment('late', 'bad', t('ci.pay.expired', { date }), t('ci.pay.expiredNote'))
  const amount = formatAmount(money.amount ?? item.price)
  return { ...payment('due', 'bad', t('ci.pay.due', { amount, date }), t('ci.pay.single')), showLink: true }
}

export function ticketView(item: StudentEnrollment, context: TicketContext, t: Translate = tEs): TicketView {
  const { status, observation } = item.enrollment
  const settled = item.enrollment.payment.status === 'pagado'
  const free = settled && item.enrollment.payment.amount === 0
  const look = status === 'por_pagar' && settled ? (free ? FREE_LOOK : PAID_LOOK)
    : Object.hasOwn(LOOKS, status) ? LOOKS[status] : UNKNOWN_LOOK
  const notOpened = status === 'anulada' && item.status === 'cancelled'
  const observationKey = observation && Object.hasOwn(OBSERVATION_REASONS, observation.reason)
    ? OBSERVATION_REASONS[observation.reason as keyof typeof OBSERVATION_REASONS] : null
  let reason: string | null = null
  if (status === 'anulada') {
    if (observation?.reason === 'curso_cancelado') reason = observation.message || observation.label || t('ci.cancelled.default')
    else if (item.status === 'cancelled') reason = item.cancel_reason || t('ci.cancelled.default')
  }
  const canCancel = item.enrollment.can_cancel === true
  const steps = status === 'anulada'
    ? [t('ci.step.request'), t('flow.step.cancelled')]
    : [t('ci.step.request'), t('ci.step.pay'), t('ci.step.enrolled')]
  return {
    status, label: t(notOpened ? 'ci.status.notOpened' : look.label), tone: look.tone, icon: look.icon, hint: t(look.hint),
    steps, current: look.current,
    message: status === 'observada' ? observation?.message ?? null : null,
    observationReason: status === 'observada' && observation
      ? observationKey ? t(observationKey) : observation.label ?? null : null,
    reason,
    payment: coursePayment(item, context, t),
    canCancel,
    cancelNote: !canCancel && status !== 'anulada' && settled && !free ? t('ci.cancelNote.paid') : null,
  }
}

// ── Pending payment on Home ──────────────────────────────────────────────────────────────────────────────────

/** 1.600 or 1.599,50: thousands dot, decimals only when the amount has them. */
export function formatAmount(amount: number): string {
  const cents = Math.round(amount * 100)
  const whole = String(Math.floor(Math.abs(cents) / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  const fraction = Math.abs(cents) % 100
  const sign = cents < 0 ? '-' : ''
  return fraction === 0 ? `${sign}${whole}` : `${sign}${whole},${String(fraction).padStart(2, '0')}`
}

export interface PaymentDue {
  count: number
  total: number
  items: { courseId: number; subject: string; amount: number; endsOn: string }[]
}

/** The requests the student can pay today; null when there is none. */
export function paymentDue(enrollments: StudentEnrollment[], documentStatus: string | undefined, today: string): PaymentDue | null {
  const items = enrollments
    .filter((item) => coursePayment(item, { documentStatus, today }, tEs)?.kind === 'due')
    .map((item) => ({
      courseId: item.id, subject: item.subject.name, amount: item.enrollment.payment.amount ?? item.price, endsOn: item.payment_ends_on,
    }))
  if (items.length === 0) return null
  return { count: items.length, total: items.reduce((sum, item) => sum + item.amount, 0), items }
}

export const INTENSIVE_PATH = '/estudiante/intensivos'
/** Where the identity document is uploaded. */
export const DOCUMENT_PATH = '/estudiante/rematricula#documento'

export interface HomePaymentAction { to: string; title: string; text: string; cta: string }

/** The pending action Home shows when a winter/summer course can be paid. */
export function homePaymentAction(due: PaymentDue, t: Translate = tEs): HomePaymentAction {
  const amount = formatAmount(due.total)
  const text = due.count === 1
    ? t('ci.home.one', { amount, subject: due.items[0].subject, date: formatDateInBolivia(due.items[0].endsOn) })
    : t('ci.home.many', { amount, n: due.count })
  return { to: INTENSIVE_PATH, title: t('ci.home.title'), text, cta: t('ci.home.cta') }
}
