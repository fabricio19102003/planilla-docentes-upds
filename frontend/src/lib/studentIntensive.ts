// Types and pure helpers of the student's winter/summer courses: class dates and weekly schedule, minimum enrollment,
// the enrollment ticket (status, cancel rule) and its payment. No React and no alias imports, so they run under node --test.

import { tEs, type MessageKey, type Translate } from '../i18n/student/core.ts'
import { seasonTone } from '../components/student/courses/course-season.ts'
import type { StudentConfirmSummary } from '../components/student/confirm-dialog.ts'
import { canCancelRequest, requestFlow } from '../components/student/reenrollment/reenrollment-view.ts'
import { requestStatusView, type RequestStatus, type RequestStatusIcon, type RequestStatusTone } from '../components/student/status.ts'
import { priceLabel, termName, weekdayTitle } from '../components/student/student-labels.ts'
import { formatDateInBolivia } from './boliviaDates.ts'
import { formatBs } from './reenrollmentState.ts'
import type { ScheduleEntry, StudentScheduleView } from './studentScheduleState.ts'

export type CourseStatus = 'open' | 'closed' | 'cancelled'
export type PaymentStatus = 'pagado' | 'pendiente' | 'sin_control'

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
  capacity: number
  enrolled: number
  free: number
  is_full: boolean
  enrollment_starts_on: string
  enrollment_ends_on: string
  is_enrollment_open: boolean
  theory_hours: number
  practice_hours: number
  status: CourseStatus
  price: { amount: number; is_final: boolean }
  teacher_name: string
  /** Optional: courses created before the schedule existed have none («Fechas por definir»). */
  classes_start_on?: string | null
  classes_end_on?: string | null
  blocks?: CourseBlock[]
  min_enrolled?: number
  below_minimum?: boolean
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
    status: RequestStatus
    observation: EnrollmentObservation | null
    payment: EnrollmentPayment
    enrolled_at: string
  }
}

/** What the student holds (every enrollment but the annulled ones) in one term. */
export interface TermHolding {
  term_code: string
  subjects: { code: string; name: string; category: SubjectCategory | null }[]
}

export interface StudentIntensiveView { courses: StudentCourse[]; enrollments: StudentEnrollment[]; holdings?: TermHolding[] }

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

// ── Offered courses (S2) and minimum enrollment (S3) ─────────────────────────────────────────────────────────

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

export interface MinimumView {
  /** «3 de mínimo 5 inscritos». */
  label: string
  /** The warning while the course is under its minimum; null otherwise. */
  notice: string | null
}

/** The minimum enrollment as the student sees it while the course is open; null when it is closed or has no minimum. */
export function minimumView(
  course: Pick<StudentCourse, 'status' | 'enrolled' | 'min_enrolled' | 'below_minimum'>, t: Translate = tEs,
): MinimumView | null {
  if (course.status !== 'open' || typeof course.min_enrolled !== 'number') return null
  const below = typeof course.below_minimum === 'boolean' ? course.below_minimum : course.enrolled < course.min_enrolled
  return {
    label: t('ci.min.label', { n: course.enrolled, min: course.min_enrolled }),
    notice: below ? t('ci.min.notice') : null,
  }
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

// ── Enrolling and cancelling (qa-feedback S3, S4) ────────────────────────────────────────────────────────────

/** The confirmation before asking for the enrollment or before cancelling it: the course in four rows and what happens next. */
export function enrollmentConfirmSummary(
  course: Pick<StudentCourse, 'term_code' | 'subject' | 'classes_start_on' | 'classes_end_on' | 'price'>,
  action: 'enroll' | 'cancel',
  t: Translate = tEs,
): StudentConfirmSummary {
  const rows = [
    { label: t('courses.confirm.subject'), value: `${course.subject.code} · ${course.subject.name}` },
    { label: t('courses.confirm.term'), value: termName(course.term_code, t) },
    { label: t('courses.confirm.dates'), value: classDatesLabel(course.classes_start_on, course.classes_end_on, t) },
    { label: t('courses.confirm.price'), value: priceLabel(course.price, formatBs, t) },
  ]
  if (action === 'enroll') {
    return {
      tone: 'primary', icon: 'enroll', title: t('courses.enrollTitle'), description: t('dlg.review'),
      confirmLabel: t('courses.enrollConfirm'), rows, consequence: t('courses.enrollConsequence'),
    }
  }
  return {
    tone: 'danger', icon: 'cancel', title: t('courses.cancelTitle'), description: t('dlg.review'),
    confirmLabel: t('courses.cancelTitle'), rows, consequence: t('courses.cancelConsequence'),
  }
}

/**
 * The message after the student acts on a course. Enrolling only sends a request: Registro decides, so it is an info message
 * («Enviaste tu solicitud…») and never a green «you are in»; cancelling is done at once, so it reads as success.
 */
export function enrollmentFeedback(action: 'enroll' | 'cancel', t: Translate = tEs): { tone: 'info' | 'success'; text: string } {
  return action === 'cancel'
    ? { tone: 'success', text: t('courses.cancelled') }
    : { tone: 'info', text: t('courses.requestSent') }
}

// ── Enrollment ticket (S4) ───────────────────────────────────────────────────────────────────────────────────

/** The student can cancel a pendiente or observada enrollment only while the course still takes enrollments. */
export function canCancelEnrollment(item: Pick<StudentEnrollment, 'status' | 'is_enrollment_open' | 'enrollment'>): boolean {
  return canCancelRequest(item.enrollment.status, item.status === 'open' && item.is_enrollment_open)
}

const OBSERVATION_REASONS = { documentos: 'ci.reason.documentos', pago_pendiente: 'ci.reason.pago_pendiente', otro: 'ci.reason.otro' } as const

export interface TicketView {
  status: RequestStatus
  label: string
  tone: RequestStatusTone
  icon: RequestStatusIcon
  hint: string
  /** Labels of the status flow (Enviada → En revisión | Observada | Anulada → Realizada). */
  steps: string[]
  current: number
  /** Registro's message of an observed ticket. */
  message: string | null
  observationReason: string | null
  /** Why a ticket of a cancelled course is anulada. */
  reason: string | null
  canCancel: boolean
  /** Why the student can no longer cancel a live ticket. */
  cancelNote: string | null
}

export function ticketView(item: StudentEnrollment, t: Translate = tEs): TicketView {
  const { status, observation } = item.enrollment
  const look = requestStatusView(status, t)
  const flow = requestFlow(status, t)
  const canCancel = canCancelEnrollment(item)
  const live = status === 'pendiente' || status === 'observada'
  const observationKey = observation && observation.reason in OBSERVATION_REASONS
    ? OBSERVATION_REASONS[observation.reason as keyof typeof OBSERVATION_REASONS] : null
  let reason: string | null = null
  if (status === 'anulada') {
    if (observation?.reason === 'curso_cancelado') reason = observation.message || observation.label || t('ci.cancelled.default')
    else if (item.status === 'cancelled') reason = item.cancel_reason || t('ci.cancelled.default')
  }
  return {
    status, label: look.label, tone: look.tone, icon: look.icon, hint: t(`ci.hint.${status}`),
    steps: flow.steps.map((step) => step.label), current: flow.current,
    message: status === 'observada' ? observation?.message ?? null : null,
    observationReason: status === 'observada' && observation
      ? observationKey ? t(observationKey) : observation.label ?? null : null,
    reason, canCancel, cancelNote: live && !canCancel ? t('ci.cancelNote.closed') : null,
  }
}

// ── Payment (S5) ─────────────────────────────────────────────────────────────────────────────────────────────

/** 1.600 or 1.599,50: thousands dot, decimals only when the amount has them. */
export function formatAmount(amount: number): string {
  const cents = Math.round(amount * 100)
  const whole = String(Math.floor(Math.abs(cents) / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  const fraction = Math.abs(cents) % 100
  const sign = cents < 0 ? '-' : ''
  return fraction === 0 ? `${sign}${whole}` : `${sign}${whole},${String(fraction).padStart(2, '0')}`
}

export interface PaymentView {
  kind: 'provisional' | 'due' | 'paid' | 'none'
  tone: 'warn' | 'bad' | 'ok' | 'neutral'
  title: string
  /** Extra sentence under the title: the single-payment note, or why nothing is controlled. */
  note: string | null
  /** Show the link to the payment portal. */
  showLink: boolean
}

/** What the student reads about the payment of one ticket; null for an anulada one, which has nothing to pay. */
export function paymentView(item: StudentEnrollment, t: Translate = tEs): PaymentView | null {
  const { status, payment } = item.enrollment
  if (status === 'anulada') return null
  if (payment.status === 'sin_control') return { kind: 'none', tone: 'neutral', title: t('ci.pay.noControl'), note: t('ci.pay.noControlNote'), showLink: false }
  if (payment.status === 'pagado') return { kind: 'paid', tone: 'ok', title: t('ci.pay.paid'), note: null, showLink: false }
  if (item.status !== 'closed') {
    return { kind: 'provisional', tone: 'warn', title: t('ci.pay.provisional', { price: formatAmount(item.price.amount) }), note: null, showLink: false }
  }
  const amount = payment.amount ?? item.price.amount
  return { kind: 'due', tone: 'bad', title: t('ci.pay.due', { amount: formatAmount(amount) }), note: t('ci.pay.single'), showLink: true }
}

export interface PaymentDue {
  count: number
  total: number
  items: { courseId: number; subject: string; amount: number }[]
}

/** The tickets whose course already closed and still owe the payment; null when nothing is due. */
export function paymentDue(enrollments: StudentEnrollment[]): PaymentDue | null {
  const items = enrollments
    .filter((item) => paymentView(item)?.kind === 'due')
    .map((item) => ({ courseId: item.id, subject: item.subject.name, amount: item.enrollment.payment.amount ?? item.price.amount }))
  if (items.length === 0) return null
  return { count: items.length, total: items.reduce((sum, item) => sum + item.amount, 0), items }
}

export const INTENSIVE_PATH = '/estudiante/intensivos'

export interface HomePaymentAction { to: string; title: string; text: string; cta: string }

/** The pending action Home shows when a winter/summer course payment is due. */
export function homePaymentAction(due: PaymentDue, t: Translate = tEs): HomePaymentAction {
  const amount = formatAmount(due.total)
  const text = due.count === 1
    ? t('ci.home.one', { amount, subject: due.items[0].subject })
    : t('ci.home.many', { amount, n: due.count })
  return { to: INTENSIVE_PATH, title: t('ci.home.title'), text, cta: t('ci.home.cta') }
}
