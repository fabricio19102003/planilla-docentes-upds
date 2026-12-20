import assert from 'node:assert/strict'
import test from 'node:test'

import { pageOf } from '../src/lib/paging.ts'
import {
  DEFAULT_TEACHER_SORT,
  nextTeacherSort,
  sortTeachers,
  teacherNet,
  teacherRowsTotal,
} from '../src/lib/planillaTeacherRows.ts'

const teacher = (name, hours, payment, extra = {}) => ({ teacher_name: name, total_payable_hours: hours, total_payment: payment, ...extra })

const LIST = [
  teacher('Beto', 40, 500),
  teacher('álvaro', 30, 900),
  teacher('Carla', 50, 700, { has_retention: true, final_payment: 610 }),
  teacher('Diego', 30, 900),
]

test('the net is the payment after the retention only when the teacher has one', () => {
  assert.equal(teacherNet(LIST[0]), 500)
  assert.equal(teacherNet(LIST[2]), 610)
  assert.equal(teacherNet(teacher('X', 1, 80, { has_retention: true })), 80)
  assert.equal(teacherNet(teacher('X', 1, 80, { has_retention: false, final_payment: 10 })), 80)
})

test('the default order is the one the planilla always had: highest amount first, ties by name', () => {
  assert.deepEqual(DEFAULT_TEACHER_SORT, { key: 'amount', direction: 'desc' })
  assert.deepEqual(sortTeachers(LIST, DEFAULT_TEACHER_SORT).map((t) => t.teacher_name), ['álvaro', 'Diego', 'Carla', 'Beto'])
  assert.deepEqual(sortTeachers(LIST, { key: 'amount', direction: 'asc' }).map((t) => t.teacher_name), ['Beto', 'Carla', 'álvaro', 'Diego'])
})

test('names sort without caring about accents or case, in both directions', () => {
  assert.deepEqual(sortTeachers(LIST, { key: 'name', direction: 'asc' }).map((t) => t.teacher_name), ['álvaro', 'Beto', 'Carla', 'Diego'])
  assert.deepEqual(sortTeachers(LIST, { key: 'name', direction: 'desc' }).map((t) => t.teacher_name), ['Diego', 'Carla', 'Beto', 'álvaro'])
})

test('hours sort by payable hours and keep the input untouched', () => {
  const copy = [...LIST]
  assert.deepEqual(sortTeachers(LIST, { key: 'hours', direction: 'desc' }).map((t) => t.teacher_name), ['Carla', 'Beto', 'álvaro', 'Diego'])
  assert.deepEqual(sortTeachers(LIST, { key: 'hours', direction: 'asc' }).map((t) => t.teacher_name), ['álvaro', 'Diego', 'Beto', 'Carla'])
  assert.deepEqual(LIST, copy)
})

test('a click flips the sorted column and a new column starts in its natural direction', () => {
  assert.deepEqual(nextTeacherSort({ key: 'amount', direction: 'desc' }, 'amount'), { key: 'amount', direction: 'asc' })
  assert.deepEqual(nextTeacherSort({ key: 'amount', direction: 'asc' }, 'amount'), { key: 'amount', direction: 'desc' })
  assert.deepEqual(nextTeacherSort({ key: 'amount', direction: 'desc' }, 'name'), { key: 'name', direction: 'asc' })
  assert.deepEqual(nextTeacherSort({ key: 'name', direction: 'asc' }, 'hours'), { key: 'hours', direction: 'desc' })
})

test('the total row adds teachers, payable hours and what is paid, to the cent', () => {
  assert.deepEqual(teacherRowsTotal(LIST), { teachers: 4, hours: 150, net: 2910 })
  assert.deepEqual(teacherRowsTotal([teacher('A', 1, 0.1), teacher('B', 1, 0.2)]), { teachers: 2, hours: 2, net: 0.3 })
  assert.deepEqual(teacherRowsTotal([]), { teachers: 0, hours: 0, net: 0 })
})

test('a page slices the list and clamps the page it was asked for', () => {
  const list = Array.from({ length: 60 }, (_, index) => index + 1)
  assert.deepEqual(pageOf(list, 1, 25), { items: list.slice(0, 25), page: 1, totalPages: 3, total: 60 })
  assert.equal(pageOf(list, 3, 25).items.length, 10)
  assert.equal(pageOf(list, 9, 25).page, 3)
  assert.equal(pageOf(list, 0, 25).page, 1)
  assert.equal(pageOf(list, Number.NaN, 25).page, 1)
  assert.deepEqual(pageOf([], 4, 25), { items: [], page: 1, totalPages: 1, total: 0 })
})
