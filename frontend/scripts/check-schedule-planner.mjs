import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'

import { draftFormProblem, draftMissingFields } from '../src/lib/scheduleDraftForm.ts'

import {
  addMinutes,
  blockLayout,
  blockTimeError,
  BLOCK_DURATION_PRESETS,
  cellForStart,
  clashesByBlock,
  conflictsLink,
  defaultAcademicHours,
  blockDurationMinutes,
  groupAssignmentsByBlock,
  legacyPaidHours,
  minutesToTime,
  parseScheduleCellId,
  scheduleBlockPayload,
  scheduleCellId,
  SCHEDULE_TIMES,
  SCHEDULE_WEEKDAYS,
  timeToMinutes,
} from '../src/lib/schedulePlannerState.ts'
import {
  blockPayload,
  buildCopyEntries,
  copyBatch,
  moveNote,
  moveRefusal,
  buildBatchFromPreviews,
  buildReplaceReview,
  bulkBodyFromError,
  clickSelection,
  copiesWithoutTeacher,
  copyAvailability,
  copyCreates,
  copyTargetGroups,
  copyToastTitle,
  defaultCheckedIds,
  describeMove,
  dragShift,
  entriesToCreate,
  firstFreeClassroom,
  formatDmy,
  formatMinutes,
  hoursLeft,
  inverseBatch,
  inverseReplace,
  loadSentence,
  plannerErrorMessage,
  previewClassroom,
  previewCopies,
  previewMove,
  previewMoves,
  pruneSelection,
  replaceSentence,
  resolveCopyChecks,
  resizeSlot,
  retryEntries,
  reviewCounts,
  selectionSummary,
  shiftSlot,
  slotPlacement,
  snapMinutes,
  teachersWithBlocks,
  toggleSelection,
  undoClassroomSentence,
  undoCopySentence,
  undoFailureMessage,
  undoMoveSentence,
  undoReplaceSentence,
  withoutTeacherReason,
} from '../src/lib/schedulePlannerBulk.ts'

const root = resolve(import.meta.dirname, '..')
const read = (path) => readFileSync(resolve(root, path), 'utf8')
const app = read('src/App.tsx')
// Navigation entries live in the shared nav definition consumed by the sidebar.
const sidebar = read('src/lib/navigation.ts')
// The planner page is split into components: assertions on markup read the page and the whole folder.
const plannerFolder = 'src/components/schedule-planner'
const sourcesIn = (dir) => readdirSync(resolve(root, dir), { withFileTypes: true }).flatMap((entry) => (
  entry.isDirectory() ? sourcesIn(join(dir, entry.name)) : /\.tsx?$/.test(entry.name) ? [join(dir, entry.name)] : []
))
const folder = sourcesIn(plannerFolder).map(read).join('\n')
const page = `${read('src/pages/SchedulePlannerPage.tsx')}\n${folder}`
const hooks = read('src/api/hooks/useSchedulePlanner.ts')

test('registers a dedicated protected planner route and navigation entry', () => {
  assert.match(app, /path="schedule-planner"/)
  assert.match(app, /<SchedulePlannerPage/)
  assert.match(sidebar, /to: '\/schedule-planner'/)
  assert.match(sidebar, /Planificador de horarios/)
})

test('defines Monday through Saturday with 30-minute drop cells from 06:00 to 23:00', () => {
  assert.equal(SCHEDULE_WEEKDAYS.length, 6)
  assert.deepEqual(SCHEDULE_WEEKDAYS.map((day) => day.value), [
    'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday',
  ])
  assert.equal(SCHEDULE_TIMES.length, 35)
  assert.equal(SCHEDULE_TIMES[0], '06:00')
  assert.equal(SCHEDULE_TIMES.at(-1), '23:00')
  assert.equal(addMinutes('23:00', 60), '23:30')
})

test('blocks use any 5-minute time and show in the cell of their start', () => {
  assert.equal(cellForStart('08:05'), '08:00')
  assert.equal(cellForStart('09:50'), '09:30')
  assert.equal(cellForStart('06:00'), '06:00')
  assert.equal(blockTimeError('08:05', '08:50'), '')
  assert.equal(blockTimeError('05:55', '06:40'), 'El bloque debe estar entre las 06:00 y las 23:30.')
  assert.equal(blockTimeError('08:03', '08:50'), 'Las horas deben usar intervalos de 5 minutos.')
  assert.equal(blockTimeError('08:00', '08:10'), 'El bloque debe durar entre 15 minutos y 6 horas.')
  assert.equal(blockTimeError('09:00', '08:00'), 'La hora de inicio debe ser anterior a la hora de fin.')
  assert.deepEqual(BLOCK_DURATION_PRESETS, [45, 90, 135])
})

test('prefills academic hours from the duration and the configured hour length', () => {
  assert.equal(defaultAcademicHours('08:05', '08:50', 45), 1)
  assert.equal(defaultAcademicHours('08:00', '09:30', 45), 2)
  assert.equal(defaultAcademicHours('10:35', '12:15', 45), 2)
  assert.equal(defaultAcademicHours('08:00', '09:20', 40), 2)
  assert.equal(defaultAcademicHours('08:00', '08:15', 45), 1)
})

test('round-trips drop targets and creates the API payload', () => {
  const id = scheduleCellId('wednesday', '13:30')
  assert.deepEqual(parseScheduleCellId(id), { weekday: 'wednesday', start_time: '13:30' })
  assert.equal(parseScheduleCellId('invalid'), null)
  assert.deepEqual(scheduleBlockPayload({
    offering_id: '2', group_id: '3', classroom_id: '4', activity_type: 'practice',
    weekday: 'saturday', start_time: '09:00', end_time: '10:30', academic_hours: '',
  }), {
    offering_id: 2, group_id: 3, classroom_id: 4, activity_type: 'practice',
    weekday: 'saturday', start_time: '09:00', end_time: '10:30',
  })
  assert.equal(scheduleBlockPayload({
    offering_id: '2', group_id: '3', classroom_id: '4', activity_type: 'theory',
    weekday: 'monday', start_time: '09:00', end_time: '10:30', academic_hours: '3',
  }).academic_hours, 3)
})

test('uses official dnd-kit primitives with accessible fallback and states', () => {
  for (const primitive of ['DragDropProvider', 'useDraggable', 'useDroppable', 'DragOverlay']) {
    assert.match(page, new RegExp(primitive))
  }
  assert.match(page, /Agregar al horario/)
  assert.match(page, /aria-live="assertive"/)
  assert.match(page, /role="alert"/)
  assert.match(page, /role="status"/)
  assert.match(page, /focus-visible:ring/)
})

test('keeps schedule editing on draft and block APIs while bootstrap stays isolated', () => {
  assert.match(hooks, /schedule-drafts/)
  assert.match(hooks, /\/blocks/)
  assert.doesNotMatch(hooks, /designation-bootstrap/i)
  assert.match(page, /DesignationBootstrapDialog/)
})

test('the block form offers free times, duration presets and editable academic hours', () => {
  assert.match(page, /type="time"/)
  assert.match(page, /step=\{300\}/)
  assert.match(page, /BLOCK_DURATION_PRESETS/)
  assert.match(page, /Horas académicas/)
  assert.match(page, /cellForStart/)
  assert.match(page, /paid_hours/)
})

test('blocks without stored hours keep the previous rule when edited', () => {
  assert.equal(legacyPaidHours('08:00', '10:00'), 2)
  assert.equal(legacyPaidHours('08:00', '08:30'), 1)
  assert.equal(blockDurationMinutes('08:05', '09:35'), 90)
  assert.match(page, /legacyPaidHours/)
  assert.match(page, /mantiene lo que paga hoy/)
})

const layoutBlock = (id, weekday, start_time, end_time) => ({ id, weekday, start_time, end_time })

test('a lone block gets its offset inside the 30-minute cell and its exact duration', () => {
  assert.deepEqual(blockLayout([layoutBlock(1, 'monday', '08:05', '09:35')]), {
    1: { offsetMinutes: 5, durationMinutes: 90, lane: 0, lanes: 1 },
  })
  assert.deepEqual(blockLayout([layoutBlock(2, 'monday', '09:30:00', '10:15:00')])[2], {
    offsetMinutes: 0, durationMinutes: 45, lane: 0, lanes: 1,
  })
  assert.deepEqual(blockLayout([]), {})
})

test('blocks that overlap in time on the same day sit in separate lanes', () => {
  const layout = blockLayout([
    layoutBlock(2, 'monday', '08:30', '10:00'),
    layoutBlock(1, 'monday', '08:00', '09:00'),
  ])
  assert.deepEqual([layout[1].lane, layout[1].lanes], [0, 2])
  assert.deepEqual([layout[2].lane, layout[2].lanes], [1, 2])
})

test('adjacent blocks do not overlap', () => {
  const layout = blockLayout([
    layoutBlock(1, 'monday', '08:00', '09:00'),
    layoutBlock(2, 'monday', '09:00', '10:00'),
  ])
  assert.deepEqual([layout[1].lane, layout[1].lanes], [0, 1])
  assert.deepEqual([layout[2].lane, layout[2].lanes], [0, 1])
})

test('a chain A-B, B-C shares one cluster and C reuses the first lane', () => {
  const layout = blockLayout([
    layoutBlock(1, 'tuesday', '08:00', '09:00'),
    layoutBlock(2, 'tuesday', '08:30', '09:30'),
    layoutBlock(3, 'tuesday', '09:15', '10:00'),
  ])
  assert.deepEqual([layout[1].lane, layout[1].lanes], [0, 2])
  assert.deepEqual([layout[2].lane, layout[2].lanes], [1, 2])
  assert.deepEqual([layout[3].lane, layout[3].lanes], [0, 2])
})

test('clusters and lanes are independent per weekday and per cluster', () => {
  const layout = blockLayout([
    layoutBlock(1, 'monday', '08:00', '09:00'),
    layoutBlock(2, 'tuesday', '08:00', '09:00'),
    layoutBlock(3, 'monday', '08:30', '09:30'),
    layoutBlock(4, 'monday', '11:00', '12:00'),
  ])
  assert.deepEqual([layout[1].lane, layout[1].lanes], [0, 2])
  assert.deepEqual([layout[3].lane, layout[3].lanes], [1, 2])
  assert.deepEqual([layout[2].lane, layout[2].lanes], [0, 1])
  assert.deepEqual([layout[4].lane, layout[4].lanes], [0, 1])
})

const clashOf = (kind, keys, blocks = keys) => ({
  kind, severity: 'conflict', weekday: 'lunes', start_time: '08:00', end_time: '09:00', overlap_minutes: 60,
  teacher_ci: null, group_code: null, semester: null, classroom_code: null,
  keys, blocks: blocks.map((key) => ({ key })),
})

test('maps draft clashes to the unique kinds of every block involved', () => {
  assert.deepEqual(clashesByBlock([]), {})
  const result = clashesByBlock([
    clashOf('teacher', ['draft:1', 'draft:2']),
    clashOf('teacher', ['draft:1', 'draft:3']),
    clashOf('classroom', ['draft:2', 'draft:3'], ['draft:2', 'draft:4']),
    clashOf('group', ['block:9', 'draft:5']),
  ])
  assert.deepEqual(result[1], ['teacher'])
  assert.deepEqual([...result[2]].sort(), ['classroom', 'teacher'])
  assert.deepEqual([...result[3]].sort(), ['classroom', 'teacher'])
  assert.deepEqual(result[4], ['classroom'])
  assert.deepEqual(result[5], ['group'])
  assert.equal(result[9], undefined)
  assert.deepEqual(Object.keys(result).sort(), ['1', '2', '3', '4', '5'])
})

test('builds the link to the conflicts tab of the draft', () => {
  assert.equal(
    conflictsLink(7, 'II/2026'),
    '/academic-management?tab=conflicts&source=draft&draft=7&period=II%2F2026',
  )
})

test('the planner uses the Bolivia date and wires clashes and block layout', () => {
  assert.doesNotMatch(page, /toISOString\(\)\.slice\(0, 10\)/)
  assert.match(page, /getTodayInBolivia\(\)/)
  assert.match(page, /useScheduleConflicts/)
  assert.match(page, /blockLayout/)
  assert.match(page, /clashesByBlock/)
  assert.match(page, /Ver choques de este borrador/)
  assert.match(page, /conflictsLink/)
})

test('block mutations refresh the clash report', () => {
  assert.match(hooks, /'schedule-conflicts'/)
})

test('planner copy uses voseo and no usted forms', () => {
  assert.doesNotMatch(page, /\b(Organice|Revise|Seleccione|Arrastre|Complete|Defina|Escriba|Elija|Indique|Use|Presione|Intente)\b/)
  assert.doesNotMatch(page, /Puede corregirlo/)
  assert.equal(blockTimeError('', ''), 'Indicá la hora de inicio y de fin.')
})

// ---------------------------------------------------------------------------------------------
// Bulk edit: pure logic (selection, live preview, hours left, copies, undo, replace review)
// ---------------------------------------------------------------------------------------------

const REF = '2026-11-30'
const mk = (id, o = {}) => {
  const offeringId = o.offering ?? 10
  const groupId = o.group ?? 100
  const roomId = o.room ?? 200
  return {
    id, draft_id: 1, offering_id: offeringId, group_id: groupId, classroom_id: roomId,
    activity_type: o.activity ?? 'theory', weekday: o.day ?? 'monday',
    start_time: o.start ?? '07:00', end_time: o.end ?? '08:30',
    academic_hours: o.hours === undefined ? 2 : o.hours, paid_hours: 2,
    offering: {
      id: offeringId, semester: 1, theory_hours: o.theory ?? 4, practice_hours: 2,
      subject: { code: 'ANA-101', name: o.subject ?? 'Anatomía Humana I' },
    },
    group: { id: groupId, code: o.groupCode ?? { 100: 'M-1', 101: 'M-2', 102: 'T-1' }[groupId] ?? 'M-9', semester: 1, expected_size: o.size ?? null },
    classroom: { id: roomId, code: { 200: 'A-101', 201: 'Aula 20' }[roomId] ?? 'Aula X' },
  }
}
const asg = (id, blockId, ci, name, from, to = null) => ({
  id, block_id: blockId, teacher_ci: ci, teacher_name: name, effective_from: from, effective_to: to,
})
const LUCIA = ['T-L', 'Dra. Lucía Fernández Rojas']
const ctxOf = (blocks, assignments = [], extra = {}) => ({
  blocks, assignmentsByBlock: groupAssignmentsByBlock(assignments), referenceDate: REF, ...extra,
})
const slot = (weekday, start_time, end_time) => ({ weekday, start_time, end_time })

test('time helpers convert both ways, snap to 5 minutes and speak plainly', () => {
  assert.equal(timeToMinutes('07:05'), 425)
  assert.equal(timeToMinutes('07:05:00'), 425)
  assert.equal(minutesToTime(425), '07:05')
  assert.equal(snapMinutes(7), 5)
  assert.equal(snapMinutes(8), 10)
  assert.equal(snapMinutes(2), 0)
  assert.equal(snapMinutes(-8), -10)
  assert.equal(formatMinutes(240), '4 h')
  assert.equal(formatMinutes(90), '1 h 30 min')
  assert.equal(formatMinutes(45), '45 min')
  assert.equal(formatMinutes(0), '0 min')
  assert.equal(formatDmy('2026-12-01'), '01/12/2026')
})

test('one request returns every assignment and the page groups them by block', () => {
  const list = [asg(1, 5, ...LUCIA, '2026-01-01', '2026-06-30'), asg(2, 6, 'T-J', 'Juan', '2026-01-01'), asg(3, 5, 'T-J', 'Juan', '2026-07-01')]
  const grouped = groupAssignmentsByBlock(list)
  assert.deepEqual(Object.keys(grouped), ['5', '6'])
  assert.deepEqual(grouped[5].map((item) => item.id), [1, 3])
  assert.deepEqual(groupAssignmentsByBlock([]), {})
  assert.equal(assignmentForReferenceDateOf(grouped[5], '2026-08-01')?.teacher_ci, 'T-J')
})
const assignmentForReferenceDateOf = (list, date) => list.find((item) => item.effective_from <= date && (item.effective_to === null || item.effective_to >= date))

test('selection: click selects one, click again clears, Ctrl/Shift or the checkbox add and remove', () => {
  assert.deepEqual(clickSelection([], 3, false), [3])
  assert.deepEqual(clickSelection([3], 3, false), [])
  assert.deepEqual(clickSelection([1, 2], 3, false), [3])
  assert.deepEqual(clickSelection([1], 2, true), [1, 2])
  assert.deepEqual(clickSelection([1, 2], 2, true), [1])
  assert.deepEqual(toggleSelection([1], 2), [1, 2])
  assert.deepEqual(toggleSelection([1, 2], 1), [2])
  assert.deepEqual(pruneSelection([1, 2, 9], [{ id: 1 }, { id: 2 }]), [1, 2])
})

test('selection: every block of a teacher on a date, and the summary the action bar shows', () => {
  const blocks = [mk(1), mk(2, { day: 'tuesday' }), mk(3, { day: 'wednesday', room: 201 }), mk(4, { day: 'friday' })]
  const assignments = [
    asg(1, 1, ...LUCIA, '2026-01-01'), asg(2, 2, ...LUCIA, '2026-01-01', '2026-10-31'),
    asg(3, 3, 'T-J', 'Dr. Juan Carlos Mamani Quispe', '2026-01-01'),
  ]
  const byBlock = groupAssignmentsByBlock(assignments)
  assert.deepEqual(teachersWithBlocks(blocks, byBlock, REF), [
    { teacher_ci: 'T-J', teacher_name: 'Dr. Juan Carlos Mamani Quispe', block_ids: [3] },
    { teacher_ci: 'T-L', teacher_name: 'Dra. Lucía Fernández Rojas', block_ids: [1] },
  ])
  assert.deepEqual(teachersWithBlocks(blocks, byBlock, '2026-10-01').find((item) => item.teacher_ci === 'T-L')?.block_ids, [1, 2])
  assert.deepEqual(selectionSummary(blocks, [1, 3, 4], byBlock, REF), {
    count: 3,
    teachers: ['Dr. Juan Carlos Mamani Quispe', 'Dra. Lucía Fernández Rojas'],
    classrooms: ['A-101', 'Aula 20'],
    paidHours: 6,
    withoutTeacher: 1,
  })
})

test('dragging snaps to whole days and 5-minute steps; the grid row is 48 px = 30 minutes', () => {
  const geometry = { columnWidth: 150, rowHeight: 48 }
  assert.deepEqual(dragShift(100, 48, geometry), { dayDelta: 1, minuteDelta: 30 })
  assert.deepEqual(dragShift(-40, 3, geometry), { dayDelta: 0, minuteDelta: 0 })
  assert.deepEqual(dragShift(-200, 8, geometry), { dayDelta: -1, minuteDelta: 5 })
  assert.deepEqual(dragShift(10, 10, { columnWidth: 0, rowHeight: 48 }), { dayDelta: 0, minuteDelta: 5 })
})

test('moving keeps the duration and stays inside Monday-Saturday, 06:00-23:30', () => {
  const block = mk(1)
  assert.deepEqual(shiftSlot(block, { dayDelta: 2, minuteDelta: 35 }), slot('wednesday', '07:35', '09:05'))
  assert.deepEqual(shiftSlot(block, { dayDelta: -1, minuteDelta: -600 }), slot('monday', '06:00', '07:30'))
  assert.deepEqual(shiftSlot(block, { dayDelta: 9, minuteDelta: 1000 }), slot('saturday', '22:00', '23:30'))
})

test('resizing moves only the end: 5-minute steps, at least 15 minutes, at most 6 hours, until 23:30', () => {
  const block = mk(1)
  assert.deepEqual(resizeSlot(block, 48, 48), slot('monday', '07:00', '09:00'))
  assert.deepEqual(resizeSlot(block, 5, 48), slot('monday', '07:00', '08:35'))
  assert.deepEqual(resizeSlot(block, -1000, 48), slot('monday', '07:00', '07:15'))
  assert.deepEqual(resizeSlot(block, 10000, 48), slot('monday', '07:00', '13:00'))
  assert.deepEqual(resizeSlot(mk(2, { start: '21:00', end: '22:00' }), 10000, 48), slot('monday', '21:00', '23:30'))
  assert.deepEqual(slotPlacement(slot('monday', '08:05', '09:35')), { cell: '08:00', offsetMinutes: 5, durationMinutes: 90 })
})

test('preview: a free slot has no problems and an unchanged slot is not a change', () => {
  const block = mk(1)
  const free = previewMove(block, slot('tuesday', '09:00', '10:30'), ctxOf([block]))
  assert.deepEqual([free.ok, free.changed, free.problems], [true, true, []])
  assert.deepEqual(free.target, slot('tuesday', '09:00', '10:30'))
  const same = previewMove(block, slot('monday', '07:00', '08:30'), ctxOf([block]))
  assert.deepEqual([same.ok, same.changed], [true, false])
})

test('preview: the same group cannot be in two places at once (strict overlap, adjacent is fine)', () => {
  const other = mk(1, { start: '07:00', end: '08:30', room: 201 })
  const moving = mk(2, { day: 'tuesday', start: '07:00', end: '08:30' })
  const clash = previewMove(moving, slot('monday', '08:00', '09:30'), ctxOf([other, moving]))
  assert.equal(clash.ok, false)
  assert.deepEqual(clash.problems.map((item) => item.kind), ['group'])
  assert.equal(clash.problems[0].message, 'El grupo M-1 ya tiene Anatomía Humana I (teoría) el lunes de 07:00 a 08:30.')
  const adjacent = previewMove(moving, slot('monday', '08:30', '10:00'), ctxOf([other, moving]))
  assert.deepEqual([adjacent.ok, adjacent.problems], [true, []])
})

test('preview: the same classroom cannot host two blocks at once', () => {
  const other = mk(1, { group: 101, start: '07:00', end: '08:30' })
  const moving = mk(2, { day: 'tuesday', start: '07:00', end: '08:30' })
  const clash = previewMove(moving, slot('monday', '08:00', '09:30'), ctxOf([other, moving]))
  assert.deepEqual(clash.problems.map((item) => item.kind), ['classroom'])
  assert.equal(clash.problems[0].message, 'El aula A-101 ya está ocupada por Anatomía Humana I · M-2 el lunes de 07:00 a 08:30.')
})

test('preview: a block cannot grow past the weekly hours of its activity', () => {
  const first = mk(1, { start: '07:00', end: '09:00' })
  const second = mk(2, { day: 'wednesday', start: '07:00', end: '09:00' })
  const moved = previewMove(second, slot('thursday', '07:00', '09:00'), ctxOf([first, second]))
  assert.deepEqual([moved.ok, moved.problems], [true, []])
  const grown = previewMove(second, slot('wednesday', '07:00', '09:30'), ctxOf([first, second]))
  assert.deepEqual(grown.problems.map((item) => item.kind), ['hours'])
  assert.equal(grown.problems[0].message, 'Anatomía Humana I · M-1 sumaría 4 h 30 min de teoría y el plan es de 4 h.')
})

test('preview: the teacher cannot be in two places; only intervals from the reference date on count', () => {
  const lucia = mk(1, { group: 101, room: 201, start: '07:00', end: '08:30' })
  const moving = mk(2, { day: 'tuesday', start: '07:00', end: '08:30' })
  const target = slot('monday', '08:00', '09:00')
  const both = [asg(1, 1, ...LUCIA, '2026-01-01'), asg(2, 2, ...LUCIA, '2026-01-01')]
  const clash = previewMove(moving, target, ctxOf([lucia, moving], both))
  assert.deepEqual(clash.problems.map((item) => item.kind), ['teacher'])
  assert.equal(clash.problems[0].message, 'Dra. Lucía Fernández Rojas ya da Anatomía Humana I · M-2 el lunes de 07:00 a 08:30.')
  const pastOther = [asg(1, 1, ...LUCIA, '2026-01-01', '2026-06-30'), asg(2, 2, ...LUCIA, '2026-01-01')]
  assert.equal(previewMove(moving, target, ctxOf([lucia, moving], pastOther)).ok, true)
  const futureOther = [asg(1, 1, ...LUCIA, '2027-01-01'), asg(2, 2, ...LUCIA, '2026-01-01')]
  assert.equal(previewMove(moving, target, ctxOf([lucia, moving], futureOther)).ok, false)
  const pastMoving = [asg(1, 1, ...LUCIA, '2026-01-01'), asg(2, 2, ...LUCIA, '2026-01-01', '2026-06-30')]
  assert.equal(previewMove(moving, target, ctxOf([lucia, moving], pastMoving)).ok, true)
})

test('preview: times snap to 5 minutes and out-of-range times explain themselves', () => {
  const block = mk(1)
  const snapped = previewMove(block, slot('monday', '08:03', '09:33'), ctxOf([block]))
  assert.deepEqual(snapped.target, slot('monday', '08:05', '09:35'))
  const early = previewMove(block, slot('monday', '05:00', '06:30'), ctxOf([block]))
  assert.deepEqual(early.problems, [{ kind: 'time', message: 'El bloque debe estar entre las 06:00 y las 23:30.' }])
  assert.equal(early.ok, false)
})

test('preview: moving several blocks together judges them in their new places', () => {
  const first = mk(1, { start: '07:00', end: '08:00' })
  const second = mk(2, { start: '08:00', end: '09:00', room: 201 })
  const world = ctxOf([first, second])
  const alone = previewMove(first, slot('monday', '08:00', '09:00'), world)
  assert.deepEqual(alone.problems.map((item) => item.kind), ['group'])
  const together = previewMoves([
    { block: first, target: slot('monday', '08:00', '09:00') },
    { block: second, target: slot('monday', '09:00', '10:00') },
  ], world)
  assert.deepEqual(together.map((item) => item.ok), [true, true])
})

test('preview: changing the classroom checks the new room and its capacity', () => {
  const moving = mk(1, { size: 35 })
  const other = mk(2, { group: 101, room: 201, start: '07:30', end: '09:00' })
  const classrooms = [{ id: 200, code: 'A-101', capacity: 40 }, { id: 201, code: 'Aula 20', capacity: 30 }]
  const result = previewClassroom([moving], 201, ctxOf([moving, other], [], { classrooms }))
  assert.deepEqual(result[0].problems.map((item) => item.kind), ['classroom', 'capacity'])
  assert.equal(result[0].problems[0].message, 'El Aula 20 ya está ocupada por Anatomía Humana I · M-2 el lunes de 07:30 a 09:00.')
  assert.equal(result[0].problems[1].message, 'El Aula 20 tiene lugar para 30 personas y el grupo M-1 espera 35.')
  assert.equal(result[0].classroomId, 201)
  assert.equal(previewClassroom([moving], 200, ctxOf([moving], [], { classrooms }))[0].changed, false)
})

test('hours left per offering, group and activity, in minutes', () => {
  const offering = { id: 10, theory_hours: 4, practice_hours: 2 }
  const blocks = [
    mk(1, { start: '07:00', end: '08:30' }), mk(2, { day: 'wednesday', start: '07:00', end: '08:30' }),
    mk(3, { group: 101 }), mk(4, { activity: 'practice' }), mk(5, { offering: 11 }),
  ]
  assert.deepEqual(hoursLeft(offering, 100, 'theory', blocks), { configuredMinutes: 240, scheduledMinutes: 180, leftMinutes: 60 })
  assert.deepEqual(hoursLeft(offering, 100, 'practice', blocks), { configuredMinutes: 120, scheduledMinutes: 90, leftMinutes: 30 })
  assert.equal(hoursLeft(offering, 102, 'theory', blocks).leftMinutes, 240)
  assert.equal(hoursLeft({ id: 10, theory_hours: 1, practice_hours: 0 }, 100, 'theory', blocks).leftMinutes, 0)
})

test('copy is offered only while the activity has hours left, and refusals say why', () => {
  const first = mk(1, { start: '07:00', end: '08:30' })
  const second = mk(2, { day: 'wednesday', start: '07:00', end: '08:30' })
  const short = copyAvailability([first], [first, second])
  assert.equal(short.canCopy, false)
  assert.deepEqual(short.blocked, [{
    blockId: 1,
    message: 'Anatomía Humana I · M-1 solo tiene 1 h libre de teoría (4 h semanales) y este bloque dura 1 h 30 min.',
  }])
  const third = mk(3, { day: 'friday', start: '07:00', end: '08:00' })
  const full = copyAvailability([first], [first, second, third])
  assert.deepEqual(full.blocked, [{ blockId: 1, message: 'Anatomía Humana I · M-1 ya tiene sus 4 h semanales de teoría en el horario.' }])
  const room = mk(4, { day: 'friday', start: '07:00', end: '07:30' })
  assert.deepEqual(copyAvailability([room], [first, room]), { canCopy: true, blocked: [] })
})

test('copy to another group offers the other groups of the same semester', () => {
  const block = mk(1)
  const groups = [
    { id: 100, semester: 1, active: true, code: 'M-1' }, { id: 101, semester: 1, active: true, code: 'M-2' },
    { id: 102, semester: 2, active: true, code: 'T-1' }, { id: 103, semester: 1, active: false, code: 'M-3' },
  ]
  assert.deepEqual(copyTargetGroups(block, groups).map((item) => item.code), ['M-2'])
})

const copyWorld = {
  groups: [{ id: 100, code: 'M-1' }, { id: 101, code: 'M-2' }],
  classrooms: [{ id: 200, code: 'A-101' }, { id: 201, code: 'Aula 20' }],
}

test('copy entries: other days keep the slot, the group and (optionally) the teacher', () => {
  const source = mk(1)
  const byBlock = groupAssignmentsByBlock([asg(1, 1, ...LUCIA, '2026-01-01')])
  const entries = buildCopyEntries({
    sources: [source], mode: { kind: 'days', weekdays: ['monday', 'tuesday', 'thursday'] }, keepTeacher: true,
    assignmentsByBlock: byBlock, referenceDate: REF, ...copyWorld,
  })
  assert.deepEqual(entries.map((entry) => [entry.weekday, entry.start_time, entry.end_time, entry.group_id]), [
    ['tuesday', '07:00', '08:30', 100], ['thursday', '07:00', '08:30', 100],
  ])
  assert.deepEqual(entries[0].teacher, { teacher_ci: 'T-L', teacher_name: 'Dra. Lucía Fernández Rojas', effective_from: REF })
  const without = buildCopyEntries({
    sources: [source], mode: { kind: 'days', weekdays: ['tuesday'] }, keepTeacher: false,
    assignmentsByBlock: byBlock, referenceDate: REF, ...copyWorld,
  })
  assert.equal(without[0].teacher, null)
  assert.equal(copyCreates(entries)[0].teacher_ci, 'T-L')
  assert.deepEqual(copyCreates(without), [{
    payload: {
      offering_id: 10, group_id: 100, classroom_id: 200, activity_type: 'theory',
      weekday: 'tuesday', start_time: '07:00', end_time: '08:30', academic_hours: 2,
    },
  }])
})

test('copy entries: duplicate goes right after, copy to another group keeps the day', () => {
  const source = mk(1)
  const after = buildCopyEntries({
    sources: [source], mode: { kind: 'after' }, keepTeacher: false, assignmentsByBlock: {}, referenceDate: REF, ...copyWorld,
  })
  assert.deepEqual([after[0].weekday, after[0].start_time, after[0].end_time], ['monday', '08:30', '10:00'])
  const late = mk(2, { start: '22:30', end: '23:30' })
  const tooLate = buildCopyEntries({
    sources: [late], mode: { kind: 'after' }, keepTeacher: false, assignmentsByBlock: {}, referenceDate: REF, ...copyWorld,
  })
  assert.equal(tooLate[0].problem, 'No hay lugar después de este bloque: terminaría pasadas las 23:30.')
  assert.deepEqual(previewCopies(tooLate, ctxOf([late]))[0].problems.map((item) => item.kind), ['time'])
  const group = buildCopyEntries({
    sources: [source], mode: { kind: 'days', weekdays: ['monday'], groupId: 101, classroomId: 201 }, keepTeacher: false,
    assignmentsByBlock: {}, referenceDate: REF, ...copyWorld,
  })
  assert.deepEqual([group[0].weekday, group[0].group_id, group[0].group.code, group[0].classroom_id], ['monday', 101, 'M-2', 201])
  assert.equal(previewCopies(group, ctxOf([source]))[0].ok, true)
})

test('copy preview counts the hours of the copies already planned', () => {
  const first = mk(1, { start: '07:00', end: '08:00' })
  const source = mk(2, { day: 'wednesday', start: '07:00', end: '08:00' })
  const entries = buildCopyEntries({
    sources: [source], mode: { kind: 'days', weekdays: ['tuesday', 'thursday', 'friday'] }, keepTeacher: false,
    assignmentsByBlock: {}, referenceDate: REF, ...copyWorld,
  })
  const preview = previewCopies(entries, ctxOf([first, source]))
  assert.deepEqual(preview.map((item) => item.ok), [true, true, false])
  assert.deepEqual(preview[2].problems.map((item) => item.kind), ['hours'])
})

test('copy checks: a copy that cannot keep the teacher is retried without them, and the result says so', () => {
  const source = mk(1)
  const byBlock = groupAssignmentsByBlock([asg(1, 1, ...LUCIA, '2026-01-01')])
  const entries = [
    ...buildCopyEntries({ sources: [source], mode: { kind: 'days', weekdays: ['tuesday', 'thursday'] }, keepTeacher: true, assignmentsByBlock: byBlock, referenceDate: REF, ...copyWorld }),
    ...buildCopyEntries({ sources: [source], mode: { kind: 'days', weekdays: ['friday'] }, keepTeacher: false, assignmentsByBlock: byBlock, referenceDate: REF, ...copyWorld }),
  ]
  const first = {
    items: [
      // A dry run never creates an assignment, so a clean "ok" carries no assignment and no message.
      { kind: 'create', index: 0, block_id: null, assignment_id: null, ok: true, message: null },
      { kind: 'create', index: 1, block_id: null, assignment_id: null, ok: false, message: 'Dra. Lucía Fernández Rojas no declaró disponibilidad el jueves.' },
      { kind: 'create', index: 2, block_id: null, assignment_id: null, ok: false, message: 'El aula A-101 ya está ocupada el viernes.' },
    ],
    blocks: [],
  }
  const retry = retryEntries(entries, first)
  assert.deepEqual(retry.indexes, [1])
  assert.equal(retry.entries[0].teacher, null)
  assert.equal(entries[1].teacher?.teacher_ci, 'T-L')
  assert.deepEqual(resolveCopyChecks(entries, first).map((item) => item.status), ['ok', 'checking', 'failed'])
  const resolved = resolveCopyChecks(entries, first, { indexes: retry.indexes, result: { items: [{ kind: 'create', index: 0, block_id: null, assignment_id: null, ok: true, message: null }], blocks: [] } })
  assert.deepEqual(resolved.map((item) => item.status), ['ok', 'ok_without_teacher', 'failed'])
  assert.equal(resolved[1].message, 'Dra. Lucía Fernández Rojas no declaró disponibilidad el jueves.')
  assert.equal(resolved[2].message, 'El aula A-101 ya está ocupada el viernes.')
  const failedRetry = resolveCopyChecks(entries, first, { indexes: [1], result: { items: [{ kind: 'create', index: 0, block_id: null, ok: false, message: 'El grupo M-1 ya tiene otro bloque.' }], blocks: [] } })
  assert.equal(failedRetry[1].status, 'failed')
  assert.equal(failedRetry[1].message, 'El grupo M-1 ya tiene otro bloque.')
  const create = entriesToCreate(resolved)
  assert.deepEqual(create.map((entry) => [entry.weekday, entry.teacher?.teacher_ci ?? null]), [['tuesday', 'T-L'], ['thursday', null]])
})

test('copy checks: an "ok" create that carries a message was made without the teacher, and the dialog must say so (S4)', () => {
  const source = mk(1)
  const byBlock = groupAssignmentsByBlock([asg(1, 1, ...LUCIA, '2026-01-01')])
  const entries = buildCopyEntries({ sources: [source], mode: { kind: 'days', weekdays: ['saturday'] }, keepTeacher: true, assignmentsByBlock: byBlock, referenceDate: REF, ...copyWorld })
  const first = { items: [{ kind: 'create', index: 0, block_id: null, assignment_id: null, ok: true,
    message: 'Se creó Anatomía Humana I · M-1 (sábado 07:00–09:00), pero sin docente: Dra. Lucía Fernández Rojas no tiene disponibilidad en ese horario.' }], blocks: [] }
  const resolved = resolveCopyChecks(entries, first)
  assert.equal(resolved[0].status, 'ok_without_teacher')
  assert.match(resolved[0].message ?? '', /sin docente/)
  assert.equal(entriesToCreate(resolved)[0].teacher, null)
})

test('copy checks: the reason is told without the "Se creó …" lead, and a copy that never asked for a teacher stays plain ok', () => {
  assert.equal(
    withoutTeacherReason('Se creó Anatomía Humana I · M-1 (sábado 07:00–09:00), pero sin docente: Dra. Lucía Fernández Rojas no tiene disponibilidad en ese horario.'),
    'Dra. Lucía Fernández Rojas no tiene disponibilidad en ese horario.',
  )
  assert.equal(withoutTeacherReason('El aula A-101 ya está ocupada el viernes.'), 'El aula A-101 ya está ocupada el viernes.')
  const source = mk(1)
  const plain = buildCopyEntries({ sources: [source], mode: { kind: 'days', weekdays: ['saturday'] }, keepTeacher: false, assignmentsByBlock: {}, referenceDate: REF, ...copyWorld })
  const item = { kind: 'create', index: 0, block_id: null, assignment_id: null, ok: true, message: null }
  assert.equal(resolveCopyChecks(plain, { items: [item], blocks: [] })[0].status, 'ok')
})

test('copy checks: a server "ok" never erases a teacher clash the client already found', () => {
  const source = mk(1)
  const other = mk(2, { group: 101, room: 201, day: 'saturday' })
  const assignments = [asg(1, 1, ...LUCIA, '2026-01-01'), asg(2, 2, ...LUCIA, '2026-01-01')]
  const byBlock = groupAssignmentsByBlock(assignments)
  const entries = buildCopyEntries({ sources: [source], mode: { kind: 'days', weekdays: ['saturday'] }, keepTeacher: true, assignmentsByBlock: byBlock, referenceDate: REF, ...copyWorld })
  const clientChecks = previewCopies(entries, ctxOf([source, other], assignments))
  assert.deepEqual(clientChecks[0].problems.map((item) => item.kind), ['teacher'])
  const first = { items: [{ kind: 'create', index: 0, block_id: null, assignment_id: null, ok: true, message: null }], blocks: [] }
  assert.equal(resolveCopyChecks(entries, first)[0].status, 'ok')
  const resolved = resolveCopyChecks(entries, first, undefined, clientChecks)
  assert.equal(resolved[0].status, 'ok_without_teacher')
  assert.match(resolved[0].message ?? '', /Dra\. Lucía Fernández Rojas ya da Anatomía Humana I · M-2/)
  assert.equal(entriesToCreate(resolved)[0].teacher, null)
})

test('copy result: what was created without the teacher is said in the toast title, with the reason', () => {
  assert.equal(copyToastTitle(1, []), 'Se creó 1 copia.')
  assert.equal(copyToastTitle(2, []), 'Se crearon 2 copias.')
  assert.equal(copyToastTitle(1, ['Dra. Lucía Fernández Rojas no tiene disponibilidad en ese horario.']), 'Se creó 1 copia sin docente: Dra. Lucía Fernández Rojas no tiene disponibilidad en ese horario.')
  assert.equal(copyToastTitle(3, ['a.']), 'Se crearon 3 copias, 1 sin docente.')
  assert.equal(copyToastTitle(3, ['a.', 'b.']), 'Se crearon 3 copias, 2 sin docente.')
  const source = mk(1)
  const byBlock = groupAssignmentsByBlock([asg(1, 1, ...LUCIA, '2026-01-01')])
  const entries = buildCopyEntries({ sources: [source], mode: { kind: 'days', weekdays: ['tuesday', 'saturday'] }, keepTeacher: true, assignmentsByBlock: byBlock, referenceDate: REF, ...copyWorld })
  const result = { items: [
    { kind: 'create', index: 0, block_id: 31, assignment_id: 71, ok: true, message: null },
    { kind: 'create', index: 1, block_id: 32, assignment_id: null, ok: true, message: 'Se creó Anatomía Humana I · M-1 (sábado 07:00–08:30), pero sin docente: Dra. Lucía Fernández Rojas no tiene disponibilidad en ese horario.' },
  ], blocks: [] }
  const missed = copiesWithoutTeacher(entries, result)
  assert.deepEqual(missed.map((item) => [item.entry.weekday, item.reason]), [['saturday', 'Dra. Lucía Fernández Rojas no tiene disponibilidad en ese horario.']])
  const asked = entries.map((entry) => ({ ...entry, teacher: null }))
  assert.deepEqual(copiesWithoutTeacher(asked, result), [])
})

test('undo toasts say what was undone in their own words', () => {
  const [a, b] = [mk(1), mk(2, { day: 'tuesday', room: 201 })]
  assert.equal(undoCopySentence(1), 'Listo: se deshizo la copia.')
  assert.equal(undoCopySentence(2), 'Listo: se deshicieron las 2 copias.')
  assert.equal(undoReplaceSentence(2, ['Dr. Juan Carlos Mamani Quispe']), 'Listo: los 2 bloques vuelven a Dr. Juan Carlos Mamani Quispe.')
  assert.equal(undoReplaceSentence(1, ['Dr. Juan Carlos Mamani Quispe']), 'Listo: el bloque vuelve a Dr. Juan Carlos Mamani Quispe.')
  assert.equal(undoReplaceSentence(3, ['Dr. Juan Carlos Mamani Quispe', ...LUCIA.slice(1)]), 'Listo: los 3 bloques vuelven a sus docentes anteriores.')
  const moved = previewMove(a, slot('wednesday', '09:00', '10:30'), ctxOf([a, b]))
  assert.equal(undoMoveSentence([moved], [a, b]), 'Listo: el bloque volvió al lunes 07:00–08:30.')
  const both = previewMoves([{ block: a, target: slot('wednesday', '09:00', '10:30') }, { block: b, target: slot('thursday', '09:00', '10:30') }], ctxOf([a, b]))
  assert.equal(undoMoveSentence(both, [a, b]), 'Listo: los 2 bloques volvieron a su lugar.')
  assert.equal(undoClassroomSentence([a]), 'Listo: el bloque volvió al aula A-101.')
  assert.equal(undoClassroomSentence([b]), 'Listo: el bloque volvió al Aula 20.')
  assert.equal(undoClassroomSentence([a, b]), 'Listo: el aula de los 2 bloques volvió a la de antes.')
  assert.doesNotMatch(read(`${plannerFolder}/useBulkActions.ts`), /Deshiciste/)
})

test('an undo that fails says "corregilo a mano" once, whoever wrote it', () => {
  const own = undoFailureMessage(new Error('Hay un choque.'))
  assert.equal(own, 'Hay un choque. El cambio sigue aplicado: revisá el horario y corregilo a mano.')
  const server = { response: { status: 409, data: { detail: 'No se puede deshacer el cambio en Anatomía Humana I: el docente de ese bloque se modificó después. Revisá el historial del bloque y corregilo a mano.' } } }
  const text = undoFailureMessage(server)
  assert.equal(text.match(/a mano/g).length, 1)
  assert.match(text, /El cambio sigue aplicado\.$/)
})

test('a refused resize says the duration did not change; a refused drop says it did not move', () => {
  const first = mk(1, { start: '07:00', end: '08:30', room: 201 })
  const moving = mk(2, { day: 'tuesday' })
  const blocks = [first, moving]
  const drop = previewMove(moving, slot('monday', '08:00', '09:30'), ctxOf(blocks))
  assert.match(moveRefusal([drop], blocks), /^No se movió\. /)
  const resize = previewMove(moving, slot('tuesday', '07:00', '09:30'), ctxOf([...blocks, mk(3, { day: 'tuesday', start: '09:00', end: '10:00', room: 201 })]))
  assert.equal(resize.ok, false)
  assert.match(moveRefusal([resize], blocks), /^No se cambió la duración\. /)
  assert.doesNotMatch(moveRefusal([resize], blocks), /No se movió/)
  assert.match(moveRefusal([resize], blocks), /Probá con otro horario/)
})

test('copy to another group on the same day defaults to the first classroom that is free in that slot', () => {
  const source = mk(1)
  const classrooms = [{ id: 200, code: 'A-101' }, { id: 201, code: 'Aula 20' }]
  const groups = copyWorld.groups
  const pick = (blocks) => firstFreeClassroom({ source, weekdays: ['monday'], groupId: 101, classrooms, groups, context: ctxOf(blocks) })
  assert.equal(pick([source]), 201)
  const busy = mk(2, { group: 102, room: 201 })
  assert.equal(pick([source, busy]), null)
  assert.equal(firstFreeClassroom({ source, weekdays: ['tuesday'], groupId: 101, classrooms, groups, context: ctxOf([source]) }), 200)
})

test('the dialogs say what they cannot check: another-group room, and the teacher availability on moves', () => {
  assert.match(read(`${plannerFolder}/CopyBlocksDialog.tsx`), /Elegí un aula libre/)
  assert.match(read(`${plannerFolder}/CopyBlocksDialog.tsx`), /firstFreeClassroom/)
  assert.match(read(`${plannerFolder}/MovePreviewStatus.tsx`), /Sin choques de horario\. Al guardar se revisa la disponibilidad del docente\./)
  assert.match(read(`${plannerFolder}/MoveBlocksDialog.tsx`), /Sin choques de horario\. Al guardar se revisa la disponibilidad del docente\./)
  assert.doesNotMatch(folder, /Sin choques(?! de horario)/)
})

test('undo of block edits: the inverse restores the original slot, room and hours in one request', () => {
  const stored = mk(1)
  const legacy = mk(2, { day: 'tuesday', hours: null })
  const blocks = [stored, legacy]
  const previews = [
    previewMove(stored, slot('wednesday', '09:00', '10:30'), ctxOf(blocks)),
    previewMove(legacy, slot('tuesday', '07:00', '08:30'), ctxOf(blocks)),
  ]
  const request = buildBatchFromPreviews(previews, blocks)
  assert.deepEqual(request.updates.map((item) => item.id), [1])
  assert.deepEqual(request.updates[0].payload, {
    offering_id: 10, group_id: 100, classroom_id: 200, activity_type: 'theory',
    weekday: 'wednesday', start_time: '09:00', end_time: '10:30', academic_hours: 2,
  })
  assert.deepEqual([request.creates, request.deletes, request.dry_run], [[], [], false])
  const inverse = inverseBatch(request, { items: [], blocks: [] }, blocks)
  assert.deepEqual(inverse.updates, [{ id: 1, payload: blockPayload(stored) }])
  assert.equal(inverse.updates[0].payload.weekday, 'monday')
  assert.equal('academic_hours' in blockPayload(legacy), false)
})

test('undo of copies deletes the created blocks; what cannot be reverted returns nothing', () => {
  const creates = [{ payload: { weekday: 'tuesday' } }, { payload: { weekday: 'friday' } }]
  const request = { creates, updates: [], deletes: [], dry_run: false }
  const result = {
    items: [
      { kind: 'create', index: 0, block_id: 31, ok: true, message: null },
      { kind: 'create', index: 1, block_id: 32, ok: true, message: null },
    ],
    blocks: [],
  }
  assert.deepEqual(inverseBatch(request, result, []), { creates: [], updates: [], deletes: [31, 32], dry_run: false })
  assert.equal(inverseBatch(request, { items: [result.items[0]], blocks: [] }, []), null)
  assert.equal(inverseBatch({ ...request, deletes: [4] }, result, []), null)
})

test('undo of a teacher replace reverts exactly the assignments it created', () => {
  const result = {
    items: [
      { block_id: 1, ok: true, problems: [], replaced_assignment_id: 5, created_assignment_id: 9 },
      { block_id: 2, ok: true, problems: [], replaced_assignment_id: null, created_assignment_id: 10 },
    ],
    load: { teacher_ci: 'T-L', hours_before: 0, hours_after: 3, threshold: 40 },
  }
  assert.deepEqual(inverseReplace(result), { created_assignment_ids: [9, 10] })
  assert.equal(inverseReplace({ ...result, items: [] }), null)
})

test('moves are described in words', () => {
  const block = mk(1)
  const moved = previewMove(block, slot('monday', '08:00', '09:30'), ctxOf([block]))
  assert.equal(describeMove([moved], [block]), 'Moviste Anatomía Humana I · M-1 al lunes de 08:00 a 09:30.')
  const resized = previewMove(block, slot('monday', '07:00', '08:45'), ctxOf([block]))
  assert.equal(describeMove([resized], [block]), 'Cambiaste la duración de Anatomía Humana I · M-1 a 1 h 45 min.')
  assert.equal(describeMove([moved, resized, moved], [block]), 'Moviste 3 bloques.')
})

test('replace review: every block shows its result, problems start unchecked, and the load is explained', () => {
  const blocks = [
    mk(4, { day: 'friday', start: '07:00', end: '08:00' }), mk(2, { start: '09:00', end: '10:00' }),
    mk(1, { start: '07:00', end: '08:30' }), mk(3, { day: 'wednesday' }),
  ]
  const byBlock = groupAssignmentsByBlock([asg(1, 4, ...LUCIA, '2026-01-01')])
  const result = {
    items: [
      { block_id: 1, ok: true, problems: [], replaced_assignment_id: 5, created_assignment_id: 9 },
      { block_id: 2, ok: false, problems: [{ code: 'teacher_clash', message: 'Dra. Lucía Fernández Rojas ya da Fisiología · M-1 el lunes de 09:00 a 10:00.' }], replaced_assignment_id: null, created_assignment_id: null },
      { block_id: 3, ok: false, problems: [{ code: 'teacher_unavailable', message: 'No declaró disponibilidad el miércoles.' }], replaced_assignment_id: null, created_assignment_id: null },
      { block_id: 4, ok: true, problems: [], replaced_assignment_id: null, created_assignment_id: null },
    ],
    load: { teacher_ci: 'T-L', hours_before: 12, hours_after: 18, threshold: 40 },
  }
  const rows = buildReplaceReview(result, blocks, { toTeacherCi: 'T-L', effectiveFrom: '2026-12-01', assignmentsByBlock: byBlock })
  assert.deepEqual(rows.map((row) => [row.blockId, row.status]), [[1, 'ok'], [2, 'clash'], [3, 'availability'], [4, 'same']])
  assert.deepEqual(rows[1].messages, ['Dra. Lucía Fernández Rojas ya da Fisiología · M-1 el lunes de 09:00 a 10:00.'])
  assert.deepEqual(rows[3].messages, ['Dra. Lucía Fernández Rojas ya da este bloque.'])
  assert.deepEqual(defaultCheckedIds(rows), [1])
  assert.deepEqual(reviewCounts(rows), { total: 4, ok: 1, clash: 1, availability: 1, blocked: 0, same: 1, missing: 0 })
  assert.deepEqual(loadSentence(result.load), { text: 'Carga semanal: 12 h → 18 h · referencia 40 h', over: false })
  assert.deepEqual(loadSentence({ ...result.load, hours_after: 44 }), {
    text: 'Carga semanal: 12 h → 44 h · referencia 40 h · supera la referencia', over: true,
  })
})

test('the replace sentence states the consequence in words', () => {
  assert.equal(
    replaceSentence({ effectiveFrom: '2026-12-01', teacherName: 'Dra. Lucía Fernández Rojas', count: 5 }),
    'Desde el 01/12/2026 la Dra. Lucía Fernández Rojas dará estos 5 bloques.',
  )
  assert.equal(
    replaceSentence({ effectiveFrom: '2026-12-01', teacherName: 'Dr. Juan Carlos Mamani Quispe', count: 1 }),
    'Desde el 01/12/2026 el Dr. Juan Carlos Mamani Quispe dará este bloque.',
  )
  assert.equal(replaceSentence({ effectiveFrom: '2026-12-01', teacherName: 'Ana Suárez', count: 2 }), 'Desde el 01/12/2026 Ana Suárez dará estos 2 bloques.')
})

test('server refusals are shown verbatim, including the body of a rejected all-or-nothing request', () => {
  const body = { items: [{ block_id: 2, ok: false, problems: [{ code: 'x', message: 'El docente ya da otro bloque.' }] }, { block_id: 3, ok: true, problems: [] }], load: {} }
  const conflict = { response: { status: 409, data: { detail: body } } }
  assert.deepEqual(bulkBodyFromError(conflict), body)
  assert.equal(bulkBodyFromError({ response: { status: 409, data: { detail: 'Texto.' } } }), null)
  assert.equal(bulkBodyFromError(new Error('network')), null)
  assert.equal(plannerErrorMessage(conflict), 'El docente ya da otro bloque.')
  const batch = { response: { status: 409, data: { detail: { items: [{ kind: 'update', index: 0, block_id: 1, ok: false, message: 'Se superpone con otro bloque.' }], blocks: [] } } } }
  assert.equal(plannerErrorMessage(batch), 'Se superpone con otro bloque.')
  assert.equal(plannerErrorMessage({ response: { data: { detail: 'Un borrador archivado no se puede modificar.' } } }), 'Un borrador archivado no se puede modificar.')
  assert.equal(plannerErrorMessage({ response: { data: { detail: [{ msg: 'A' }, { msg: 'B' }] } } }), 'A B')
  assert.equal(plannerErrorMessage(new Error('boom')), 'boom')
  assert.equal(plannerErrorMessage({}), 'No se pudo completar la operación. Revisá los datos e intentá de nuevo.')
})

test('the planner reference date travels with every batch so the server knows which teachers are current', () => {
  const stored = mk(1)
  const preview = previewMove(stored, slot('wednesday', '09:00', '10:30'), ctxOf([stored]))
  const request = buildBatchFromPreviews([preview], [stored], REF)
  assert.equal(request.reference_date, REF)
  assert.equal('reference_date' in buildBatchFromPreviews([preview], [stored]), false)
  assert.equal(inverseBatch(request, { items: [], blocks: [] }, [stored]).reference_date, REF)
  const entries = buildCopyEntries({
    sources: [stored], mode: { kind: 'days', weekdays: ['tuesday'] }, keepTeacher: false, assignmentsByBlock: {}, referenceDate: REF, ...copyWorld,
  })
  const dry = copyBatch(entries, REF, true)
  assert.deepEqual([dry.dry_run, dry.reference_date, dry.updates, dry.deletes], [true, REF, [], []])
  assert.equal(dry.creates.length, 1)
  assert.equal(copyBatch(entries, REF, false).dry_run, false)
})

test('undo of a copy made with a teacher is one batch that also deletes the created assignments', () => {
  const request = { creates: [{ payload: {}, teacher_ci: 'T-L', effective_from: REF }, { payload: {} }], updates: [], deletes: [], reference_date: REF, dry_run: false }
  const result = {
    items: [
      { kind: 'create', index: 0, block_id: 31, assignment_id: 71, ok: true, message: null },
      { kind: 'create', index: 1, block_id: 32, assignment_id: null, ok: true, message: null },
    ],
    blocks: [],
  }
  assert.deepEqual(inverseBatch(request, result, []), {
    creates: [], updates: [], deletes: [31, 32], delete_assignment_ids: [71], reference_date: REF, dry_run: false,
  })
})

test('a block that no longer exists is reported in the review and cannot be checked', () => {
  const block = mk(1)
  const result = {
    items: [
      { block_id: 1, ok: true, problems: [], replaced_assignment_id: 5, created_assignment_id: 9 },
      { block_id: 99, ok: false, problems: [{ code: 'block_not_found', message: 'El bloque ya no existe en este borrador.' }], replaced_assignment_id: null, created_assignment_id: null },
    ],
    load: { teacher_ci: 'T-L', hours_before: 0, hours_after: 2, threshold: 40 },
  }
  const rows = buildReplaceReview(result, [block], { toTeacherCi: 'T-L', effectiveFrom: '2026-12-01', assignmentsByBlock: {} })
  assert.deepEqual(rows.map((row) => [row.blockId, row.status]), [[1, 'ok'], [99, 'missing']])
  assert.deepEqual(rows[1].messages, ['El bloque ya no existe en este borrador.'])
  assert.equal(rows[1].block, null)
  assert.deepEqual(defaultCheckedIds(rows), [1])
  assert.equal(reviewCounts(rows).missing, 1)
})

test('a refused drop says why and what to do; a resize says the paid hours stay', () => {
  const first = mk(1, { start: '07:00', end: '08:30', room: 201 })
  const moving = mk(2, { day: 'tuesday' })
  const refused = previewMove(moving, slot('monday', '08:00', '09:30'), ctxOf([first, moving]))
  assert.equal(
    moveRefusal([refused]),
    'No se movió. El grupo M-1 ya tiene Anatomía Humana I (teoría) el lunes de 07:00 a 08:30. Probá con otro horario o usá “Mover o cambiar horario” del menú del bloque.',
  )
  const resized = previewMove(first, slot('monday', '07:00', '08:45'), ctxOf([first]))
  assert.equal(moveNote([resized], [first]), 'Las horas que se pagan siguen en 2.')
  assert.equal(moveNote([previewMove(first, slot('tuesday', '07:00', '08:30'), ctxOf([first]))], [first]), undefined)
  assert.equal(moveNote([resized], [mk(1, { hours: null })]), undefined)
})

// ---------------------------------------------------------------------------------------------
// Bulk edit: structure of the split page and wiring of the new UI (the behavior is browser-checked)
// ---------------------------------------------------------------------------------------------

test('the planner page is split into components under components/schedule-planner', () => {
  for (const file of [
    'ScheduleGrid', 'ScheduleCell', 'BlockChip', 'OfferingCard', 'PlannerSidePanel', 'DraftDialog', 'BlockFormDialog',
    'AssignmentDialog', 'AssignmentHistoryDialog', 'PublicationReviewDialog', 'PublicationHistoryDialog',
    'SelectionActionBar', 'SelectBlocksMenu', 'BulkReplaceDialog', 'MoveBlocksDialog', 'CopyBlocksDialog', 'ClassroomDialog',
  ]) assert.ok(folder.includes(`export function ${file}(`), file)
  const pageOnly = read('src/pages/SchedulePlannerPage.tsx')
  assert.ok(pageOnly.split('\n').length < 520, 'the page only composes the components')
  assert.match(pageOnly, /<ScheduleGrid\b/)
  assert.match(pageOnly, /<PlannerSidePanel\b/)
})

test('one request loads every assignment of the draft and every block or assignment change refreshes it', () => {
  assert.match(hooks, /`\$\{root\}\/\$\{draftId\}\/assignments`/)
  assert.doesNotMatch(hooks, /useQueries|useScheduleAssignmentHistories/)
  assert.match(hooks, /function invalidatePlanner/)
  assert.equal((hooks.match(/onSuccess: \(\) => invalidatePlanner\(client, draftId\)/g) ?? []).length >= 7, true)
  for (const path of ['assignments/bulk-replace', 'assignments/bulk-revert', 'blocks/batch']) assert.ok(hooks.includes(path), path)
  assert.match(hooks, /reference_date/)
})

test('blocks are draggable with dnd-kit, resize from the bottom edge and long-press on touch', () => {
  const chip = read(`${plannerFolder}/BlockChip.tsx`)
  assert.match(chip, /useDraggable<BlockDragData>/)
  assert.match(chip, /PointerActivationConstraints\.Delay/)
  assert.match(chip, /data-resize-handle/)
  assert.match(chip, /cursor-ns-resize/)
  assert.match(chip, /Mover o cambiar horario/)
  assert.match(read('src/pages/SchedulePlannerPage.tsx'), /blockDrag\.onDragMove\(event\)/)
  assert.match(read(`${plannerFolder}/useBlockDrag.ts`), /dragShift\(/)
  assert.match(read(`${plannerFolder}/ScheduleGrid.tsx`), /SCHEDULE_TIMES\.map/)
  assert.equal(read(`${plannerFolder}/plannerUi.ts`).includes('CELL_HEIGHT_PX = 48'), true)
})

test('the action bar names every action in plain words, with 44 px targets on tablets', () => {
  const bar = read(`${plannerFolder}/SelectionActionBar.tsx`)
  for (const text of ['Reemplazar docente', 'Cambiar aula', 'Duplicar', 'Copiar a otro día', 'Mover', 'Quitar selección']) {
    assert.ok(bar.includes(text), text)
  }
  assert.match(bar, /role="toolbar"/)
  assert.match(bar, /max-lg:min-h-11/)
  assert.match(folder, /Seleccionar todos los bloques de/)
})

test('copy explains when no hours are left and offers the alternatives', () => {
  assert.match(folder, /No se puede copiar en este grupo/)
  assert.match(folder, /Copiar a otro grupo/)
  assert.match(folder, /Mover en vez de copiar/)
  assert.match(folder, /Se crea sin docente/)
})

test('every bulk action ends in a toast with Deshacer that stays at least 10 seconds', () => {
  const ui = read(`${plannerFolder}/plannerUi.ts`)
  assert.ok(Number(/UNDO_TOAST_MS = (\d+)/.exec(ui)?.[1]) >= 10000)
  const actions = read(`${plannerFolder}/useBulkActions.ts`)
  assert.match(actions, /toastManager\.add/)
  assert.match(actions, /children: 'Deshacer'/)
  assert.match(actions, /timeout: UNDO_TOAST_MS/)
  assert.match(actions, /inverseBatch/)
  assert.match(actions, /inverseReplace/)
})

test('bulk copy shows server messages verbatim and never exposes ids or codes', () => {
  assert.match(folder, /plannerErrorMessage/)
  // Ids can be props (keys, color seeds) but are never printed as text.
  const printed = folder.split('\n').filter((line) => />\{[\w.?]*\.(block_id|teacher_ci|created_assignment_id|replaced_assignment_id)\}/.test(line))
  assert.deepEqual(printed, [])
  assert.doesNotMatch(folder, /\b(Organice|Revise|Seleccione|Arrastre|Complete|Elija|Presione|Intente)\b/)
})

test('replace review names problems that are not clashes as "No se puede" with the server reason', () => {
  const blocks = [mk(1), mk(2, { start: '09:00', end: '10:00' })]
  const result = {
    items: [
      { block_id: 1, ok: false, problems: [{ code: 'no_current_teacher', message: 'Este bloque no tiene docente el 01/12/2026: asigná uno en vez de reemplazar.' }], replaced_assignment_id: null, created_assignment_id: null },
      { block_id: 2, ok: false, problems: [{ code: 'block_taken', message: 'Otra persona ya cambió este bloque.' }], replaced_assignment_id: null, created_assignment_id: null },
    ],
    load: { teacher_ci: 'T-L', hours_before: 0, hours_after: 0, threshold: 40 },
  }
  const rows = buildReplaceReview(result, blocks, { toTeacherCi: 'T-L', effectiveFrom: '2026-12-01', assignmentsByBlock: {} })
  assert.deepEqual(rows.map((row) => [row.blockId, row.status]), [[1, 'blocked'], [2, 'clash']])
  assert.deepEqual(rows[0].messages, ['Este bloque no tiene docente el 01/12/2026: asigná uno en vez de reemplazar.'])
  assert.equal(reviewCounts(rows).blocked, 1)
  assert.match(read('src/components/schedule-planner/BulkReplaceDialog.tsx'), /blocked: \{ tone: 'warning', text: 'No se puede' \}/)
  assert.match(read('src/api/types.ts'), /kind: 'create' \| 'update' \| 'delete' \| 'delete_assignment'/)
})

test('draft form: every missing field is named once, with whitespace counting as missing', () => {
  assert.deepEqual(draftMissingFields({ program_id: '', academic_period: '', name: '' }), ['program_id', 'academic_period', 'name'])
  assert.deepEqual(draftMissingFields({ program_id: '3', academic_period: '  ', name: 'Base' }), ['academic_period'])
  assert.deepEqual(draftMissingFields({ program_id: '3', academic_period: 'II/2026', name: 'Base' }), [])
})

test('draft form: one message lists all the missing fields', () => {
  assert.equal(draftFormProblem({ program_id: '', academic_period: '', name: '' }), 'Completá programa, período académico y nombre antes de guardar.')
  assert.equal(draftFormProblem({ program_id: '', academic_period: 'II/2026', name: 'Base' }), 'Completá programa antes de guardar.')
  assert.equal(draftFormProblem({ program_id: '3', academic_period: '', name: '' }), 'Completá período académico y nombre antes de guardar.')
  assert.equal(draftFormProblem({ program_id: '3', academic_period: 'II/2026', name: 'Base' }), null)
})

test('draft dialog marks required fields, validates itself and no longer relies on the browser bubble', () => {
  const dialog = readFileSync(resolve(import.meta.dirname, '../src/components/schedule-planner/DraftDialog.tsx'), 'utf8')
  assert.match(dialog, /noValidate/)
  assert.match(dialog, /Programa \*/)
  assert.match(dialog, /Período académico \*/)
  assert.match(dialog, /Nombre \*/)
  assert.match(dialog, /aria-invalid/)
  assert.match(dialog, /draftFormProblem/)
  assert.doesNotMatch(dialog, /\brequired\b/)
})
