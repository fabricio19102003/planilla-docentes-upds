import type {
  AcademicGroup,
  AcademicScheduleAssignment,
  AcademicScheduleBlock,
  BatchBlockItem,
  BatchBlocksRequest,
  BatchBlocksResult,
  BulkReplaceLoad,
  BulkReplaceResult,
  BulkRevertRequest,
  ScheduleActivityType,
  ScheduleBlockPayload,
  ScheduleWeekday,
  SubjectOffering,
} from '../api/types'
import {
  assignmentForReferenceDate,
  BLOCK_DAY_END,
  BLOCK_DAY_START,
  BLOCK_STEP_MINUTES,
  blockTimeError,
  cellForStart,
  minutesToTime,
  SCHEDULE_WEEKDAYS,
  timeToMinutes,
} from './schedulePlannerState.ts'

/**
 * Pure logic of the planner's bulk edits: selection, the live preview of a move (a client-side
 * mirror of the backend block rules), hours left, copies, undo and the teacher-replace review.
 * Messages are plain Spanish and name the block, the room or the teacher involved.
 */

const MIN_DURATION = 15
const MAX_DURATION = 360
const OPEN_END = '9999-12-31'

export const WEEKDAY_NAMES: Record<ScheduleWeekday, string> = {
  monday: 'lunes',
  tuesday: 'martes',
  wednesday: 'miércoles',
  thursday: 'jueves',
  friday: 'viernes',
  saturday: 'sábado',
}

const ACTIVITY_NAMES: Record<ScheduleActivityType, string> = { theory: 'teoría', practice: 'práctica' }
const WEEKDAY_ORDER = SCHEDULE_WEEKDAYS.map((day) => day.value)

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)
const unique = <T>(items: T[]) => [...new Set(items)]

// --- Time and wording ---------------------------------------------------------------------

/** Rounds to the nearest 5-minute step (the backend only accepts those). */
export function snapMinutes(minutes: number) {
  return Math.round(minutes / BLOCK_STEP_MINUTES) * BLOCK_STEP_MINUTES || 0
}

/** 240 → "4 h", 90 → "1 h 30 min", 45 → "45 min". */
export function formatMinutes(minutes: number) {
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (!hours) return `${rest} min`
  return rest ? `${hours} h ${rest} min` : `${hours} h`
}

/** 2026-12-01 → 01/12/2026. */
export function formatDmy(isoDate: string) {
  const [year, month, day] = isoDate.split('-')
  return `${day}/${month}/${year}`
}

const formatLoadHours = (value: number) => `${value.toLocaleString('es-BO', { maximumFractionDigits: 2 })} h`

// --- Selection ----------------------------------------------------------------------------

export function toggleSelection(ids: number[], id: number) {
  return ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id]
}

/** Plain click selects one block (or clears it when it is the only one); Ctrl/Shift or the checkbox add and remove. */
export function clickSelection(ids: number[], id: number, additive: boolean) {
  if (additive) return toggleSelection(ids, id)
  return ids.length === 1 && ids[0] === id ? [] : [id]
}

export function pruneSelection(ids: number[], blocks: Array<{ id: number }>) {
  const existing = new Set(blocks.map((block) => block.id))
  return ids.filter((id) => existing.has(id))
}

type AssignmentsByBlock = Record<number, AcademicScheduleAssignment[]>

/** Teachers that have blocks on a date, with those blocks, by name. */
export function teachersWithBlocks(blocks: AcademicScheduleBlock[], assignmentsByBlock: AssignmentsByBlock, date: string) {
  const byTeacher = new Map<string, { teacher_ci: string; teacher_name: string; block_ids: number[] }>()
  for (const block of blocks) {
    const current = assignmentForReferenceDate(assignmentsByBlock[block.id] ?? [], date)
    if (!current) continue
    const entry = byTeacher.get(current.teacher_ci)
      ?? { teacher_ci: current.teacher_ci, teacher_name: current.teacher_name, block_ids: [] }
    entry.block_ids.push(block.id)
    byTeacher.set(current.teacher_ci, entry)
  }
  return [...byTeacher.values()].sort((a, b) => a.teacher_name.localeCompare(b.teacher_name, 'es'))
}

export function selectionSummary(
  blocks: AcademicScheduleBlock[], ids: number[], assignmentsByBlock: AssignmentsByBlock, date: string,
) {
  const selected = blocks.filter((block) => ids.includes(block.id))
  const names: string[] = []
  let withoutTeacher = 0
  for (const block of selected) {
    const current = assignmentForReferenceDate(assignmentsByBlock[block.id] ?? [], date)
    if (current) names.push(current.teacher_name)
    else withoutTeacher += 1
  }
  return {
    count: selected.length,
    teachers: unique(names).sort((a, b) => a.localeCompare(b, 'es')),
    classrooms: unique(selected.map((block) => block.classroom.code)).sort((a, b) => a.localeCompare(b, 'es')),
    paidHours: selected.reduce((total, block) => total + block.paid_hours, 0),
    withoutTeacher,
  }
}

// --- Geometry of a drag -------------------------------------------------------------------

export interface Slot {
  weekday: ScheduleWeekday
  start_time: string
  end_time: string
}

export interface Shift {
  dayDelta: number
  minuteDelta: number
}

/** A pointer movement in pixels to whole days and 5-minute steps (one 30-minute row is `rowHeight` px). */
export function dragShift(dx: number, dy: number, geometry: { columnWidth: number; rowHeight: number }): Shift {
  const dayDelta = geometry.columnWidth > 0 ? Math.round(dx / geometry.columnWidth) : 0
  const minuteDelta = geometry.rowHeight > 0 ? snapMinutes((dy / geometry.rowHeight) * 30) : 0
  return { dayDelta: dayDelta || 0, minuteDelta }
}

const slotOf = (block: Pick<AcademicScheduleBlock, 'weekday' | 'start_time' | 'end_time'>): Slot => ({
  weekday: block.weekday,
  start_time: block.start_time.slice(0, 5),
  end_time: block.end_time.slice(0, 5),
})

/** The slot a block would take when moved: same duration, inside Monday-Saturday and 06:00-23:30. */
export function shiftSlot(block: AcademicScheduleBlock, shift: Shift): Slot {
  const start = timeToMinutes(block.start_time)
  const duration = timeToMinutes(block.end_time) - start
  const dayIndex = clamp(WEEKDAY_ORDER.indexOf(block.weekday) + shift.dayDelta, 0, WEEKDAY_ORDER.length - 1)
  const moved = clamp(snapMinutes(start + shift.minuteDelta), BLOCK_DAY_START, BLOCK_DAY_END - duration)
  return { weekday: WEEKDAY_ORDER[dayIndex], start_time: minutesToTime(moved), end_time: minutesToTime(moved + duration) }
}

/** Dragging the bottom edge: only the end moves, 5-minute steps, 15 minutes to 6 hours, until 23:30. */
export function resizeSlot(block: AcademicScheduleBlock, dy: number, rowHeight: number): Slot {
  const start = timeToMinutes(block.start_time)
  const end = timeToMinutes(block.end_time)
  const wanted = snapMinutes(end + (rowHeight > 0 ? (dy / rowHeight) * 30 : 0))
  const resized = clamp(wanted, start + MIN_DURATION, Math.min(BLOCK_DAY_END, start + MAX_DURATION))
  return { weekday: block.weekday, start_time: minutesToTime(start), end_time: minutesToTime(resized) }
}

/** Where a slot is drawn: the 30-minute cell of its start, the offset inside it and its exact length. */
export function slotPlacement(slot: Slot) {
  const start = timeToMinutes(slot.start_time)
  return {
    cell: cellForStart(slot.start_time),
    offsetMinutes: start - timeToMinutes(cellForStart(slot.start_time)),
    durationMinutes: timeToMinutes(slot.end_time) - start,
  }
}

// --- Preview of a change (mirrors the backend block rules) --------------------------------

export type PreviewProblemKind = 'time' | 'group' | 'classroom' | 'teacher' | 'hours' | 'capacity'

export interface PreviewProblem {
  kind: PreviewProblemKind
  message: string
}

export interface PlannerContext {
  blocks: AcademicScheduleBlock[]
  assignmentsByBlock: AssignmentsByBlock
  referenceDate: string
  /** Needed to name the room and check its capacity when the classroom changes. */
  classrooms?: Array<{ id: number; code: string; capacity: number | null }>
}

export interface BlockChange {
  block: AcademicScheduleBlock
  target?: Slot
  classroom_id?: number
}

export interface BlockPreview {
  blockId: number
  target: Slot
  classroomId: number
  changed: boolean
  problems: PreviewProblem[]
  ok: boolean
}

interface Interval {
  teacher_ci: string
  teacher_name: string
  from: string
  to: string | null
}

interface Placed {
  id: number | string
  offering_id: number
  group_id: number
  classroom_id: number
  activity_type: ScheduleActivityType
  weekday: ScheduleWeekday
  start: number
  end: number
  subject: string
  groupCode: string
  roomCode: string
  configuredMinutes: number
  intervals: Interval[]
}

const configuredMinutesOf = (offering: Pick<SubjectOffering, 'theory_hours' | 'practice_hours'>, activity: ScheduleActivityType) => (
  (activity === 'theory' ? offering.theory_hours : offering.practice_hours) * 60
)

const intervalsOf = (assignments: AcademicScheduleAssignment[] | undefined): Interval[] => (assignments ?? []).map((item) => ({
  teacher_ci: item.teacher_ci, teacher_name: item.teacher_name, from: item.effective_from, to: item.effective_to,
}))

function placedFromBlock(block: AcademicScheduleBlock, assignmentsByBlock: AssignmentsByBlock): Placed {
  return {
    id: block.id,
    offering_id: block.offering_id,
    group_id: block.group_id,
    classroom_id: block.classroom_id,
    activity_type: block.activity_type,
    weekday: block.weekday,
    start: timeToMinutes(block.start_time),
    end: timeToMinutes(block.end_time),
    subject: block.offering.subject.name,
    groupCode: block.group.code,
    roomCode: block.classroom.code,
    configuredMinutes: configuredMinutesOf(block.offering, block.activity_type),
    intervals: intervalsOf(assignmentsByBlock[block.id]),
  }
}

// Rooms are named "A-101" or "Aula 20": say "el aula A-101" but not "el aula Aula 20".
const roomPhrase = (code: string) => (/^aula\b/i.test(code) ? `El ${code}` : `El aula ${code}`)
const overlaps = (a: Placed, b: Placed) => a.weekday === b.weekday && a.start < b.end && b.start < a.end
const whenText = (item: Placed) => `el ${WEEKDAY_NAMES[item.weekday]} de ${minutesToTime(item.start)} a ${minutesToTime(item.end)}`
const maxDate = (a: string, b: string) => (a > b ? a : b)

/** Do two assignment intervals share a day on or after the reference date? (Past intervals are not re-validated.) */
function sharesFutureDays(a: Interval, b: Interval, referenceDate: string) {
  return maxDate(a.from, referenceDate) <= (b.to ?? OPEN_END) && maxDate(b.from, referenceDate) <= (a.to ?? OPEN_END)
}

function problemsOf(
  candidate: Placed,
  others: Placed[],
  referenceDate: string,
  extra: { capacity?: number | null; groupSize?: number | null } = {},
): PreviewProblem[] {
  const problems: PreviewProblem[] = []
  const near = others.filter((other) => overlaps(candidate, other))
  for (const other of near.filter((item) => item.group_id === candidate.group_id)) {
    problems.push({
      kind: 'group',
      message: `El grupo ${candidate.groupCode} ya tiene ${other.subject} (${ACTIVITY_NAMES[other.activity_type]}) ${whenText(other)}.`,
    })
  }
  for (const other of near.filter((item) => item.classroom_id === candidate.classroom_id)) {
    problems.push({
      kind: 'classroom',
      message: `${roomPhrase(candidate.roomCode)} ya está ocupada por ${other.subject} · ${other.groupCode} ${whenText(other)}.`,
    })
  }
  const relevant = candidate.intervals.filter((item) => item.to === null || item.to >= referenceDate)
  for (const other of near) {
    for (const mine of relevant) {
      for (const theirs of other.intervals) {
        if (mine.teacher_ci === theirs.teacher_ci && sharesFutureDays(mine, theirs, referenceDate)) {
          problems.push({ kind: 'teacher', message: `${theirs.teacher_name} ya da ${other.subject} · ${other.groupCode} ${whenText(other)}.` })
        }
      }
    }
  }
  const total = others
    .filter((item) => item.offering_id === candidate.offering_id && item.group_id === candidate.group_id && item.activity_type === candidate.activity_type)
    .reduce((sum, item) => sum + item.end - item.start, candidate.end - candidate.start)
  if (total > candidate.configuredMinutes) {
    problems.push({
      kind: 'hours',
      message: `${candidate.subject} · ${candidate.groupCode} sumaría ${formatMinutes(total)} de ${ACTIVITY_NAMES[candidate.activity_type]} y el plan es de ${formatMinutes(candidate.configuredMinutes)}.`,
    })
  }
  if (extra.capacity != null && extra.groupSize != null && extra.capacity < extra.groupSize) {
    problems.push({
      kind: 'capacity',
      message: `${roomPhrase(candidate.roomCode)} tiene lugar para ${extra.capacity} personas y el grupo ${candidate.groupCode} espera ${extra.groupSize}.`,
    })
  }
  const seen = new Set<string>()
  return problems.filter((problem) => (seen.has(problem.message) ? false : Boolean(seen.add(problem.message))))
}

/**
 * Judges several blocks that change together (a drag of the whole selection, a classroom change):
 * each is checked against the draft where the others already sit in their new place.
 */
export function previewMoves(changes: BlockChange[], context: PlannerContext): BlockPreview[] {
  const prepared = changes.map(({ block, target, classroom_id }) => {
    const wanted = target ?? slotOf(block)
    const start = snapMinutes(timeToMinutes(wanted.start_time))
    const end = snapMinutes(timeToMinutes(wanted.end_time))
    const snapped: Slot = { weekday: wanted.weekday, start_time: minutesToTime(start), end_time: minutesToTime(end) }
    const timeError = blockTimeError(snapped.start_time, snapped.end_time)
    return { block, snapped, start, end, timeError, classroomId: classroom_id ?? block.classroom_id }
  })
  const classroomCode = (id: number, fallback: string) => context.classrooms?.find((room) => room.id === id)?.code ?? (id ? fallback : '')
  const byId = new Map(prepared.map((item) => [item.block.id, item]))
  const world: Placed[] = context.blocks.map((block) => {
    const placed = placedFromBlock(block, context.assignmentsByBlock)
    const change = byId.get(block.id)
    if (!change || change.timeError) return placed
    return {
      ...placed,
      weekday: change.snapped.weekday,
      start: change.start,
      end: change.end,
      classroom_id: change.classroomId,
      roomCode: classroomCode(change.classroomId, placed.roomCode),
    }
  })
  for (const item of prepared) {
    if (!world.some((placed) => placed.id === item.block.id)) world.push(placedFromBlock(item.block, context.assignmentsByBlock))
  }
  return prepared.map((item) => {
    const original = slotOf(item.block)
    const changed = item.snapped.weekday !== original.weekday
      || item.snapped.start_time !== original.start_time
      || item.snapped.end_time !== original.end_time
      || item.classroomId !== item.block.classroom_id
    let problems: PreviewProblem[]
    if (item.timeError) {
      problems = [{ kind: 'time', message: item.timeError }]
    } else {
      const candidate = world.find((placed) => placed.id === item.block.id) as Placed
      const room = context.classrooms?.find((entry) => entry.id === item.classroomId)
      problems = problemsOf(
        candidate,
        world.filter((placed) => placed.id !== candidate.id),
        context.referenceDate,
        { capacity: room?.capacity, groupSize: item.block.group.expected_size },
      )
    }
    return { blockId: item.block.id, target: item.snapped, classroomId: item.classroomId, changed, problems, ok: problems.length === 0 }
  })
}

export function previewMove(block: AcademicScheduleBlock, target: Slot, context: PlannerContext): BlockPreview {
  return previewMoves([{ block, target }], context)[0]
}

export function previewClassroom(blocks: AcademicScheduleBlock[], classroomId: number, context: PlannerContext): BlockPreview[] {
  return previewMoves(blocks.map((block) => ({ block, classroom_id: classroomId })), context)
}

// --- Hours left ---------------------------------------------------------------------------

export function hoursLeft(
  offering: Pick<SubjectOffering, 'id' | 'theory_hours' | 'practice_hours'>,
  groupId: number,
  activity: ScheduleActivityType,
  blocks: AcademicScheduleBlock[],
) {
  const configuredMinutes = configuredMinutesOf(offering, activity)
  const scheduledMinutes = blocks
    .filter((block) => block.offering_id === offering.id && block.group_id === groupId && block.activity_type === activity)
    .reduce((total, block) => total + timeToMinutes(block.end_time) - timeToMinutes(block.start_time), 0)
  return { configuredMinutes, scheduledMinutes, leftMinutes: Math.max(0, configuredMinutes - scheduledMinutes) }
}

// --- Duplicate and copy -------------------------------------------------------------------

const durationOf = (block: Pick<AcademicScheduleBlock, 'start_time' | 'end_time'>) => timeToMinutes(block.end_time) - timeToMinutes(block.start_time)

/** Copies are offered only while the activity has hours left; otherwise each refusal says why. */
export function copyAvailability(sources: AcademicScheduleBlock[], blocks: AcademicScheduleBlock[]) {
  const blocked: Array<{ blockId: number; message: string }> = []
  for (const source of sources) {
    const mates = sources.filter((item) => item.offering_id === source.offering_id && item.group_id === source.group_id && item.activity_type === source.activity_type)
    const needed = mates.reduce((total, item) => total + durationOf(item), 0)
    const { configuredMinutes, leftMinutes } = hoursLeft(source.offering, source.group_id, source.activity_type, blocks)
    const name = `${source.offering.subject.name} · ${source.group.code}`
    const activity = ACTIVITY_NAMES[source.activity_type]
    if (leftMinutes <= 0) {
      blocked.push({ blockId: source.id, message: `${name} ya tiene sus ${formatMinutes(configuredMinutes)} semanales de ${activity} en el horario.` })
    } else if (leftMinutes < needed) {
      const lasts = mates.length === 1 ? `este bloque dura ${formatMinutes(needed)}` : `estos ${mates.length} bloques duran ${formatMinutes(needed)}`
      blocked.push({
        blockId: source.id,
        message: `${name} solo tiene ${formatMinutes(leftMinutes)} libre de ${activity} (${formatMinutes(configuredMinutes)} semanales) y ${lasts}.`,
      })
    }
  }
  return { canCopy: blocked.length === 0, blocked }
}

/** The other active groups of the block's semester. */
export function copyTargetGroups<T extends Pick<AcademicGroup, 'id' | 'semester' | 'active'>>(block: AcademicScheduleBlock, groups: T[]) {
  return groups.filter((group) => group.active && group.semester === block.group.semester && group.id !== block.group_id)
}

export interface CopyTeacher {
  teacher_ci: string
  teacher_name: string
  effective_from: string
}

export interface CopyEntry {
  key: string
  sourceId: number
  source: AcademicScheduleBlock
  weekday: ScheduleWeekday
  start_time: string
  end_time: string
  group_id: number
  group: { id: number; code: string }
  classroom_id: number
  classroom: { id: number; code: string }
  teacher: CopyTeacher | null
  /** Set when the copy cannot even be placed (for example right after a block that ends at 23:30). */
  problem?: string
}

export type CopyMode =
  | { kind: 'after' }
  | { kind: 'days'; weekdays: ScheduleWeekday[]; groupId?: number; classroomId?: number }

export function buildCopyEntries(options: {
  sources: AcademicScheduleBlock[]
  mode: CopyMode
  keepTeacher: boolean
  assignmentsByBlock: AssignmentsByBlock
  referenceDate: string
  groups: Array<{ id: number; code: string }>
  classrooms: Array<{ id: number; code: string }>
}): CopyEntry[] {
  const { sources, mode, keepTeacher, assignmentsByBlock, referenceDate, groups, classrooms } = options
  const entries: CopyEntry[] = []
  for (const source of sources) {
    const current = keepTeacher ? assignmentForReferenceDate(assignmentsByBlock[source.id] ?? [], referenceDate) : null
    const teacher = current ? { teacher_ci: current.teacher_ci, teacher_name: current.teacher_name, effective_from: referenceDate } : null
    const groupId = mode.kind === 'days' ? mode.groupId ?? source.group_id : source.group_id
    const classroomId = mode.kind === 'days' ? mode.classroomId ?? source.classroom_id : source.classroom_id
    const group = groups.find((item) => item.id === groupId) ?? { id: groupId, code: source.group.code }
    const classroom = classrooms.find((item) => item.id === classroomId) ?? { id: classroomId, code: source.classroom.code }
    const base = { sourceId: source.id, source, group_id: groupId, group, classroom_id: classroomId, classroom, teacher }
    if (mode.kind === 'after') {
      const start = timeToMinutes(source.end_time)
      const end = start + durationOf(source)
      entries.push({
        ...base,
        key: `${source.id}-after`,
        weekday: source.weekday,
        start_time: minutesToTime(start),
        end_time: minutesToTime(end),
        ...(end > BLOCK_DAY_END ? { problem: 'No hay lugar después de este bloque: terminaría pasadas las 23:30.' } : {}),
      })
      continue
    }
    for (const weekday of WEEKDAY_ORDER.filter((day) => mode.weekdays.includes(day))) {
      if (weekday === source.weekday && groupId === source.group_id) continue
      entries.push({
        ...base,
        key: `${source.id}-${weekday}-${groupId}`,
        weekday,
        start_time: source.start_time.slice(0, 5),
        end_time: source.end_time.slice(0, 5),
      })
    }
  }
  return entries
}

/** The full-replace payload the API takes for a block, stored hours kept as they are. */
export function blockPayload(block: AcademicScheduleBlock, changes: { slot?: Slot; classroom_id?: number } = {}): ScheduleBlockPayload {
  const slot = changes.slot ?? slotOf(block)
  return {
    offering_id: block.offering_id,
    group_id: block.group_id,
    classroom_id: changes.classroom_id ?? block.classroom_id,
    activity_type: block.activity_type,
    weekday: slot.weekday,
    start_time: slot.start_time,
    end_time: slot.end_time,
    ...(block.academic_hours !== null ? { academic_hours: block.academic_hours } : {}),
  }
}

export function copyCreates(entries: CopyEntry[]): BatchBlocksRequest['creates'] {
  return entries.map((entry) => ({
    payload: {
      ...blockPayload(entry.source, { slot: { weekday: entry.weekday, start_time: entry.start_time, end_time: entry.end_time }, classroom_id: entry.classroom_id }),
      group_id: entry.group_id,
    },
    ...(entry.teacher ? { teacher_ci: entry.teacher.teacher_ci, effective_from: entry.teacher.effective_from } : {}),
  }))
}

export interface CopyPreview {
  key: string
  problems: PreviewProblem[]
  ok: boolean
}

/** Instant client-side check of every planned copy, counting the copies planned before it. */
export function previewCopies(entries: CopyEntry[], context: PlannerContext): CopyPreview[] {
  const world = context.blocks.map((block) => placedFromBlock(block, context.assignmentsByBlock))
  return entries.map((entry) => {
    if (entry.problem) return { key: entry.key, problems: [{ kind: 'time' as const, message: entry.problem }], ok: false }
    const placed: Placed = {
      id: entry.key,
      offering_id: entry.source.offering_id,
      group_id: entry.group_id,
      classroom_id: entry.classroom_id,
      activity_type: entry.source.activity_type,
      weekday: entry.weekday,
      start: timeToMinutes(entry.start_time),
      end: timeToMinutes(entry.end_time),
      subject: entry.source.offering.subject.name,
      groupCode: entry.group.code,
      roomCode: entry.classroom.code,
      configuredMinutes: configuredMinutesOf(entry.source.offering, entry.source.activity_type),
      intervals: entry.teacher
        ? [{ teacher_ci: entry.teacher.teacher_ci, teacher_name: entry.teacher.teacher_name, from: entry.teacher.effective_from, to: null }]
        : [],
    }
    const problems = problemsOf(placed, world, context.referenceDate)
    world.push(placed)
    return { key: entry.key, problems, ok: problems.length === 0 }
  })
}

/** The first classroom where copies on those days would not collide with another block, or null when every room is busy. */
export function firstFreeClassroom(options: {
  source: AcademicScheduleBlock
  weekdays: ScheduleWeekday[]
  groupId: number
  classrooms: Array<{ id: number; code: string }>
  groups: Array<{ id: number; code: string }>
  context: PlannerContext
}) {
  const { source, weekdays, groupId, classrooms, groups, context } = options
  const free = classrooms.find((room) => {
    const entries = buildCopyEntries({
      sources: [source], mode: { kind: 'days', weekdays, groupId, classroomId: room.id }, keepTeacher: false,
      assignmentsByBlock: context.assignmentsByBlock, referenceDate: context.referenceDate, groups, classrooms,
    })
    return previewCopies(entries, context).every((check) => check.problems.every((problem) => problem.kind !== 'classroom'))
  })
  return free?.id ?? null
}

const itemFor = (items: BatchBlockItem[], position: number) => items.find((item) => item.index === position) ?? items[position]

/** Copies that failed with a teacher are tried again without: the teacher may be the only problem. */
export function retryEntries(entries: CopyEntry[], first: BatchBlocksResult) {
  const indexes = entries.flatMap((entry, index) => (entry.teacher && itemFor(first.items, index)?.ok === false ? [index] : []))
  return { indexes, entries: indexes.map((index) => ({ ...entries[index], teacher: null })) }
}

export type CopyStatus = 'ok' | 'ok_without_teacher' | 'checking' | 'failed'

export interface CopyResolution {
  key: string
  entry: CopyEntry
  status: CopyStatus
  /** For `failed` the reason; for `ok_without_teacher` why the teacher could not be kept. */
  message: string | null
}

const WITHOUT_TEACHER_LEAD = 'pero sin docente: '

/** "Se creó X, pero sin docente: <motivo>" → "<motivo>"; any other message is already the reason. */
export function withoutTeacherReason(message: string) {
  const at = message.indexOf(WITHOUT_TEACHER_LEAD)
  return at === -1 ? message : message.slice(at + WITHOUT_TEACHER_LEAD.length)
}

/** The server created the block but not the assignment: it says so in the message of an "ok" create. */
const madeWithoutTeacher = (entry: CopyEntry, item: BatchBlockItem) => (
  Boolean(entry.teacher) && item.ok && Boolean(item.message)
)

export function resolveCopyChecks(
  entries: CopyEntry[],
  first: BatchBlocksResult,
  retry?: { indexes: number[]; result: BatchBlocksResult },
  /** The instant client-side check of the same entries: a teacher clash found there is never erased by a server "ok". */
  clientChecks?: CopyPreview[],
): CopyResolution[] {
  return entries.map((entry, index) => {
    const item = itemFor(first.items, index)
    const resolution = (status: CopyStatus, message: string | null): CopyResolution => ({ key: entry.key, entry, status, message })
    if (!item) return resolution('ok', null)
    if (item.ok) {
      if (madeWithoutTeacher(entry, item)) return resolution('ok_without_teacher', item.message)
      const clash = entry.teacher ? clientChecks?.[index]?.problems.filter((problem) => problem.kind === 'teacher') : undefined
      return clash?.length ? resolution('ok_without_teacher', clash.map((problem) => problem.message).join(' ')) : resolution('ok', null)
    }
    if (!entry.teacher) return resolution('failed', item.message)
    if (!retry) return resolution('checking', null)
    const again = itemFor(retry.result.items, retry.indexes.indexOf(index))
    return again?.ok ? resolution('ok_without_teacher', item.message) : resolution('failed', again?.message ?? item.message)
  })
}

/** After creating: the copies that asked for a teacher and were made without one (assignment missing), with the reason. */
export function copiesWithoutTeacher(entries: CopyEntry[], result: BatchBlocksResult) {
  return entries.flatMap((entry, index) => {
    const item = itemFor(result.items, index)
    return item && item.kind === 'create' && entry.teacher && item.ok && item.assignment_id == null
      ? [{ entry, reason: withoutTeacherReason(item.message ?? `${entry.teacher.teacher_name} no puede dar esta copia.`) }]
      : []
  })
}

/** "day hour" of a copy, as the result lists them. */
export const copyDayLabel = (entry: Pick<CopyEntry, 'weekday' | 'start_time'>) => `${WEEKDAY_NAMES[entry.weekday]} ${entry.start_time}`

/** The toast title after copying; a copy made without its teacher says why right there. */
export function copyToastTitle(count: number, withoutTeacherReasons: string[]) {
  const made = count === 1 ? 'Se creó 1 copia' : `Se crearon ${count} copias`
  if (!withoutTeacherReasons.length) return `${made}.`
  if (count === 1) return `${made} sin docente: ${withoutTeacherReasons[0]}`
  return `${made}, ${withoutTeacherReasons.length} sin docente.`
}

/** What will really be created: the copies that passed, without the teacher where it could not be kept. */
export function entriesToCreate(resolutions: CopyResolution[]) {
  return resolutions.flatMap(({ entry, status }) => {
    if (status === 'ok') return [entry]
    return status === 'ok_without_teacher' ? [{ ...entry, teacher: null }] : []
  })
}

// --- Batch of block edits and its inverse (undo) ------------------------------------------

export function buildBatchFromPreviews(
  previews: BlockPreview[], blocks: AcademicScheduleBlock[], referenceDate?: string,
): BatchBlocksRequest {
  const updates = previews.flatMap((preview) => {
    const block = blocks.find((item) => item.id === preview.blockId)
    if (!block || !preview.changed) return []
    return [{ id: block.id, payload: blockPayload(block, { slot: preview.target, classroom_id: preview.classroomId }) }]
  })
  return { creates: [], updates, deletes: [], ...(referenceDate ? { reference_date: referenceDate } : {}), dry_run: false }
}

/** The batch that creates the copies; `dryRun` asks the server what would happen without writing anything. */
export function copyBatch(entries: CopyEntry[], referenceDate: string, dryRun: boolean): BatchBlocksRequest {
  return { creates: copyCreates(entries), updates: [], deletes: [], reference_date: referenceDate, dry_run: dryRun }
}

/**
 * The request that undoes an applied batch: updates go back to the original block, created blocks are
 * deleted. Returns null when something cannot be reverted (deleted blocks lose their history).
 */
export function inverseBatch(
  request: BatchBlocksRequest, result: BatchBlocksResult, blocks: AcademicScheduleBlock[],
): BatchBlocksRequest | null {
  if (request.deletes.length) return null
  const updates: BatchBlocksRequest['updates'] = []
  for (const update of request.updates) {
    const original = blocks.find((block) => block.id === update.id)
    if (!original) return null
    updates.push({ id: original.id, payload: blockPayload(original) })
  }
  const createdItems = result.items.filter((item) => item.kind === 'create' && item.ok && item.block_id !== null)
  if (createdItems.length !== request.creates.length) return null
  const createdAssignments = createdItems.flatMap((item) => (item.assignment_id != null ? [item.assignment_id] : []))
  return {
    creates: [],
    updates,
    deletes: createdItems.map((item) => item.block_id as number),
    ...(createdAssignments.length ? { delete_assignment_ids: createdAssignments } : {}),
    ...(request.reference_date ? { reference_date: request.reference_date } : {}),
    dry_run: false,
  }
}

export function inverseReplace(result: BulkReplaceResult): BulkRevertRequest | null {
  const ids = result.items.flatMap((item) => (item.ok && item.created_assignment_id !== null ? [item.created_assignment_id] : []))
  return ids.length ? { created_assignment_ids: ids } : null
}

/** Resizing moves only the end: the same day and start with another end. */
const isResize = (preview: BlockPreview, block: AcademicScheduleBlock | undefined) => (
  Boolean(block) && preview.target.weekday === block?.weekday && preview.target.start_time === block?.start_time.slice(0, 5)
  && preview.target.end_time !== block?.end_time.slice(0, 5)
)

/** What did not happen when a change is refused: a resized block keeps its duration, a dropped one stays where it was. */
export function refusalLead(previews: BlockPreview[], blocks: AcademicScheduleBlock[] = []) {
  const resizing = previews.length === 1 && isResize(previews[0], blocks.find((item) => item.id === previews[0].blockId))
  return resizing ? 'No se cambió la duración' : 'No se movió'
}

/** Why a drop was refused (nothing was sent) and what to do next. */
export function moveRefusal(previews: BlockPreview[], blocks: AcademicScheduleBlock[] = []) {
  const reasons = unique(previews.flatMap((preview) => preview.problems.map((problem) => problem.message)))
  return `${refusalLead(previews, blocks)}. ${reasons.join(' ')} Prueba con otro horario o usa “Mover o cambiar horario” del menú del bloque.`
}

/** A resized block keeps the hours it pays; say so, so nobody wonders. */
export function moveNote(previews: BlockPreview[], blocks: AcademicScheduleBlock[]) {
  if (previews.length !== 1) return undefined
  const block = blocks.find((item) => item.id === previews[0].blockId)
  if (!block || block.academic_hours === null) return undefined
  const resized = timeToMinutes(previews[0].target.end_time) - timeToMinutes(previews[0].target.start_time) !== durationOf(block)
  return resized ? `Las horas que se pagan siguen en ${block.academic_hours}.` : undefined
}

export function describeMove(previews: BlockPreview[], blocks: AcademicScheduleBlock[]) {
  if (previews.length !== 1) return `Moviste ${previews.length} bloques.`
  const [preview] = previews
  const block = blocks.find((item) => item.id === preview.blockId)
  if (!block) return 'Moviste 1 bloque.'
  const name = `${block.offering.subject.name} · ${block.group.code}`
  const original = slotOf(block)
  if (preview.target.weekday === original.weekday && preview.target.start_time === original.start_time) {
    return `Cambiaste la duración de ${name} a ${formatMinutes(timeToMinutes(preview.target.end_time) - timeToMinutes(preview.target.start_time))}.`
  }
  return `Moviste ${name} al ${WEEKDAY_NAMES[preview.target.weekday]} de ${preview.target.start_time} a ${preview.target.end_time}.`
}

// --- What an undo says (its own words, never the original sentence) ----------------------

const countBlocks = (count: number) => (count === 1 ? 'el bloque' : `los ${count} bloques`)

export const undoCopySentence = (count: number) => (
  count === 1 ? 'Listo: se deshizo la copia.' : `Listo: se deshicieron las ${count} copias.`
)

export function undoReplaceSentence(count: number, previousTeachers: string[]) {
  const names = unique(previousTeachers)
  const back = count === 1 ? 'vuelve' : 'vuelven'
  return names.length === 1
    ? `Listo: ${countBlocks(count)} ${back} a ${names[0]}.`
    : `Listo: ${countBlocks(count)} ${back} a ${count === 1 ? 'su docente anterior' : 'sus docentes anteriores'}.`
}

/** `blocks` are the blocks as they were before the change. */
export function undoMoveSentence(previews: BlockPreview[], blocks: AcademicScheduleBlock[]) {
  const block = previews.length === 1 ? blocks.find((item) => item.id === previews[0].blockId) : undefined
  if (!block) return `Listo: ${countBlocks(previews.length)} volvieron a su lugar.`
  return `Listo: el bloque volvió al ${WEEKDAY_NAMES[block.weekday]} ${block.start_time.slice(0, 5)}–${block.end_time.slice(0, 5)}.`
}

export function undoClassroomSentence(blocks: AcademicScheduleBlock[]) {
  if (blocks.length !== 1) return `Listo: el aula de ${countBlocks(blocks.length)} volvió a la de antes.`
  const code = blocks[0].classroom.code
  return `Listo: el bloque volvió al ${/^aula\b/i.test(code) ? code : `aula ${code}`}.`
}

/** Why an undo failed: the server's reason, and that the change is still there, asking to fix it by hand only once. */
export function undoFailureMessage(error: unknown) {
  const reason = plannerErrorMessage(error)
  return /a mano/i.test(reason) ? `${reason} El cambio sigue aplicado.` : `${reason} El cambio sigue aplicado: revisa el horario y corrígelo a mano.`
}

// --- Teacher replace review ---------------------------------------------------------------

export type ReviewStatus = 'ok' | 'clash' | 'availability' | 'blocked' | 'same' | 'missing'

export interface ReviewRow {
  blockId: number
  /** Null when the block no longer exists in the draft. */
  block: AcademicScheduleBlock | null
  status: ReviewStatus
  messages: string[]
  label: string
  when: string
}

const isAvailabilityProblem = (problem: { code: string; message: string }) => /avail|dispon/i.test(problem.code)
// Codes that mean the new teacher or the block is taken; anything else (no current teacher, same start date, …) is a plain refusal.
const CLASH_CODES = new Set(['teacher_clash', 'block_taken'])

/** One row per block of the dry run, in grid order, each with its result for the incoming teacher. */
export function buildReplaceReview(
  result: BulkReplaceResult,
  blocks: AcademicScheduleBlock[],
  options: { toTeacherCi: string; effectiveFrom: string; assignmentsByBlock: AssignmentsByBlock },
): ReviewRow[] {
  const rows: ReviewRow[] = []
  for (const item of result.items) {
    const block = blocks.find((candidate) => candidate.id === item.block_id) ?? null
    const current = block ? assignmentForReferenceDate(options.assignmentsByBlock[block.id] ?? [], options.effectiveFrom) : null
    let status: ReviewStatus = 'ok'
    let messages: string[] = []
    if (item.problems.some((problem) => problem.code === 'block_not_found')) {
      status = 'missing'
      messages = item.problems.map((problem) => problem.message)
    } else if (current?.teacher_ci === options.toTeacherCi) {
      status = 'same'
      messages = [`${current.teacher_name} ya da este bloque.`]
    } else if (!item.ok) {
      status = item.problems.length && item.problems.every(isAvailabilityProblem)
        ? 'availability'
        : !item.problems.length || item.problems.some((problem) => CLASH_CODES.has(problem.code)) ? 'clash' : 'blocked'
      messages = item.problems.length ? item.problems.map((problem) => problem.message) : ['Este bloque no se puede asignar a ese docente.']
    }
    rows.push({
      blockId: item.block_id,
      block,
      status,
      messages,
      label: block ? `${block.offering.subject.name} · ${block.group.code}` : 'Un bloque que ya no está en el borrador',
      when: block ? `${WEEKDAY_NAMES[block.weekday]} ${block.start_time.slice(0, 5)}–${block.end_time.slice(0, 5)}` : '',
    })
  }
  const order = (row: ReviewRow) => (row.block ? WEEKDAY_ORDER.indexOf(row.block.weekday) : WEEKDAY_ORDER.length)
  return rows.sort((a, b) => (
    order(a) - order(b)
    || (a.block && b.block ? timeToMinutes(a.block.start_time) - timeToMinutes(b.block.start_time) : 0)
    || a.blockId - b.blockId
  ))
}

/** Blocks with a problem (or already with that teacher) start unchecked. */
export function defaultCheckedIds(rows: ReviewRow[]) {
  return rows.filter((row) => row.status === 'ok').map((row) => row.blockId)
}

export function reviewCounts(rows: ReviewRow[]) {
  const count = (status: ReviewStatus) => rows.filter((row) => row.status === status).length
  return {
    total: rows.length,
    ok: count('ok'),
    clash: count('clash'),
    availability: count('availability'),
    blocked: count('blocked'),
    same: count('same'),
    missing: count('missing'),
  }
}

export function loadSentence(load: BulkReplaceLoad) {
  const over = load.hours_after > load.threshold
  const text = `Carga semanal: ${formatLoadHours(load.hours_before)} → ${formatLoadHours(load.hours_after)} · referencia ${formatLoadHours(load.threshold)}`
  return { text: over ? `${text} · supera la referencia` : text, over }
}

const withArticle = (name: string) => {
  if (/^dra\.?\s/i.test(name)) return `la ${name}`
  if (/^dr\.?\s/i.test(name)) return `el ${name}`
  return name
}

/** "Desde el 01/12/2026 la Dra. Lucía Fernández Rojas dará estos 5 bloques." */
export function replaceSentence(options: { effectiveFrom: string; teacherName: string; count: number }) {
  const blocks = options.count === 1 ? 'este bloque' : `estos ${options.count} bloques`
  return `Desde el ${formatDmy(options.effectiveFrom)} ${withArticle(options.teacherName)} dará ${blocks}.`
}

// --- Server answers -----------------------------------------------------------------------

type ErrorLike = { response?: { status?: number; data?: { detail?: unknown } } }

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The body a rejected all-or-nothing request carries under `detail` (409), or null for any other error. */
export function bulkBodyFromError(error: unknown): (BulkReplaceResult | BatchBlocksResult) | null {
  const response = (error as ErrorLike | null)?.response
  const detail = response?.data?.detail
  if (response?.status !== 409 || !isRecord(detail) || !Array.isArray(detail.items)) return null
  return detail as unknown as BulkReplaceResult | BatchBlocksResult
}

export const PLANNER_FALLBACK_ERROR = 'No se pudo completar la operación. Revisa los datos e intenta de nuevo.'

/** Shows the server's own plain-Spanish reason, also for the item-by-item body of a rejected bulk request. */
export function plannerErrorMessage(error: unknown) {
  const detail = (error as ErrorLike | null)?.response?.data?.detail
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail)) return detail.map((item) => (item as { msg: string }).msg).join(' ')
  if (isRecord(detail)) {
    const items = Array.isArray(detail.items) ? detail.items as Array<Record<string, unknown>> : []
    const reasons = items.filter((item) => item.ok === false).flatMap((item) => {
      if (Array.isArray(item.problems) && item.problems.length) return item.problems.map((problem) => (problem as { message: string }).message)
      return typeof item.message === 'string' ? [item.message] : []
    })
    if (reasons.length) return unique(reasons).join(' ')
    if (typeof detail.message === 'string') return detail.message
  }
  if (error instanceof Error) return error.message
  return PLANNER_FALLBACK_ERROR
}
