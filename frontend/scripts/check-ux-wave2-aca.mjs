import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildingOptions,
  filterRoomsByBuilding,
  groupRoomsByBuilding,
  roomHeading,
} from '../src/lib/classroomReservationsGrid.ts'
import { nextBookableDate } from '../src/lib/classroomReservationDay.ts'
import { academicHoursLabel, roomLabel, semesterLabel } from '../src/lib/portalSchedule.ts'
import { createGroupsLink, differenceBadge, missingGroups, shiftLabel } from '../src/lib/groupOpeningState.ts'
import { practiceRange, rangeHint } from '../src/lib/practiceAttendanceState.ts'
import { causeDescription, causeTitle, countCauses, groupClashes } from '../src/lib/scheduleConflictsState.ts'
import { advanceGroupLaunch, groupLaunch, nextGroupCode } from '../src/lib/academicManagementState.ts'
import {
  availabilityPayloads,
  categoryFilterOptions,
  classroomTypeLabel,
  comparePeriods,
  filterSubjectsByCategory,
  groupOfferingsByPeriod,
  toggleWeekday,
  unclassifiedCount,
} from '../src/lib/academicManagementState.ts'
import {
  availabilityLabel,
  blockDurationPresets,
  defaultBlockMinutes,
  emptyListReason,
  lastClassroomForGroup,
} from '../src/lib/schedulePlannerState.ts'
import {
  classroomChoices,
  defaultDraftId,
  draftChoices,
  filterOfferings,
  offeringSections,
} from '../src/lib/schedulePlannerView.ts'
import {
  blocksOf,
  filterTeacherOptions,
  roomOptions,
  semesterSections,
  teacherOptions,
  groupBlocksBySchedule,
} from '../src/lib/academicScheduleGrid.ts'

const room = (id, code, name, classroom_type = 'classroom') => ({ id, code, name, capacity: 54, classroom_type })

// ── H4: reservations grid ────────────────────────────────────────────────────

test('a room code splits into the building and floor of the top header row and the short room label under it', () => {
  assert.deepEqual(roomHeading(room(1, 'COB-ANTIGUO-P1-A1', 'Antiguo / Piso 1 / Aula 1')), { group: 'Antiguo · Piso 1', label: 'Aula 1' })
  assert.deepEqual(roomHeading(room(2, 'COB-NUEVO-P4-A29', 'Nuevo / Piso 4 / Aula 29')), { group: 'Nuevo · Piso 4', label: 'Aula 29' })
})

test('laboratories and rooms whose code carries no location keep their name under the kind of space', () => {
  assert.deepEqual(roomHeading(room(5, 'LAB-ANAT', 'Laboratorio de Anatomía', 'laboratory')), { group: 'Laboratorios', label: 'Laboratorio de Anatomía' })
  assert.deepEqual(roomHeading(room(4, 'AUD', 'Auditorio')), { group: 'Otros', label: 'Auditorio' })
})

test('rooms are grouped by building and floor in natural order, buildings in the picker order, laboratories last', () => {
  const rooms = [
    room(1, 'COB-ANTIGUO-P1-A10', 'Antiguo / Piso 1 / Aula 10'),
    room(2, 'COB-ANTIGUO-P1-A2', 'Antiguo / Piso 1 / Aula 2'),
    room(3, 'COB-NUEVO-P2-A5', 'Nuevo / Piso 2 / Aula 5'),
    room(4, 'COB-ANTIGUO-P2-A11', 'Antiguo / Piso 2 / Aula 11'),
    room(5, 'LAB-ANAT', 'Laboratorio de Anatomía', 'laboratory'),
  ]
  const groups = groupRoomsByBuilding(rooms)
  assert.deepEqual(groups.map((group) => group.title), ['Antiguo · Piso 1', 'Antiguo · Piso 2', 'Nuevo · Piso 2', 'Laboratorios'])
  assert.deepEqual(groups[0].rooms.map((entry) => entry.id), [2, 1])
  assert.equal(groups.flatMap((group) => group.rooms).length, 5)
  assert.deepEqual(groupRoomsByBuilding([]), [])
})

test('the building filter lists each building once and keeps only its rooms', () => {
  const rooms = [
    room(1, 'COB-ANTIGUO-P1-A1', 'Antiguo / Piso 1 / Aula 1'), room(2, 'COB-ANTIGUO-P2-A2', 'Antiguo / Piso 2 / Aula 2'),
    room(3, 'COB-NUEVO-P1-A1', 'Nuevo / Piso 1 / Aula 1'), room(4, 'LAB-1', 'Laboratorio', 'laboratory'),
  ]
  assert.deepEqual(buildingOptions(rooms), [
    { value: 'all', label: 'Todos los edificios' }, { value: 'antiguo', label: 'Edificio Antiguo' },
    { value: 'nuevo', label: 'Edificio Nuevo' }, { value: 'laboratory', label: 'Laboratorios' },
  ])
  assert.deepEqual(filterRoomsByBuilding(rooms, 'antiguo').map((entry) => entry.id), [1, 2])
  assert.deepEqual(filterRoomsByBuilding(rooms, 'all'), rooms)
})

test('the admin grid opens on the next day rooms can be booked when today is a Sunday', () => {
  assert.equal(nextBookableDate('2027-03-07'), '2027-03-08')
  assert.equal(nextBookableDate('2027-03-08'), '2027-03-08')
})

// ── H3: schedules by group, teacher or room ──────────────────────────────────

const block = (key, patch = {}) => ({
  key, semester: 1, group_code: 'M-1', subject_code: null, subject_name: 'Anatomía', activity_type: 'theory',
  weekday: 'lunes', start_time: '08:00', end_time: '09:30', teacher_ci: '1', teacher_name: 'Ana Pérez',
  classroom_code: 'COB-ANTIGUO-P1-A2', classroom_name: 'Antiguo / Piso 1 / Aula 2', source_type: 'legacy', ...patch,
})
const blocks = [
  block('a'),
  block('b', { group_code: 'M-2', start_time: '10:00', end_time: '11:30' }),
  block('c', { semester: 2, teacher_ci: '2', teacher_name: 'Luis Rojas', classroom_code: 'COB-ANTIGUO-P1-A10', classroom_name: 'Antiguo / Piso 1 / Aula 10' }),
  block('d', { semester: 3, teacher_ci: '', teacher_name: null, classroom_code: null, classroom_name: null }),
]

test('teachers that appear in the schedule are listed once, by name, without the blocks that have none', () => {
  assert.deepEqual(teacherOptions(blocks), [{ ci: '1', full_name: 'Ana Pérez' }, { ci: '2', full_name: 'Luis Rojas' }])
  assert.deepEqual(teacherOptions([]), [])
})

test('the teacher list is searched by name or CI, ignoring case and accents', () => {
  const options = [{ ci: '111', full_name: 'Ana Pérez' }, { ci: '222', full_name: 'Luis Rojas' }]
  assert.deepEqual(filterTeacherOptions(options, 'perez'), [options[0]])
  assert.deepEqual(filterTeacherOptions(options, '222'), [options[1]])
  assert.deepEqual(filterTeacherOptions(options, '  '), options)
})

test('rooms that appear in the schedule are listed once in natural order under their readable name', () => {
  assert.deepEqual(roomOptions(blocks), [
    { value: 'COB-ANTIGUO-P1-A2', label: 'Antiguo / Piso 1 / Aula 2' },
    { value: 'COB-ANTIGUO-P1-A10', label: 'Antiguo / Piso 1 / Aula 10' },
  ])
})

test('blocks are narrowed to one teacher or one room, and left alone when viewing by group', () => {
  assert.deepEqual(blocksOf(blocks, 'teacher', '1').map((item) => item.key), ['a', 'b'])
  assert.deepEqual(blocksOf(blocks, 'room', 'COB-ANTIGUO-P1-A10').map((item) => item.key), ['c'])
  assert.deepEqual(blocksOf(blocks, 'teacher', '').map((item) => item.key), [])
  assert.deepEqual(blocksOf(blocks, 'group', '').map((item) => item.key), ['a', 'b', 'c', 'd'])
})

test('group grids are folded into semesters, the first one open', () => {
  const sections = semesterSections(groupBlocksBySchedule(blocks))
  assert.deepEqual(sections.map((section) => [section.semester, section.schedules.length, section.defaultOpen]), [
    [1, 2, true], [2, 1, false], [3, 1, false],
  ])
  assert.deepEqual(semesterSections(groupBlocksBySchedule([block('a')])).map((section) => section.defaultOpen), [true])
  assert.deepEqual(semesterSections([]), [])
})

// ── M5: «Agregar bloque» defaults ────────────────────────────────────────────

test('duration buttons are whole academic hours and the default duration is one of them', () => {
  assert.deepEqual(blockDurationPresets(45), [45, 90, 135])
  assert.deepEqual(blockDurationPresets(50), [50, 100, 150])
  for (const minutes of [45, 50, 60]) assert.ok(blockDurationPresets(minutes).includes(defaultBlockMinutes(minutes)))
})

test('the room of the last class of the same group is the one offered, nothing otherwise', () => {
  const blocks = [
    { id: 4, group_id: 7, classroom_id: 11 }, { id: 9, group_id: 7, classroom_id: 12 }, { id: 6, group_id: 8, classroom_id: 13 },
  ]
  assert.equal(lastClassroomForGroup(blocks, 7), '12')
  assert.equal(lastClassroomForGroup(blocks, 8), '13')
  assert.equal(lastClassroomForGroup(blocks, 99), '')
  assert.equal(lastClassroomForGroup(blocks, null), '')
})

const classroom = (id, code, name, capacity) => ({ id, code, name, capacity })

test('rooms are offered by readable name with their capacity, the ones that fit the group first', () => {
  const rooms = [
    classroom(1, 'COB-NUEVO-P4-A29', 'Nuevo / Piso 4 / Aula 29', 30),
    classroom(2, 'COB-ANTIGUO-P1-A5', 'Antiguo / Piso 1 / Aula 5', 60),
    classroom(3, 'VIRT', 'Aula virtual', null),
  ]
  assert.deepEqual(classroomChoices(rooms, 45), [
    { value: '2', label: 'Antiguo / Piso 1 / Aula 5 · 60 personas', fits: true },
    { value: '3', label: 'Aula virtual · sin capacidad registrada', fits: true },
    { value: '1', label: 'Nuevo / Piso 4 / Aula 29 · 30 personas · no alcanza para 45', fits: false },
  ])
  assert.deepEqual(classroomChoices(rooms, null).map((choice) => choice.value), ['1', '2', '3'])
  assert.equal(classroomChoices(rooms, null)[0].label, 'Nuevo / Piso 4 / Aula 29 · 30 personas')
})

// ── M6: draft selector ───────────────────────────────────────────────────────

const draft = (id, status, name = `Borrador ${id}`, code = 'MED') => ({
  id, status, name, academic_period: 'II/2026', program: { code }, updated_at: '',
})

test('drafts list the editable ones first, newest first, each with its state and program', () => {
  const drafts = [draft(1, 'published'), draft(2, 'draft'), draft(3, 'archived'), draft(4, 'draft'), draft(5, 'published')]
  assert.deepEqual(draftChoices(drafts).map((choice) => choice.value), ['4', '2', '5', '1', '3'])
  assert.deepEqual(draftChoices([draft(2, 'draft', 'Principal')])[0], {
    value: '2', label: 'Principal · II/2026 · MED', status: 'draft', statusLabel: 'Borrador',
  })
  assert.deepEqual(draftChoices([draft(1, 'published')])[0].statusLabel, 'Publicado e inmutable')
  assert.equal(draftChoices([draft(3, 'archived')])[0].statusLabel, 'Archivado')
})

test('the planner opens on the newest editable draft, else the newest published one', () => {
  assert.equal(defaultDraftId([draft(1, 'published'), draft(2, 'draft'), draft(4, 'draft')]), 4)
  assert.equal(defaultDraftId([draft(1, 'published'), draft(5, 'published'), draft(3, 'archived')]), 5)
  assert.equal(defaultDraftId([]), null)
})

// ── M1: side panel of activities ─────────────────────────────────────────────

const offering = (id, semester, code, name, theory = 2, practice = 0) => ({
  id, semester, theory_hours: theory, practice_hours: practice, subject: { code, name },
})

test('activities are filtered by semester and by a search on code or name, ignoring accents', () => {
  const offerings = [offering(1, 1, 'ANA 101', 'Anatomía I'), offering(2, 2, 'FIS 201', 'Fisiología II'), offering(3, 2, 'BIO 202', 'Bioquímica')]
  assert.deepEqual(filterOfferings(offerings, { search: 'anatomia', semester: 'all' }).map((item) => item.id), [1])
  assert.deepEqual(filterOfferings(offerings, { search: 'fis 2', semester: 'all' }).map((item) => item.id), [2])
  assert.deepEqual(filterOfferings(offerings, { search: '', semester: '2' }).map((item) => item.id), [2, 3])
  assert.deepEqual(filterOfferings(offerings, { search: 'bio', semester: '1' }), [])
  assert.deepEqual(filterOfferings(offerings, { search: ' ', semester: 'all' }), offerings)
})

test('activities are folded by semester in order, the first folds open', () => {
  const sections = offeringSections([offering(3, 2, 'B', 'B'), offering(1, 1, 'A', 'A'), offering(2, 1, 'C', 'C')])
  assert.deepEqual(sections.map((section) => [section.semester, section.offerings.map((item) => item.id), section.defaultOpen]), [
    [1, [1, 2], true], [2, [3], false],
  ])
  assert.deepEqual(offeringSections([]), [])
})

// ── H5: why nobody can be assigned ───────────────────────────────────────────

test('an empty list says how many teachers lack availability, do not cover the slot or cross another block', () => {
  assert.equal(emptyListReason({ without_availability: 7, outside_availability: 3, with_conflicts: 2 }),
    '7 docentes no tienen disponibilidad cargada para este período; 3 no la tienen en este horario; 2 tienen cruces.')
  assert.equal(emptyListReason({ without_availability: 1, outside_availability: 0, with_conflicts: 1 }),
    '1 docente no tiene disponibilidad cargada para este período; 1 tiene cruces.')
  assert.equal(emptyListReason({ without_availability: 0, outside_availability: 4, with_conflicts: 0 }),
    '4 docentes no tienen disponibilidad que cubra este horario.')
  assert.equal(emptyListReason({ without_availability: 0, outside_availability: 0, with_conflicts: 3 }),
    '3 docentes tienen cruces con otros bloques.')
  assert.equal(emptyListReason({ without_availability: 0, outside_availability: 0, with_conflicts: 0 }), null)
  assert.equal(emptyListReason(undefined), null)
})

test('teachers listed without a covering availability carry a warning label', () => {
  assert.equal(availabilityLabel('none'), 'Sin disponibilidad cargada')
  assert.equal(availabilityLabel('outside'), 'Fuera de su disponibilidad')
  assert.equal(availabilityLabel('covers'), null)
  assert.equal(availabilityLabel(undefined), null)
})

// ── H7: «Mi horario» wording ─────────────────────────────────────────────────

test('the semester is labelled, whether the server sends a number or its ordinal word', () => {
  assert.equal(semesterLabel('4'), 'Sem. 4')
  assert.equal(semesterLabel('PRIMERO'), 'Sem. 1')
  assert.equal(semesterLabel('Décimo'), 'Sem. 10')
  assert.equal(semesterLabel('Quinto semestre'), 'Sem. 5')
  assert.equal(semesterLabel('First semester'), 'First semester')
  assert.equal(semesterLabel(''), '')
})

test('hours are said to be academic hours, never clock hours', () => {
  assert.equal(academicHoursLabel(3), '3 h académicas')
  assert.equal(academicHoursLabel(1), '1 h académica')
  assert.equal(academicHoursLabel(0), '0 h académicas')
})

test('the room is its readable name, else its code, else nothing', () => {
  assert.equal(roomLabel('COB-ANTIGUO-P1-A1', 'Antiguo / Piso 1 / Aula 1'), 'Antiguo / Piso 1 / Aula 1')
  assert.equal(roomLabel('COB-ANTIGUO-P1-A1', null), 'COB-ANTIGUO-P1-A1')
  assert.equal(roomLabel(null, null), null)
  assert.equal(roomLabel(undefined, '  '), null)
})

// ── M2: catalogs as tables ───────────────────────────────────────────────────

test('periods are ordered newest first, the second term before the first of the same year', () => {
  assert.deepEqual(['I/2026', 'II/2025', 'II/2026', 'I/2025'].sort(comparePeriods), ['II/2026', 'I/2026', 'II/2025', 'I/2025'])
  assert.deepEqual(['X', 'II/2026'].sort(comparePeriods), ['II/2026', 'X'])
})

test('offerings are separated by period and listed by semester then subject code', () => {
  const offering = (id, academic_period, semester, code) => ({ id, academic_period, semester, subject: { code } })
  const sections = groupOfferingsByPeriod([
    offering(1, 'I/2026', 1, 'B'), offering(2, 'II/2026', 3, 'A'), offering(3, 'II/2026', 1, 'C'), offering(4, 'II/2026', 1, 'A'),
  ])
  assert.deepEqual(sections.map((section) => [section.key, section.title, section.items.map((item) => item.id)]), [
    ['II/2026', 'Período II/2026', [4, 3, 2]], ['I/2026', 'Período I/2026', [1]],
  ])
  assert.deepEqual(groupOfferingsByPeriod([]), [])
})

test('classroom types have a Spanish label and unknown ones are shown as they are', () => {
  assert.equal(classroomTypeLabel('classroom'), 'Aula')
  assert.equal(classroomTypeLabel('laboratory'), 'Laboratorio')
  assert.equal(classroomTypeLabel('virtual'), 'Virtual')
  assert.equal(classroomTypeLabel('other'), 'Otro')
  assert.equal(classroomTypeLabel('x'), 'x')
})

// ── B1: subject category filter ──────────────────────────────────────────────

test('subjects are filtered by category and the unclassified ones are counted', () => {
  const subjects = [{ id: 1, category: 'troncal' }, { id: 2, category: null }, { id: 3, category: 'complementaria' }, { id: 4, category: null }]
  assert.deepEqual(filterSubjectsByCategory(subjects, 'all').map((item) => item.id), [1, 2, 3, 4])
  assert.deepEqual(filterSubjectsByCategory(subjects, 'troncal').map((item) => item.id), [1])
  assert.deepEqual(filterSubjectsByCategory(subjects, 'complementaria').map((item) => item.id), [3])
  assert.deepEqual(filterSubjectsByCategory(subjects, 'unclassified').map((item) => item.id), [2, 4])
  assert.equal(unclassifiedCount(subjects), 2)
  assert.equal(unclassifiedCount([]), 0)
  assert.deepEqual(categoryFilterOptions.map((item) => item.label), ['Todas', 'Troncal', 'Complementaria', 'Sin clasificar'])
})

// ── M9: availability for several days at once ────────────────────────────────

test('weekdays toggle when creating and replace each other when editing a single block', () => {
  assert.deepEqual(toggleWeekday(['monday'], 'wednesday', true), ['monday', 'wednesday'])
  assert.deepEqual(toggleWeekday(['monday', 'wednesday'], 'monday', true), ['wednesday'])
  assert.deepEqual(toggleWeekday(['monday'], 'wednesday', false), ['wednesday'])
  assert.deepEqual(toggleWeekday(['monday', 'wednesday'], 'friday', true), ['monday', 'wednesday', 'friday'])
})

test('one availability block is built per chosen day, in week order, with the same times', () => {
  assert.deepEqual(availabilityPayloads('123', 'II/2026', ['wednesday', 'monday'], { start_time: '08:00', end_time: '10:00' }), [
    { teacher_ci: '123', academic_period: 'II/2026', weekday: 'monday', start_time: '08:00', end_time: '10:00' },
    { teacher_ci: '123', academic_period: 'II/2026', weekday: 'wednesday', start_time: '08:00', end_time: '10:00' },
  ])
  assert.deepEqual(availabilityPayloads('123', 'II/2026', [], { start_time: '08:00', end_time: '10:00' }), [])
})

// ── M8: group opening ────────────────────────────────────────────────────────

const openingRow = (patch = {}) => ({
  semester: 3, shift: 'M', requests: 90, retakers: 0, suggested_groups: 3, existing_groups: 1, existing_capacity: 45,
  groups_without_capacity: 0, difference: 2, status: 'faltan', label: 'Faltan 2 grupos', ...patch,
})

test('a semester with no re-enrollment data is not flagged as having too many groups', () => {
  assert.deepEqual(differenceBadge(openingRow({ requests: 0, retakers: 0, existing_groups: 2, suggested_groups: 0, difference: -2, status: 'sobran', label: 'Sobran 2 grupos' })),
    { label: 'Sin datos de rematrícula', variant: 'outline' })
  // With requests behind it, a surplus is still a surplus.
  assert.deepEqual(differenceBadge(openingRow({ requests: 12, difference: -1, status: 'sobran', label: 'Sobra 1 grupo' })),
    { label: 'Sobra 1 grupo', variant: 'warning' })
  assert.deepEqual(differenceBadge(openingRow()), { label: 'Faltan 2 grupos', variant: 'error' })
})

test('a shift the page does not know is named as a shift instead of a bare letter', () => {
  assert.equal(shiftLabel('M'), 'M Mañana')
  assert.equal(shiftLabel('A'), 'Turno A')
  assert.equal(shiftLabel('Mañana'), 'Mañana')
})

test('only a shortfall offers to create groups, as many as are missing', () => {
  assert.equal(missingGroups(openingRow()), 2)
  assert.equal(missingGroups(openingRow({ status: 'sobran', difference: -1 })), 0)
  assert.equal(missingGroups(openingRow({ status: 'correcto', difference: 0 })), 0)
  assert.equal(createGroupsLink(openingRow(), 'I/2027', 45),
    '/academic-management?tab=groups&new=1&period=I%2F2027&semester=3&shift=M&count=2&size=45')
})

test('the next group code continues the numbering of its shift', () => {
  assert.equal(nextGroupCode(['M-01', 'M-02', 'T-01'], 'M'), 'M-03')
  assert.equal(nextGroupCode(['M-1', 'M-9'], 'M'), 'M-10')
  assert.equal(nextGroupCode([], 'T'), 'T-01')
  assert.equal(nextGroupCode([], 'Mañana'), 'M-01')
  assert.equal(nextGroupCode(['A-1', 'A-2'], 'A'), 'A-03')
})

const params = (text) => ({ get: (name) => new URLSearchParams(text).get(name) })
const existingGroups = [
  { program_id: 1, academic_period: 'I/2027', semester: 3, shift: 'M', code: 'M-01', active: true },
  { program_id: 1, academic_period: 'I/2027', semester: 4, shift: 'M', code: 'M-05', active: true },
]

test('the groups tab opens its dialog filled in from the link: the only program, the period, semester, shift and size', () => {
  const launch = groupLaunch(params('tab=groups&new=1&period=I/2027&semester=3&shift=M&count=2&size=45'), existingGroups, [{ id: 1, active: true }])
  assert.deepEqual(launch, {
    form: { program_id: '1', academic_period: 'I/2027', semester: '3', shift: 'M', code: 'M-02', expected_size: '45' },
    remaining: 2,
  })
  const two = groupLaunch(params('new=1&period=I/2027&semester=3&shift=M&count=1'), existingGroups, [{ id: 1, active: true }, { id: 2, active: true }])
  assert.equal(two.form.program_id, '')
  assert.equal(two.form.expected_size, '')
  assert.equal(groupLaunch(params('tab=groups'), existingGroups, []), null)
  assert.equal(groupLaunch(params('new=1&period=I/2027&shift=M&count=1'), existingGroups, []), null)
})

test('after a group is saved the dialog moves on to the next code until none is missing', () => {
  const launch = groupLaunch(params('new=1&period=I/2027&semester=3&shift=M&count=2&size=45'), existingGroups, [{ id: 1, active: true }])
  const saved = [...existingGroups, { program_id: 1, academic_period: 'I/2027', semester: 3, shift: 'M', code: 'M-02', active: true }]
  const next = advanceGroupLaunch(launch, saved)
  assert.equal(next.form.code, 'M-03')
  assert.equal(next.remaining, 1)
  assert.equal(advanceGroupLaunch(next, saved), null)
})

// ── M7: conflicts grouped by cause ───────────────────────────────────────────

const cblock = (key, group, semester, patch = {}) => ({
  key, semester, group_code: group, subject_name: 'Anatomía', activity_type: 'theory', start_time: '08:00', end_time: '09:30',
  teacher_ci: 'T1', teacher_name: 'Ana Pérez', classroom_code: 'COB-NUEVO-P3-A22', ...patch,
})
const pair = (a, b, patch = {}) => ({
  kind: 'classroom', severity: 'conflict', weekday: 'lunes', start_time: '08:00', end_time: '09:30', overlap_minutes: 90,
  teacher_ci: null, group_code: null, semester: null, classroom_code: 'COB-NUEVO-P3-A22', keys: [a.key, b.key], blocks: [a, b], ...patch,
})
const roomBlocks = [cblock('a', 'M-1', 5), cblock('b', 'M-3', 6), cblock('c', 'M-1', 7), cblock('d', 'M-4', 8)]
const roomPairs = roomBlocks.flatMap((left, index) => roomBlocks.slice(index + 1).map((right) => pair(left, right)))

test('six pairs of one double-booked room and slot are one cause with its four blocks', () => {
  assert.equal(roomPairs.length, 6)
  const causes = groupClashes(roomPairs)
  assert.equal(causes.length, 1)
  assert.deepEqual([causes[0].kind, causes[0].weekday, causes[0].start_time, causes[0].end_time, causes[0].pairs], ['classroom', 'lunes', '08:00', '09:30', 6])
  assert.deepEqual(causes[0].blocks.map((item) => item.key), ['a', 'b', 'c', 'd'])
  assert.equal(countCauses(roomPairs), 1)
  assert.equal(causeTitle(causes[0]), 'COB-NUEVO-P3-A22 · Lunes 08:00–09:30')
  assert.equal(causeDescription(causes[0]), '4 grupos a la vez: 5.º M-1, 6.º M-3, 7.º M-1, 8.º M-4.')
})

test('different rooms, days, kinds or non-overlapping slots are different causes', () => {
  const other = pair(cblock('x', 'M-1', 1), cblock('y', 'M-2', 1), { classroom_code: 'COB-NUEVO-P3-A23' })
  const tuesday = pair(cblock('p', 'M-1', 1), cblock('q', 'M-2', 1), { weekday: 'martes' })
  const later = pair(cblock('r', 'M-1', 1, { start_time: '10:00', end_time: '11:00' }), cblock('s', 'M-2', 1, { start_time: '10:00', end_time: '11:00' }), { start_time: '10:00', end_time: '11:00' })
  const teacher = pair(cblock('t', 'M-1', 1), cblock('u', 'M-2', 1), { kind: 'teacher', teacher_ci: 'T1', classroom_code: null })
  assert.equal(countCauses([...roomPairs, other, tuesday, later, teacher]), 5)
  assert.equal(countCauses([]), 0)
})

test('a chain of overlapping slots in one room is one cause covering the whole stretch', () => {
  const first = pair(cblock('a', 'M-1', 1), cblock('b', 'M-2', 1), { start_time: '08:00', end_time: '09:00' })
  const second = pair(cblock('b', 'M-2', 1), cblock('c', 'M-3', 1), { start_time: '08:30', end_time: '10:00' })
  const [cause] = groupClashes([second, first])
  assert.deepEqual([cause.start_time, cause.end_time, cause.blocks.length, cause.pairs], ['08:00', '10:00', 3, 2])
})

test('teacher and group causes name the person or group and list their classes', () => {
  const teacher = groupClashes([pair(cblock('a', 'M-1', 1), cblock('b', 'M-2', 1, { subject_name: 'Fisiología' }), { kind: 'teacher', teacher_ci: 'T1', classroom_code: null })])[0]
  assert.equal(causeTitle(teacher), 'Ana Pérez · Lunes 08:00–09:30')
  assert.equal(causeDescription(teacher), '2 clases a la vez: Anatomía (1.º M-1), Fisiología (1.º M-2).')
  const group = groupClashes([pair(cblock('a', 'M-1', 1), cblock('b', 'M-1', 1, { subject_name: 'Fisiología' }), { kind: 'group', group_code: 'M-1', semester: 1, classroom_code: null })])[0]
  assert.equal(causeTitle(group), '1.º M-1 · Lunes 08:00–09:30')
  assert.equal(causeDescription(group), '2 clases a la vez: Anatomía, Fisiología.')
  const split = groupClashes([pair(cblock('a', 'M-1', 1), cblock('b', 'M-1', 1, { activity_type: 'practice' }), { kind: 'split_group', severity: 'warning', group_code: 'M-1', semester: 1, classroom_code: null })])[0]
  assert.equal(causeDescription(split), 'Tiene teoría y práctica de Anatomía a la vez (grupo dividido).')
})

// ── M12: practice attendance, month or range ─────────────────────────────────

test('a range is used only when both ends are given, and then it replaces the month', () => {
  assert.deepEqual(practiceRange('2026-11-02', '2026-11-20'), { start: '2026-11-02', end: '2026-11-20', active: true, incomplete: false })
  assert.deepEqual(practiceRange('', ''), { start: undefined, end: undefined, active: false, incomplete: false })
  assert.deepEqual(practiceRange('2026-11-02', ''), { start: undefined, end: undefined, active: false, incomplete: true })
  assert.deepEqual(practiceRange('', '2026-11-20'), { start: undefined, end: undefined, active: false, incomplete: true })
})

test('the filters say which of month and range is in charge', () => {
  assert.equal(rangeHint(practiceRange('', '')), null)
  assert.equal(rangeHint(practiceRange('2026-11-02', '')), 'Complete Desde y Hasta: el rango reemplaza a Mes y Año y solo se aplica con las dos fechas.')
  assert.equal(rangeHint(practiceRange('2026-11-02', '2026-11-20')), 'Se usa el rango Desde–Hasta; Mes y Año no se aplican.')
})
