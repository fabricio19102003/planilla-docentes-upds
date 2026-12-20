// Staff side of intensive courses: class dates, weekly blocks, minimum enrollment and the close decision.
// Extends the course types and form of `intensiveCoursesState.ts` without changing them.

import { formatShortDateInBolivia } from './boliviaDates.ts'
import {
  courseFormFrom,
  courseFormProblem,
  courseStatus,
  coursePayload,
  courseUpdatePayload,
  emptyCourseForm,
  type AdminIntensiveCourse,
  type BadgeVariant,
  type CourseCreatePayload,
  type CourseForm,
  type CourseUpdatePayload,
  type EnrolledStudent,
} from './intensiveCoursesState.ts'

export type StaffCourseStatus = 'open' | 'closed' | 'cancelled'

export interface ClassroomRef { id: number; code: string; name: string }

export interface CourseBlock {
  id: number
  weekday: number
  start_time: string
  end_time: string
  classroom: ClassroomRef | null
}

export interface StaffCourse extends Omit<AdminIntensiveCourse, 'status'> {
  status: StaffCourseStatus
  classes_start_on: string | null
  classes_end_on: string | null
  blocks: CourseBlock[]
  min_enrolled: number
  below_minimum: boolean
  payment_plantilla: string | null
  cancel_reason: string | null
}

export interface StaffCourseDetail extends StaffCourse { students: EnrolledStudent[] }

export interface StaffCourseFilters { term_code: string; status: StaffCourseStatus | '' }

// ── Weekly blocks ────────────────────────────────────────────────────────────

export const WEEKDAYS: { value: string; label: string; short: string }[] = [
  { value: '1', label: 'Lunes', short: 'Lun' },
  { value: '2', label: 'Martes', short: 'Mar' },
  { value: '3', label: 'Miércoles', short: 'Mié' },
  { value: '4', label: 'Jueves', short: 'Jue' },
  { value: '5', label: 'Viernes', short: 'Vie' },
  { value: '6', label: 'Sábado', short: 'Sáb' },
]

function weekday(value: number | string) {
  return WEEKDAYS.find((day) => day.value === String(value))
}

export function weekdayLabel(value: number | string): string {
  return weekday(value)?.label ?? ''
}

export function blockLabel(block: Pick<CourseBlock, 'weekday' | 'start_time' | 'end_time' | 'classroom'>): string {
  const when = `${weekday(block.weekday)?.short ?? ''} ${block.start_time}–${block.end_time}`
  return block.classroom ? `${when} · ${block.classroom.code}` : when
}

export function sortBlocks<T extends { weekday: number; start_time: string }>(blocks: T[]): T[] {
  return [...blocks].sort((a, b) => a.weekday - b.weekday || a.start_time.localeCompare(b.start_time))
}

/** «25/01 al 26/02», or «Fechas por definir» for a course that has no class dates yet. */
export function classesLabel(course: Pick<StaffCourse, 'classes_start_on' | 'classes_end_on'>): string {
  if (!course.classes_start_on || !course.classes_end_on) return 'Fechas por definir'
  return `${formatShortDateInBolivia(course.classes_start_on)} al ${formatShortDateInBolivia(course.classes_end_on)}`
}

/** Block of the week grid: where it sits (percent of the grid height) and how it reads. */
export interface GridBlock {
  id: number
  dayIndex: number
  top: number
  height: number
  label: string
  room: string | null
}

export interface WeekGridModel {
  days: { value: string; label: string; short: string }[]
  startHour: number
  endHour: number
  /** One entry per visible hour row. */
  hours: number[]
  blocks: GridBlock[]
}

/** Mini week (Lunes a Sábado) of the course: the visible hours wrap the earliest and the latest block. */
export function weekGrid(blocks: Pick<CourseBlock, 'id' | 'weekday' | 'start_time' | 'end_time' | 'classroom'>[]): WeekGridModel {
  const placed = sortBlocks(blocks).filter((block) => weekday(block.weekday))
  if (placed.length === 0) return { days: WEEKDAYS, startHour: 0, endHour: 0, hours: [], blocks: [] }
  const startHour = Math.floor(Math.min(...placed.map((block) => minutes(block.start_time))) / 60)
  const endHour = Math.ceil(Math.max(...placed.map((block) => minutes(block.end_time))) / 60)
  const span = (endHour - startHour) * 60
  return {
    days: WEEKDAYS,
    startHour,
    endHour,
    hours: Array.from({ length: endHour - startHour }, (_, index) => startHour + index),
    blocks: placed.map((block) => ({
      id: block.id,
      dayIndex: WEEKDAYS.findIndex((day) => day.value === String(block.weekday)),
      top: ((minutes(block.start_time) - startHour * 60) / span) * 100,
      height: ((minutes(block.end_time) - minutes(block.start_time)) / span) * 100,
      label: `${weekday(block.weekday)?.short ?? ''} ${block.start_time}–${block.end_time}`,
      room: block.classroom?.code ?? null,
    })),
  }
}

export interface BlockForm {
  /** Stable React key of the row; never sent to the server. */
  key: string
  weekday: string
  start_time: string
  end_time: string
  classroom_id: string
}

let blockCounter = 0

export function newBlockKey(): string {
  blockCounter += 1
  return `new-${blockCounter}`
}

export function emptyBlock(key: string): BlockForm {
  return { key, weekday: '', start_time: '', end_time: '', classroom_id: '' }
}

const BLOCK_ORDER = 'La hora de inicio debe ser anterior a la de fin'

function minutes(time: string): number {
  const [hours, mins] = time.split(':')
  return Number(hours) * 60 + Number(mins)
}

function ownProblem(block: BlockForm): string | null {
  if (!weekday(block.weekday)) return 'Elegí el día.'
  if (!block.start_time || !block.end_time) return 'Indicá la hora de inicio y de fin.'
  if (minutes(block.start_time) >= minutes(block.end_time)) return BLOCK_ORDER
  return null
}

/** One entry per row: its own problem, or the first earlier block of the same day it overlaps. Touching blocks are fine. */
export function blockProblems(blocks: BlockForm[]): (string | null)[] {
  return blocks.map((block, index) => {
    const own = ownProblem(block)
    if (own) return own
    for (let other = 0; other < index; other += 1) {
      const earlier = blocks[other]
      if (ownProblem(earlier) || earlier.weekday !== block.weekday) continue
      if (minutes(block.start_time) < minutes(earlier.end_time) && minutes(earlier.start_time) < minutes(block.end_time)) {
        return `Se superpone con el bloque ${other + 1} (${weekdayLabel(block.weekday)})`
      }
    }
    return null
  })
}

// ── Course form ──────────────────────────────────────────────────────────────

const WHOLE = /^[0-9]+$/
export const DEFAULT_MIN_ENROLLED = '5'

export interface StaffCourseForm extends CourseForm {
  classes_start_on: string
  classes_end_on: string
  blocks: BlockForm[]
  min_enrolled: string
  payment_plantilla: string
}

export interface BlockPayload { weekday: number; start_time: string; end_time: string; classroom_id?: number }

interface ScheduleFields {
  classes_start_on: string | null
  classes_end_on: string | null
  blocks: BlockPayload[]
  min_enrolled: number
  payment_plantilla: string | null
}

export type StaffCourseCreatePayload = CourseCreatePayload & ScheduleFields
export type StaffCourseUpdatePayload = CourseUpdatePayload & ScheduleFields

export function emptyStaffCourseForm(): StaffCourseForm {
  return {
    ...emptyCourseForm(), classes_start_on: '', classes_end_on: '', blocks: [], min_enrolled: DEFAULT_MIN_ENROLLED, payment_plantilla: '',
  }
}

export function staffCourseFormFrom(course: StaffCourse): StaffCourseForm {
  return {
    ...courseFormFrom({ ...course, status: course.status === 'closed' ? 'closed' : 'open' }),
    classes_start_on: course.classes_start_on ?? '',
    classes_end_on: course.classes_end_on ?? '',
    blocks: course.blocks.map((block) => ({
      key: `block-${block.id}`, weekday: String(block.weekday), start_time: block.start_time, end_time: block.end_time,
      classroom_id: block.classroom ? String(block.classroom.id) : '',
    })),
    min_enrolled: String(course.min_enrolled),
    payment_plantilla: course.payment_plantilla ?? '',
  }
}

/** The previous course rules first, then class dates (in pairs, not before enrollment opens), blocks and the minimum. */
export function staffCourseFormProblem(form: StaffCourseForm, mode: 'create' | 'edit'): string | null {
  const base = courseFormProblem(form, mode)
  if (base) return base
  const { classes_start_on: start, classes_end_on: end } = form
  if (Boolean(start) !== Boolean(end)) return 'Indicá las dos fechas de clases (inicio y fin).'
  if (!start && form.blocks.length > 0) return 'Indicá las fechas de clases para cargar el horario semanal'
  if (start && end) {
    if (end < start) return 'La fecha de fin de las clases debe ser igual o posterior a la de inicio'
    if (start < form.enrollment_starts_on) return 'Las clases no pueden empezar antes de que abra la inscripción'
  }
  const problems = blockProblems(form.blocks)
  const failing = problems.findIndex((problem) => problem !== null)
  if (failing >= 0) return `Bloque ${failing + 1}: ${problems[failing]}`
  const min = form.min_enrolled.trim()
  if (!WHOLE.test(min) || Number(min) < 1) return 'El mínimo de inscritos es un entero de 1 o más.'
  if (Number(min) > Number(form.capacity)) return 'El mínimo de inscritos no puede superar los cupos'
  return null
}

function schedule(form: StaffCourseForm): ScheduleFields {
  return {
    classes_start_on: form.classes_start_on || null,
    classes_end_on: form.classes_end_on || null,
    blocks: form.blocks.map((block) => ({
      weekday: Number(block.weekday), start_time: block.start_time, end_time: block.end_time,
      ...(block.classroom_id ? { classroom_id: Number(block.classroom_id) } : {}),
    })),
    min_enrolled: Number(form.min_enrolled),
    payment_plantilla: form.payment_plantilla.trim() || null,
  }
}

export function staffCoursePayload(form: StaffCourseForm): StaffCourseCreatePayload {
  return { ...coursePayload(form), ...schedule(form) }
}

export function staffCourseUpdatePayload(form: StaffCourseForm): StaffCourseUpdatePayload {
  return { ...courseUpdatePayload(form), ...schedule(form) }
}

export function staffCourseQueryParams(filters: StaffCourseFilters): Record<string, string> {
  const params: Record<string, string> = {}
  if (filters.term_code.trim()) params.term_code = filters.term_code.trim()
  if (filters.status) params.status = filters.status
  return params
}

/** Cancelled courses get their own badge; the rest keep the enrollment-window states of the shared helper. */
export function staffCourseStatus(
  course: Pick<StaffCourse, 'status' | 'is_enrollment_open' | 'enrollment_starts_on'>, today: string,
): { label: string; variant: BadgeVariant } {
  if (course.status === 'cancelled') return { label: 'Cancelado', variant: 'error' }
  return courseStatus({ ...course, status: course.status === 'closed' ? 'closed' : 'open' }, today)
}

// ── Minimum enrollment and the close decision ────────────────────────────────

export function minEnrollmentLabel(course: Pick<StaffCourse, 'enrolled' | 'min_enrolled'>): string {
  return `${course.enrolled} de mínimo ${course.min_enrolled}`
}

/** «Aún no alcanza el mínimo» only while the course is open and below it. */
export function minEnrollmentNotice(course: Pick<StaffCourse, 'status' | 'below_minimum'>): string | null {
  return course.status === 'open' && course.below_minimum ? 'Aún no alcanza el mínimo' : null
}

/** «verano» or «invierno» from the period code (VER/2027, INV/2026); null for any other code. */
export function courseSeason(termCode: string): 'verano' | 'invierno' | null {
  const kind = termCode.split('/')[0]
  return kind === 'VER' ? 'verano' : kind === 'INV' ? 'invierno' : null
}

/** How far the enrollment is: against the minimum that makes the course run and against the capacity. */
export function enrollmentProgress(course: Pick<StaffCourse, 'enrolled' | 'min_enrolled' | 'capacity'>) {
  const { enrolled, min_enrolled: min, capacity } = course
  return {
    enrolled,
    min,
    capacity,
    minPercent: min <= 0 ? 100 : Math.min(100, Math.round((enrolled / min) * 100)),
    capacityPercent: capacity <= 0 ? 0 : Math.min(100, Math.round((enrolled / capacity) * 100)),
    reached: enrolled >= min,
  }
}

export type CloseDecision = 'confirm' | 'cancel'

export const CLOSE_DECISIONS: { value: CloseDecision; label: string }[] = [
  { value: 'confirm', label: 'Confirmar el curso' },
  { value: 'cancel', label: 'Cancelar el curso' },
]

/** Below the minimum Registro must decide; at or above it closing needs no decision. */
export function closeNeedsDecision(course: Pick<StaffCourse, 'below_minimum'>): boolean {
  return course.below_minimum
}

export function closeReady(course: Pick<StaffCourse, 'below_minimum'>, decision: CloseDecision | ''): boolean {
  return !closeNeedsDecision(course) || decision !== ''
}

/** Why «Cerrar inscripción» is off, or null when it is allowed (same rule as `closeReady`). */
export function closeBlockReason(course: Pick<StaffCourse, 'below_minimum'>, decision: CloseDecision | ''): string | null {
  return closeReady(course, decision) ? null : 'Elige una opción para continuar'
}

/** Body of the close request: the decision only travels when the course is below its minimum. */
export function closeBody(course: Pick<StaffCourse, 'below_minimum'>, decision: CloseDecision | ''): { decision?: CloseDecision } {
  return closeNeedsDecision(course) && decision !== '' ? { decision } : {}
}

/** Payment tally of a course's tickets; a cancelled (anulada) enrollment owes nothing, so it is left out. */
export function coursePaymentCounts(rows: { status: string; payment: { status: string } }[]): { pagado: number; pendiente: number; sin_control: number } {
  const counts = { pagado: 0, pendiente: 0, sin_control: 0 }
  for (const row of rows) {
    if (row.status === 'anulada') continue
    const status = row.payment.status
    if (status === 'pagado' || status === 'pendiente' || status === 'sin_control') counts[status] += 1
  }
  return counts
}
