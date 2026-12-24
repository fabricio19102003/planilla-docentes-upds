// Staff side of intensive courses (enrollment-order S7-S13, S24): one fixed price, the course opens when the paid
// enrollments cover the teacher's pay, no capacity.

import { formatDateInBolivia } from './boliviaDates.ts'
import { blockProblems, staffCourseStatus, type BlockForm, type BlockPayload, type CourseBlock, type StaffCourseStatus } from './intensiveCourses.ts'
import { isValidTerm, type BadgeVariant, type EnrolledStudent } from './intensiveCoursesState.ts'
import { formatBs } from './reenrollmentState.ts'
import { addDays } from './reenrollmentWaiting.ts'

export interface StaffSettings {
  theory_hourly_rate: number | null
  practice_hourly_rate: number | null
  price: number
  /** What a new course starts with: both dates or none. */
  enrollment_starts_on: string | null
  enrollment_ends_on: string | null
  payment_days: number
  is_configured: boolean
}

export interface Course {
  id: number
  term_code: string
  subject: { id: number; code: string; name: string }
  teacher: { ci: string; full_name: string }
  price: number
  required_enrolled: number
  paid_enrolled: number
  missing_enrolled: number
  is_covered: boolean
  /** Requests waiting for their payment. */
  requested: number
  enrollment_starts_on: string
  enrollment_ends_on: string
  payment_ends_on: string
  is_enrollment_open: boolean
  theory_hours: number
  practice_hours: number
  status: StaffCourseStatus
  classes_start_on: string | null
  classes_end_on: string | null
  blocks: CourseBlock[]
  cancel_reason: string | null
  teacher_pay: number
  final_enrolled: number | null
  room_capacity: number | null
  over_room_capacity: boolean
  covered_at: string | null
  closed_at: string | null
  payment_plantilla: string | null
  payment_warning: string | null
}

export interface CourseDetail extends Course { students: EnrolledStudent[] }

const DECIMAL = /^\d{1,8}([.,]\d{1,2})?$/
const MAX_HOURS = 1000

function toNumber(value: string): number {
  return Number(value.trim().replace(',', '.'))
}

const isAmount = (value: string) => DECIMAL.test(value.trim()) && toNumber(value) > 0

// ── Settings ─────────────────────────────────────────────────────────────────

export interface SettingsForm {
  theory_hourly_rate: string
  practice_hourly_rate: string
  price: string
  enrollment_starts_on: string
  enrollment_ends_on: string
  payment_days: string
}

export function settingsFormFrom(settings: StaffSettings): SettingsForm {
  const text = (value: number | null) => (value === null ? '' : String(value))
  return {
    theory_hourly_rate: text(settings.theory_hourly_rate), practice_hourly_rate: text(settings.practice_hourly_rate),
    price: String(settings.price), enrollment_starts_on: settings.enrollment_starts_on ?? '',
    enrollment_ends_on: settings.enrollment_ends_on ?? '', payment_days: String(settings.payment_days),
  }
}

export function settingsProblem(form: SettingsForm): string | null {
  for (const [name, value] of [['teoría', form.theory_hourly_rate], ['práctica', form.practice_hourly_rate]]) {
    if (!value.trim()) return `Indica la tarifa por hora de ${name}.`
    if (!isAmount(value)) return `La tarifa por hora de ${name} debe ser un número mayor a 0, con hasta 2 decimales.`
  }
  if (!isAmount(form.price)) return 'El precio por materia debe ser un número mayor a 0, con hasta 2 decimales.'
  const { enrollment_starts_on: starts, enrollment_ends_on: ends } = form
  if (Boolean(starts) !== Boolean(ends)) return 'Indica la fecha de inicio y la de fin de inscripciones, o ninguna.'
  if (ends < starts) return 'La fecha de fin debe ser igual o posterior a la de inicio.'
  if (!/^\d+$/.test(form.payment_days) || Number(form.payment_days) > 60) return 'Los días para pagar van de 0 a 60.'
  return null
}

export function settingsPayload(form: SettingsForm) {
  return {
    theory_hourly_rate: toNumber(form.theory_hourly_rate), practice_hourly_rate: toNumber(form.practice_hourly_rate),
    price: toNumber(form.price), enrollment_starts_on: form.enrollment_starts_on || null,
    enrollment_ends_on: form.enrollment_ends_on || null, payment_days: Number(form.payment_days),
  }
}

export type SettingsPayload = ReturnType<typeof settingsPayload>

export function settingsSummary(settings: StaffSettings): string {
  if (settings.theory_hourly_rate === null || settings.practice_hourly_rate === null) {
    return 'Sin configurar: define las tarifas por hora para poder abrir cursos.'
  }
  const days = settings.payment_days === 1 ? '1 día' : `${settings.payment_days} días`
  return `Precio por materia ${formatBs(settings.price)} · teoría ${formatBs(settings.theory_hourly_rate)} y práctica ${formatBs(settings.practice_hourly_rate)} por hora · ${days} para pagar`
}

// ── Course form ──────────────────────────────────────────────────────────────

export interface CourseForm {
  term_code: string
  subject_code: string
  teacher_ci: string
  enrollment_starts_on: string
  enrollment_ends_on: string
  payment_ends_on: string
  classes_start_on: string
  classes_end_on: string
  blocks: BlockForm[]
  theory_hours: string
  practice_hours: string
  payment_plantilla: string
  /** Only an existing course has its own price to change. */
  price: string
}

export function emptyCourseForm(settings?: StaffSettings): CourseForm {
  const starts = settings?.enrollment_starts_on ?? ''
  const ends = settings?.enrollment_ends_on ?? ''
  return {
    term_code: '', subject_code: '', teacher_ci: '', enrollment_starts_on: starts, enrollment_ends_on: ends,
    payment_ends_on: ends && settings ? addDays(ends, settings.payment_days) : '',
    classes_start_on: '', classes_end_on: '', blocks: [], theory_hours: '', practice_hours: '', payment_plantilla: '', price: '',
  }
}

/** A new end moves the payment deadline with it, unless the staff chose another one. */
export function withEnrollmentEnd(form: CourseForm, ends: string, paymentDays: number): CourseForm {
  const follows = !form.payment_ends_on || (form.enrollment_ends_on !== '' && form.payment_ends_on === addDays(form.enrollment_ends_on, paymentDays))
  return { ...form, enrollment_ends_on: ends, payment_ends_on: follows && ends ? addDays(ends, paymentDays) : form.payment_ends_on }
}

export function courseFormFrom(course: Course): CourseForm {
  return {
    term_code: course.term_code, subject_code: course.subject.code, teacher_ci: course.teacher.ci,
    enrollment_starts_on: course.enrollment_starts_on, enrollment_ends_on: course.enrollment_ends_on,
    payment_ends_on: course.payment_ends_on, classes_start_on: course.classes_start_on ?? '',
    classes_end_on: course.classes_end_on ?? '',
    blocks: course.blocks.map((block) => ({
      key: `block-${block.id}`, weekday: String(block.weekday), start_time: block.start_time, end_time: block.end_time,
      classroom_id: block.classroom ? String(block.classroom.id) : '',
    })),
    theory_hours: String(course.theory_hours), practice_hours: String(course.practice_hours),
    payment_plantilla: course.payment_plantilla ?? '', price: String(course.price),
  }
}

export function courseFormProblem(form: CourseForm, mode: 'create' | 'edit'): string | null {
  if (mode === 'create') {
    if (!isValidTerm(form.term_code)) return 'El período va como VER/AAAA o INV/AAAA (ej: VER/2027).'
    if (!form.subject_code) return 'Elige la materia.'
  }
  if (!form.teacher_ci) return 'Elige el docente.'
  const { enrollment_starts_on: starts, enrollment_ends_on: ends, payment_ends_on: payment } = form
  if (!starts || !ends) return 'Indica las fechas de inscripción.'
  if (ends < starts) return 'La fecha de fin debe ser igual o posterior a la de inicio'
  if (!payment) return 'Indica hasta qué día se puede pagar.'
  if (payment < ends) return 'El plazo de pago no puede terminar antes que la inscripción.'
  const hours = [form.theory_hours.trim(), form.practice_hours.trim()]
  if (hours.some((value) => (value === '' ? mode === 'edit' : !/^\d+$/.test(value) || Number(value) > MAX_HOURS))) {
    return `Las horas son enteros entre 0 y ${MAX_HOURS}.`
  }
  if (hours.every((value) => value !== '' && Number(value) === 0)) return 'Las horas de teoría y práctica no pueden ser ambas cero'
  const { classes_start_on: first, classes_end_on: last } = form
  if (Boolean(first) !== Boolean(last)) return 'Indica las dos fechas de clases (inicio y fin).'
  if (!first && form.blocks.length > 0) return 'Indica las fechas de clases para cargar el horario semanal'
  if (first && last) {
    if (last < first) return 'La fecha de fin de las clases debe ser igual o posterior a la de inicio'
    if (first < starts) return 'Las clases no pueden empezar antes de que abra la inscripción'
  }
  const problems = blockProblems(form.blocks)
  const failing = problems.findIndex((problem) => problem !== null)
  if (failing >= 0) return `Bloque ${failing + 1}: ${problems[failing]}`
  if (mode === 'edit' && !isAmount(form.price)) return 'El precio debe ser un número mayor a 0, con hasta 2 decimales.'
  return null
}

function fields(form: CourseForm) {
  return {
    teacher_ci: form.teacher_ci, enrollment_starts_on: form.enrollment_starts_on, enrollment_ends_on: form.enrollment_ends_on,
    payment_ends_on: form.payment_ends_on, classes_start_on: form.classes_start_on || null,
    classes_end_on: form.classes_end_on || null,
    blocks: form.blocks.map((block): BlockPayload => ({
      weekday: Number(block.weekday), start_time: block.start_time, end_time: block.end_time,
      ...(block.classroom_id ? { classroom_id: Number(block.classroom_id) } : {}),
    })),
    payment_plantilla: form.payment_plantilla.trim() || null,
  }
}

/** Empty hours are left out: the server takes them from the curriculum. */
function hourFields(form: CourseForm): { theory_hours?: number; practice_hours?: number } {
  return {
    ...(form.theory_hours.trim() ? { theory_hours: Number(form.theory_hours) } : {}),
    ...(form.practice_hours.trim() ? { practice_hours: Number(form.practice_hours) } : {}),
  }
}

export function createPayload(form: CourseForm) {
  return { term_code: form.term_code, subject_code: form.subject_code, ...fields(form), ...hourFields(form) }
}

export function updatePayload(form: CourseForm) {
  return { ...fields(form), ...hourFields(form), price: toNumber(form.price) }
}

export type CourseCreatePayload = ReturnType<typeof createPayload>
export type CourseUpdatePayload = ReturnType<typeof updatePayload>

// ── Opening ──────────────────────────────────────────────────────────────────

export function openingView(course: Pick<Course, 'status' | 'is_covered' | 'missing_enrolled'>): { label: string; variant: BadgeVariant } {
  if (course.status === 'cancelled') return { label: 'No se abrió', variant: 'error' }
  if (course.is_covered || course.missing_enrolled === 0) return { label: 'Curso confirmado', variant: 'success' }
  const missing = course.missing_enrolled
  return { label: `${missing === 1 ? 'Falta 1 inscrito' : `Faltan ${missing} inscritos`} para abrir el curso`, variant: 'warning' }
}

/** The enrollment-window state of the course; a course Registro did not open says so. */
export function courseStatusView(course: Pick<Course, 'status' | 'is_enrollment_open' | 'enrollment_starts_on'>, today: string) {
  return course.status === 'cancelled' ? { label: 'No abierto', variant: 'error' as const } : staffCourseStatus(course, today)
}

export function roomWarning(course: Pick<Course, 'over_room_capacity' | 'paid_enrolled' | 'room_capacity'>): string | null {
  return course.over_room_capacity
    ? `Hay ${course.paid_enrolled} inscritos y el aula más pequeña del horario tiene ${course.room_capacity} lugares.`
    : null
}

/** The server's refusal of a plantilla another course or a payment concept uses, to show beside that field. */
export function plantillaProblem(error: unknown): string | null {
  const response = (error as { response?: { status?: number; data?: { detail?: unknown } } } | null)?.response
  const detail = response?.data?.detail
  return response?.status === 409 && typeof detail === 'string' && /plantilla/i.test(detail) ? detail : null
}

// ── Closing ──────────────────────────────────────────────────────────────────

export type CloseDecision = 'confirm' | 'not_open'

export const DECISION_LABELS: Record<CloseDecision, string> = { confirm: 'Confirmar curso', not_open: 'No abrir' }

type CloseInput = Pick<Course, 'payment_ends_on' | 'paid_enrolled' | 'required_enrolled' | 'requested' | 'payment_plantilla'>

export function closeOptions(course: CloseInput, today: string) {
  const after = today > course.payment_ends_on
  const covered = course.paid_enrolled >= course.required_enrolled
  const last = formatDateInBolivia(course.payment_ends_on)
  const noPlantilla = !course.payment_plantilla && course.requested > 0
  const confirmReason = noPlantilla
    ? 'Indica la plantilla de pago: las solicitudes en espera nunca podrían pagarse.'
    : after || covered ? null : `Sin los inscritos necesarios podrás confirmarlo cuando venza el plazo de pago (${last}).`
  const notOpenReason = after ? null : `Podrás decidir no abrirlo cuando venza el plazo de pago (${last}).`
  return {
    confirm: { allowed: confirmReason === null, reason: confirmReason, early: !after },
    not_open: { allowed: notOpenReason === null, reason: notOpenReason },
  }
}

const paidEnrolled = (count: number) => (count === 1 ? '1 inscrito pagado' : `${count} inscritos pagados`)
const unpaid = (count: number) => (count === 1 ? '1 solicitud sin pagar' : `${count} solicitudes sin pagar`)

export function closeConsequence(course: Pick<Course, 'paid_enrolled' | 'required_enrolled' | 'requested'>, decision: CloseDecision): string[] {
  const { paid_enrolled: paid, requested } = course
  if (decision === 'confirm') {
    const missing = Math.max(0, course.required_enrolled - paid)
    return [
      `El curso se dicta con ${paidEnrolled(paid)}${missing > 0 ? `, aunque faltan ${missing} para cubrir el pago docente` : ''}.`,
      'Se cierra la inscripción y se avisa a quienes lo pidieron. Ya no podrás editar el precio, las fechas ni el docente.',
      ...(requested > 0 ? [`Queda${requested === 1 ? '' : 'n'} ${unpaid(requested)}: se anula${requested === 1 ? '' : 'n'} con el siguiente reporte de pagos que traiga la plantilla del curso, una vez vencido el plazo.`] : []),
    ]
  }
  return [
    'El curso no se abre y no se puede deshacer.',
    paid === 0 ? 'No hay inscritos pagados.' : `Se ${paid === 1 ? 'abre 1 ticket financiero' : `abren ${paid} tickets financieros`} «Curso no abierto», para devolver o trasladar cada pago con Finanzas.`,
    ...(requested > 0 ? [`${requested === 1 ? '1 solicitud sin pagar se anula' : `${requested} solicitudes sin pagar se anulan`}.`] : []),
    'Cada estudiante recibe un aviso en su portal.',
  ]
}

// ── Annulment ────────────────────────────────────────────────────────────────

export function annulProblem(reason: string): string | null {
  const length = reason.trim().length
  return length < 5 || length > 500 ? 'El motivo debe tener entre 5 y 500 caracteres.' : null
}

export function annulConsequence(ticket: { status: string; payment: { status: string } }): string {
  const paid = ticket.payment.status === 'pagado' || ['pendiente', 'observada', 'realizada'].includes(ticket.status)
  return paid
    ? 'El pago ya está registrado: se abre un ticket financiero «Pago sin inscripción» para verlo con Finanzas, el estudiante recibe un aviso con el motivo y no podrá volver a pedir este curso por su cuenta.'
    : 'Se anula la solicitud y el estudiante recibe un aviso con el motivo.'
}
