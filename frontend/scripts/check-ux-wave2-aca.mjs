import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildingOptions,
  filterRoomsByBuilding,
  groupRoomsByBuilding,
  roomHeading,
} from '../src/lib/classroomReservationsGrid.ts'
import { nextBookableDate } from '../src/lib/classroomReservationDay.ts'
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
