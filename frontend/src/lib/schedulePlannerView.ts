import type { AcademicScheduleAssignment, AcademicScheduleBlock, ScheduleWorkloadItem } from '../api/types'
import type { Tone } from '../components/shared/tones'
import { semesterTone } from './academicTones.ts'

/**
 * Presentation helpers for the schedule planner: KPIs, block colors and workload bars.
 * Everything here is display-only; none of it changes what the backend pays or validates.
 */

/**
 * UI-only reference for the teacher workload bar: a full bar is 40 h/week and anything above it
 * is highlighted as overloaded. It is not a business rule; the backend decides the real limits.
 */
export const TEACHER_WEEKLY_LOAD_MAX_HOURS = 40

export interface PlannerKpis {
  blocks: number
  unassigned: number
  paidHours: number
  teachers: number
}

/** Totals for the active draft; a block with no current assignment counts as "sin docente". */
export function plannerKpis(
  blocks: readonly Pick<AcademicScheduleBlock, 'id' | 'paid_hours'>[],
  assignments: Readonly<Record<number, Pick<AcademicScheduleAssignment, 'teacher_ci'> | null | undefined>>,
): PlannerKpis {
  const teachers = new Set<string>()
  let unassigned = 0
  let paidHours = 0
  for (const block of blocks) {
    paidHours += block.paid_hours
    const assignment = assignments[block.id]
    if (assignment) teachers.add(assignment.teacher_ci)
    else unassigned += 1
  }
  return { blocks: blocks.length, unassigned, paidHours, teachers: teachers.size }
}

/** Semester decides the color; practice blocks get a dashed border to tell them from theory. */
export function blockTone(
  block: Pick<AcademicScheduleBlock, 'activity_type'> & { offering: Pick<AcademicScheduleBlock['offering'], 'semester'> },
): { tone: Tone; dashed: boolean } {
  return { tone: semesterTone(block.offering.semester), dashed: block.activity_type === 'practice' }
}

export interface WorkloadSegments {
  theoryPct: number
  practicePct: number
  overloaded: boolean
}

/** Theory/practice minutes as percentages of `TEACHER_WEEKLY_LOAD_MAX_HOURS`, scaled down to fit when over it. */
export function workloadSegments(
  item: Pick<ScheduleWorkloadItem, 'theory_minutes_week' | 'practice_minutes_week'>,
): WorkloadSegments {
  const maxMinutes = TEACHER_WEEKLY_LOAD_MAX_HOURS * 60
  const total = item.theory_minutes_week + item.practice_minutes_week
  const scale = total > maxMinutes ? total : maxMinutes
  return {
    theoryPct: (item.theory_minutes_week / scale) * 100,
    practicePct: (item.practice_minutes_week / scale) * 100,
    overloaded: total > maxMinutes,
  }
}

export function draftStatusTone(status: 'draft' | 'published' | 'archived'): Tone {
  if (status === 'draft') return 'info'
  return status === 'published' ? 'success' : 'neutral'
}

const fold = (value: string) => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim()

export interface ClassroomChoice {
  value: string
  label: string
  /** False when the room is smaller than the group; it stays listed, after the ones that fit. */
  fits: boolean
}

/** Rooms by readable name and capacity («Nuevo / Piso 4 / Aula 29 · 45 personas»); the ones that fit `expectedSize` first. */
export function classroomChoices(
  classrooms: { id: number; code: string; name: string; capacity: number | null }[],
  expectedSize: number | null,
): ClassroomChoice[] {
  const choices = classrooms.map((room) => {
    const name = room.name.trim() || room.code
    const fits = expectedSize === null || room.capacity === null || room.capacity >= expectedSize
    const capacity = room.capacity === null ? 'sin capacidad registrada' : `${room.capacity} personas`
    return { value: String(room.id), label: `${name} · ${capacity}${fits ? '' : ` · no alcanza para ${expectedSize}`}`, fits }
  })
  return [...choices.filter((choice) => choice.fits), ...choices.filter((choice) => !choice.fits)]
}

const DRAFT_STATUS_LABELS = { draft: 'Borrador', published: 'Publicado e inmutable', archived: 'Archivado' } as const
const DRAFT_STATUS_ORDER = { draft: 0, published: 1, archived: 2 } as const
type DraftLike = { id: number; status: keyof typeof DRAFT_STATUS_LABELS; name: string; academic_period: string; program: { code: string } }

export interface DraftChoice {
  value: string
  label: string
  status: DraftLike['status']
  statusLabel: string
}

/** Editable drafts first, then published, then archived; newest first inside each. */
export function draftChoices(drafts: DraftLike[]): DraftChoice[] {
  return [...drafts]
    .sort((a, b) => DRAFT_STATUS_ORDER[a.status] - DRAFT_STATUS_ORDER[b.status] || b.id - a.id)
    .map((draft) => ({
      value: String(draft.id),
      label: `${draft.name} · ${draft.academic_period} · ${draft.program.code}`,
      status: draft.status,
      statusLabel: DRAFT_STATUS_LABELS[draft.status],
    }))
}

/** What the planner opens on: the newest editable draft, so the first screen is not a read-only one. */
export function defaultDraftId(drafts: DraftLike[]): number | null {
  const first = draftChoices(drafts)[0]
  return first ? Number(first.value) : null
}

type OfferingLike = { id: number; semester: number; subject: { code: string; name: string } }

/** Activities of one semester (`'all'` keeps every semester) whose subject code or name contains the search. */
export function filterOfferings<T extends OfferingLike>(offerings: T[], filter: { search: string; semester: string }): T[] {
  const wanted = fold(filter.search)
  return offerings.filter((item) => (filter.semester === 'all' || String(item.semester) === filter.semester)
    && (!wanted || fold(`${item.subject.code} ${item.subject.name}`).includes(wanted)))
}

export interface OfferingSection<T> {
  semester: number
  offerings: T[]
  /** Only the first semester starts open: 124 cards in one column are a page nobody can scroll. */
  defaultOpen: boolean
}

export function offeringSections<T extends OfferingLike>(offerings: T[]): OfferingSection<T>[] {
  const semesters = [...new Set(offerings.map((item) => item.semester))].sort((a, b) => a - b)
  return semesters.map((semester, index) => ({
    semester, offerings: offerings.filter((item) => item.semester === semester), defaultOpen: index === 0,
  }))
}
