import assert from 'node:assert/strict'
import test from 'node:test'

import { SEARCH_PLACEHOLDER, toSearchGroups } from '../src/lib/globalSearch.ts'
import { filterBlocksBySubject } from '../src/lib/scheduleSubjectFilter.ts'

const RESULTS = {
  academic_period: 'II/2026',
  teachers: [{ ci: '7001001', full_name: 'Rosa Quispe', email: null }],
  subjects: [{ subject: 'Anatomía Humana I', semester: 'PRIMERO' }],
  groups: [{ group_code: 'M-1', semester: 1 }, { group_code: 'T-2', semester: null }],
  students: [{ id: 41, full_name: 'Antonio Abreu Da Rocha', document_number: 'I-036323682' }],
  requests: [{ id: 9, full_name: 'Antonio Abreu Da Rocha', document_number: 'I-036323682', status: 'pendiente', term_code: 'I/2027' }],
}
const itemsOf = (groups, name) => groups.find((group) => group.value === name)?.items ?? []

test('the placeholder names everything the search finds', () => {
  assert.equal(SEARCH_PLACEHOLDER, 'Buscar docente, materia, grupo, estudiante o solicitud...')
})

test('every kind of result is a group of the list, in the order the staff look for them', () => {
  assert.deepEqual(toSearchGroups(RESULTS).map((group) => group.value), ['Docentes', 'Estudiantes', 'Solicitudes de rematrícula', 'Materias', 'Grupos'])
})

test('teachers and students open their own record', () => {
  const groups = toSearchGroups(RESULTS)
  assert.equal(itemsOf(groups, 'Docentes')[0].to, '/teachers/7001001')
  assert.equal(itemsOf(groups, 'Estudiantes')[0].to, '/students/41')
  assert.equal(itemsOf(groups, 'Estudiantes')[0].meta, 'I-036323682')
})

test('a re-enrollment request opens its sheet in the inbox', () => {
  const [request] = itemsOf(toSearchGroups(RESULTS), 'Solicitudes de rematrícula')
  assert.equal(request.to, '/reenrollment?request=9')
  assert.equal(request.label, 'Antonio Abreu Da Rocha')
  assert.equal(request.meta, 'Pendiente · I/2027')
})

test('a subject opens the schedules filtered by that subject, in the period the search used', () => {
  const [subject] = itemsOf(toSearchGroups(RESULTS), 'Materias')
  assert.equal(subject.to, '/academic-management?tab=schedules&subject=Anatom%C3%ADa+Humana+I&period=II%2F2026')
})

test('a group opens the schedules of its semester and group; one without a known semester only filters by group', () => {
  const [withSemester, without] = itemsOf(toSearchGroups(RESULTS), 'Grupos')
  assert.equal(withSemester.to, '/academic-management?tab=schedules&semester=1&group=M-1&period=II%2F2026')
  assert.equal(withSemester.meta, '1.º semestre')
  assert.equal(without.to, '/academic-management?tab=schedules&period=II%2F2026')
  assert.equal(without.meta, undefined)
})

test('ids stay unique when a group code repeats in two semesters', () => {
  const groups = toSearchGroups({ ...RESULTS, groups: [{ group_code: 'M-1', semester: 1 }, { group_code: 'M-1', semester: 2 }] })
  const ids = itemsOf(groups, 'Grupos').map((item) => item.id)
  assert.equal(new Set(ids).size, 2)
})

test('an answer from an older server (no students, no requests, no period) still works', () => {
  const groups = toSearchGroups({ teachers: [], subjects: [{ subject: 'Anatomía', semester: '1' }], groups: [{ group_code: 'M-1' }] })
  assert.deepEqual(groups.map((group) => group.value), ['Materias', 'Grupos'])
  assert.equal(itemsOf(groups, 'Materias')[0].to, '/academic-management?tab=schedules&subject=Anatom%C3%ADa')
  assert.equal(itemsOf(groups, 'Grupos')[0].to, '/academic-management?tab=schedules')
})

test('no results at all gives no groups', () => {
  assert.deepEqual(toSearchGroups(null), [])
  assert.deepEqual(toSearchGroups({ teachers: [], subjects: [], groups: [], students: [], requests: [] }), [])
})

const block = (subject_name, group_code = 'M-1') => ({ subject_name, group_code })

test('the schedules opened from a subject result show only that subject', () => {
  const blocks = [block('Anatomía Humana I'), block('Anatomía Humana II'), block('Bioquímica I')]
  assert.deepEqual(filterBlocksBySubject(blocks, 'Anatomía Humana I').map((item) => item.subject_name), ['Anatomía Humana I'])
})

test('the subject filter ignores case and accents, as the catalog names do not always match the designation', () => {
  const blocks = [block('ANATOMIA HUMANA I'), block('Bioquímica I')]
  assert.deepEqual(filterBlocksBySubject(blocks, 'Anatomía Humana I').map((item) => item.subject_name), ['ANATOMIA HUMANA I'])
})

test('when no name is equal the subject filter falls back to names that contain it', () => {
  const blocks = [block('Anatomía Humana I (Teoría)'), block('Bioquímica I')]
  assert.deepEqual(filterBlocksBySubject(blocks, 'Anatomía Humana I').map((item) => item.subject_name), ['Anatomía Humana I (Teoría)'])
})

test('without a subject nothing is filtered', () => {
  const blocks = [block('A'), block('B')]
  assert.equal(filterBlocksBySubject(blocks, ''), blocks)
})
