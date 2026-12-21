import type {
  AcademicScheduleAssignment,
  ClashKind,
  ScheduleActivityType,
  ScheduleClash,
  SchedulePublicationDiff,
  ScheduleWeekday,
} from '@/api/types'

export const SCHEDULE_WEEKDAYS: Array<{ value: ScheduleWeekday; label: string }> = [
  { value: 'monday', label: 'Lunes' },
  { value: 'tuesday', label: 'Martes' },
  { value: 'wednesday', label: 'Miércoles' },
  { value: 'thursday', label: 'Jueves' },
  { value: 'friday', label: 'Viernes' },
  { value: 'saturday', label: 'Sábado' },
]

const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
const minutesOf = (value: string) => {
  const [hours, minutes] = value.split(':').map(Number)
  return hours * 60 + minutes
}

/** 'HH:MM' (or 'HH:MM:SS') to minutes since midnight. */
export const timeToMinutes = minutesOf
/** Minutes since midnight to 'HH:MM'. */
export const minutesToTime = clock

export const BLOCK_DAY_START = 6 * 60
export const BLOCK_DAY_END = 23 * 60 + 30
export const BLOCK_STEP_MINUTES = 5
export const BLOCK_DURATION_PRESETS = [45, 90, 135]

/** The quick duration buttons: one, two and three academic hours. */
export function blockDurationPresets(academicHourMinutes: number): number[] {
  return [1, 2, 3].map((hours) => hours * academicHourMinutes)
}

/** A new block starts two academic hours long, which is always one of the buttons. */
export function defaultBlockMinutes(academicHourMinutes: number): number {
  return 2 * academicHourMinutes
}

/** The room of the latest block of the group (as a form value), so a group keeps its room; '' when it has none yet. */
export function lastClassroomForGroup(blocks: { id: number; group_id: number; classroom_id: number }[], groupId: number | null): string {
  if (groupId === null) return ''
  const own = blocks.filter((block) => block.group_id === groupId)
  const last = own.reduce<(typeof own)[number] | null>((latest, block) => (latest === null || block.id > latest.id ? block : latest), null)
  return last ? String(last.classroom_id) : ''
}

/** 30-minute drop cells; blocks can start and end at any 5-minute time inside the day. */
export const SCHEDULE_TIMES = Array.from({ length: 35 }, (_, index) => clock(BLOCK_DAY_START + index * 30))

/** The drop cell that shows a block, i.e. its start rounded down to the half hour. */
export function cellForStart(start: string) {
  return clock(Math.floor(minutesOf(start) / 30) * 30)
}

export interface BlockLayout {
  /** Minutes between the start of the 30-minute cell and the start of the block. */
  offsetMinutes: number
  durationMinutes: number
  /** Side-by-side column inside the cluster of overlapping blocks. */
  lane: number
  lanes: number
}

/**
 * Where each block is drawn: offset inside its cell, exact duration, and a lane when it overlaps others
 * of the same weekday. Blocks that merely touch (end == start) do not overlap.
 */
export function blockLayout(
  blocks: Array<{ id: number; weekday: ScheduleWeekday; start_time: string; end_time: string }>,
): Record<number, BlockLayout> {
  const layout: Record<number, BlockLayout> = {}
  const byDay = new Map<ScheduleWeekday, Array<{ id: number; start: number; end: number }>>()
  for (const block of blocks) {
    const list = byDay.get(block.weekday) ?? []
    list.push({ id: block.id, start: minutesOf(block.start_time), end: minutesOf(block.end_time) })
    byDay.set(block.weekday, list)
  }
  for (const items of byDay.values()) {
    items.sort((a, b) => a.start - b.start || a.id - b.id)
    let cluster: typeof items = []
    let laneEnds: number[] = []
    let clusterEnd = -1
    const flush = () => {
      for (const item of cluster) layout[item.id].lanes = laneEnds.length
      cluster = []
      laneEnds = []
    }
    for (const item of items) {
      if (cluster.length && item.start >= clusterEnd) flush()
      let lane = laneEnds.findIndex((end) => end <= item.start)
      if (lane === -1) lane = laneEnds.length
      laneEnds[lane] = item.end
      clusterEnd = cluster.length ? Math.max(clusterEnd, item.end) : item.end
      cluster.push(item)
      layout[item.id] = {
        offsetMinutes: item.start - minutesOf(cellForStart(clock(item.start))),
        durationMinutes: item.end - item.start,
        lane,
        lanes: 1,
      }
    }
    flush()
  }
  return layout
}

/** The draft blocks involved in each clash, with the unique clash kinds per block id. */
export function clashesByBlock(clashes: ScheduleClash[]): Record<number, ClashKind[]> {
  const result: Record<number, ClashKind[]> = {}
  for (const clash of clashes) {
    const keys = new Set([...clash.keys, ...clash.blocks.map((block) => block.key)])
    for (const key of keys) {
      const match = /^draft:(\d+)$/.exec(key)
      if (!match) continue
      const id = Number(match[1])
      const kinds = result[id] ?? (result[id] = [])
      if (!kinds.includes(clash.kind)) kinds.push(clash.kind)
    }
  }
  return result
}

/** Opens the conflicts tab of Gestión académica on one draft. */
export function conflictsLink(draftId: number, period: string) {
  return `/academic-management?tab=conflicts&source=draft&draft=${draftId}&period=${encodeURIComponent(period)}`
}

/** Client-side mirror of the backend block time rules; '' means valid. */
export function blockTimeError(start: string, end: string) {
  if (!/^\d{2}:\d{2}$/.test(start) || !/^\d{2}:\d{2}$/.test(end)) return 'Indicá la hora de inicio y de fin.'
  const startMinutes = minutesOf(start)
  const endMinutes = minutesOf(end)
  if (startMinutes >= endMinutes) return 'La hora de inicio debe ser anterior a la hora de fin.'
  if (startMinutes < BLOCK_DAY_START || endMinutes > BLOCK_DAY_END) return 'El bloque debe estar entre las 06:00 y las 23:30.'
  if (startMinutes % BLOCK_STEP_MINUTES || endMinutes % BLOCK_STEP_MINUTES) return 'Las horas deben usar intervalos de 5 minutos.'
  if (endMinutes - startMinutes < 15 || endMinutes - startMinutes > 360) return 'El bloque debe durar entre 15 minutos y 6 horas.'
  return ''
}

export function blockDurationMinutes(start: string, end: string) {
  return minutesOf(end) - minutesOf(start)
}

/** What a block without stored hours pays: max(1, minutes ÷ 45 rounded down). */
export function legacyPaidHours(start: string, end: string) {
  return Math.max(1, Math.floor(blockDurationMinutes(start, end) / 45))
}

/** Duration ÷ academic-hour length, rounded half up, at least 1 (same rule as the backend). */
export function defaultAcademicHours(start: string, end: string, hourLength: number) {
  const minutes = minutesOf(end) - minutesOf(start)
  return Math.max(1, Math.floor((2 * minutes + hourLength) / (2 * hourLength)))
}

export interface ScheduleBlockForm {
  offering_id: string
  group_id: string
  classroom_id: string
  activity_type: ScheduleActivityType
  weekday: ScheduleWeekday
  start_time: string
  end_time: string
  /** Empty = let the server prefill it from the duration. */
  academic_hours: string
}

export const EMPTY_SCHEDULE_BLOCK: ScheduleBlockForm = {
  offering_id: '', group_id: '', classroom_id: '', activity_type: 'theory',
  weekday: 'monday', start_time: '07:00', end_time: '08:00', academic_hours: '',
}

export function scheduleCellId(weekday: ScheduleWeekday, startTime: string) {
  return `schedule-cell|${weekday}|${startTime}`
}

export function parseScheduleCellId(value: string): { weekday: ScheduleWeekday; start_time: string } | null {
  const [prefix, weekday, start_time] = value.split('|')
  if (prefix !== 'schedule-cell' || !SCHEDULE_WEEKDAYS.some((day) => day.value === weekday) || !SCHEDULE_TIMES.includes(start_time)) {
    return null
  }
  return { weekday: weekday as ScheduleWeekday, start_time }
}

export function addMinutes(value: string, minutes: number) {
  return clock(Math.min(minutesOf(value) + minutes, BLOCK_DAY_END))
}

export function scheduleBlockPayload(form: ScheduleBlockForm) {
  return {
    offering_id: Number(form.offering_id),
    group_id: Number(form.group_id),
    classroom_id: Number(form.classroom_id),
    activity_type: form.activity_type,
    weekday: form.weekday,
    start_time: form.start_time,
    end_time: form.end_time,
    ...(form.academic_hours.trim() ? { academic_hours: Number(form.academic_hours) } : {}),
  }
}

export function assignmentForReferenceDate(
  assignments: AcademicScheduleAssignment[], referenceDate: string,
) {
  return assignments.find((assignment) =>
    assignment.effective_from <= referenceDate
    && (assignment.effective_to === null || assignment.effective_to >= referenceDate)
  ) ?? null
}

/** The one GET /assignments list of the draft, grouped by block in the order the server sent it. */
export function groupAssignmentsByBlock(
  assignments: AcademicScheduleAssignment[],
): Record<number, AcademicScheduleAssignment[]> {
  const grouped: Record<number, AcademicScheduleAssignment[]> = {}
  for (const assignment of assignments) (grouped[assignment.block_id] ??= []).push(assignment)
  return grouped
}

export function assignmentPayload(
  teacherCi: string, effectiveFrom: string, effectiveTo: string,
) {
  return {
    teacher_ci: teacherCi,
    effective_from: effectiveFrom,
    effective_to: effectiveTo || null,
  }
}

export function replacementWarning(effectiveFrom: string) {
  if (!effectiveFrom) return ''
  const cutover = new Date(`${effectiveFrom}T12:00:00Z`)
  cutover.setUTCDate(cutover.getUTCDate() - 1)
  return `La asignación anterior finalizará el ${cutover.toISOString().slice(0, 10)}.`
}

export function publicationDiffItems(diff: SchedulePublicationDiff) {
  return [
    { key: 'added', label: 'Añadidos', value: diff.added_blocks, className: 'bg-emerald-50' },
    { key: 'removed', label: 'Retirados', value: diff.removed_blocks, className: 'bg-red-50' },
    { key: 'changed', label: 'Cambiados', value: diff.changed_blocks, className: 'bg-sky-50' },
    { key: 'teachers', label: 'Reemplazos', value: diff.teacher_replacements, className: 'bg-amber-50' },
  ] as const
}

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many)

/** «7 docentes no tienen disponibilidad cargada para este período; 3 no la tienen en este horario; 2 tienen cruces.» */
export function emptyListReason(
  diagnostics: { without_availability: number; outside_availability: number; with_conflicts: number } | undefined,
): string | null {
  if (!diagnostics) return null
  const { without_availability: none, outside_availability: outside, with_conflicts: crossings } = diagnostics
  const clauses: string[] = []
  if (none > 0) clauses.push(`${none} ${plural(none, 'docente no tiene', 'docentes no tienen')} disponibilidad cargada para este período`)
  if (outside > 0) {
    clauses.push(clauses.length
      ? `${outside} no ${plural(outside, 'la tiene', 'la tienen')} en este horario`
      : `${outside} ${plural(outside, 'docente no tiene', 'docentes no tienen')} disponibilidad que cubra este horario`)
  }
  if (crossings > 0) {
    clauses.push(clauses.length
      ? `${crossings} ${plural(crossings, 'tiene', 'tienen')} cruces`
      : `${crossings} ${plural(crossings, 'docente tiene', 'docentes tienen')} cruces con otros bloques`)
  }
  return clauses.length ? `${clauses.join('; ')}.` : null
}

/** The warning next to a teacher listed although their availability does not cover the block. */
export function availabilityLabel(availability: 'covers' | 'outside' | 'none' | undefined): string | null {
  if (availability === 'none') return 'Sin disponibilidad cargada'
  if (availability === 'outside') return 'Fuera de su disponibilidad'
  return null
}
