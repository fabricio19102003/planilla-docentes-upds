import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildingOptions,
  filterRoomsByBuilding,
  groupRoomsByBuilding,
  roomHeading,
} from '../src/lib/classroomReservationsGrid.ts'
import { nextBookableDate } from '../src/lib/classroomReservationDay.ts'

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
