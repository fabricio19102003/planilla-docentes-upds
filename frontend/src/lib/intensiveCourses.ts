// Staff side of intensive courses: class dates, weekly blocks and how a course reads on the staff screens.

import { formatShortDateInBolivia } from './boliviaDates.ts'
import { courseStatus, type BadgeVariant, type CourseStatusInput } from './intensiveCoursesState.ts'

export type StaffCourseStatus = 'open' | 'closed' | 'cancelled'

export interface ClassroomRef { id: number; code: string; name: string }

export interface CourseBlock {
  id: number
  weekday: number
  start_time: string
  end_time: string
  classroom: ClassroomRef | null
}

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
export function classesLabel(course: { classes_start_on: string | null; classes_end_on: string | null }): string {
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
  if (!weekday(block.weekday)) return 'Elige el día.'
  if (!block.start_time || !block.end_time) return 'Indica la hora de inicio y de fin.'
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

export interface BlockPayload { weekday: number; start_time: string; end_time: string; classroom_id?: number }

export function staffCourseQueryParams(filters: StaffCourseFilters): Record<string, string> {
  const params: Record<string, string> = {}
  if (filters.term_code.trim()) params.term_code = filters.term_code.trim()
  if (filters.status) params.status = filters.status
  return params
}

/** Cancelled courses get their own badge; the rest keep the enrollment-window states of the shared helper. */
export function staffCourseStatus(
  course: Omit<CourseStatusInput, 'status'> & { status: StaffCourseStatus }, today: string,
): { label: string; variant: BadgeVariant } {
  if (course.status === 'cancelled') return { label: 'Cancelado', variant: 'error' }
  return courseStatus({ ...course, status: course.status }, today)
}

/** «verano» or «invierno» from the period code (VER/2027, INV/2026); null for any other code. */
export function courseSeason(termCode: string): 'verano' | 'invierno' | null {
  const kind = termCode.split('/')[0]
  return kind === 'VER' ? 'verano' : kind === 'INV' ? 'invierno' : null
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
