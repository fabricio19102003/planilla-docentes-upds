import assert from 'node:assert/strict'
import test from 'node:test'

import { courseStatus, isValidTerm, termLabel } from '../src/lib/intensiveCoursesState.ts'
import { staffCourseStatus } from '../src/lib/intensiveCourses.ts'

test('terms follow VER/YYYY or INV/YYYY and have a Spanish label', () => {
  assert.equal(isValidTerm('VER/2027'), true)
  assert.equal(isValidTerm('INV/2026'), true)
  for (const bad of ['', 'I/2027', 'ver/2027', 'VER/27', 'VER-2027', 'VER/20277', ' VER/2027']) assert.equal(isValidTerm(bad), false, bad)
  assert.equal(termLabel('VER/2027'), 'Verano 2027')
  assert.equal(termLabel('INV/2026'), 'Invierno 2026')
  assert.equal(termLabel('I/2027'), 'I/2027')
})

test('course status separates closed, scheduled, open and expired enrollment', () => {
  const base = { status: 'open', is_enrollment_open: true, enrollment_starts_on: '2027-01-10' }
  assert.deepEqual(courseStatus(base, '2027-01-15'), { label: 'Inscripción abierta', variant: 'success' })
  assert.deepEqual(courseStatus({ ...base, is_enrollment_open: false }, '2027-01-05'), { label: 'Programado', variant: 'info' })
  assert.deepEqual(courseStatus({ ...base, is_enrollment_open: false }, '2027-01-25'), { label: 'Inscripción vencida', variant: 'warning' })
  assert.deepEqual(courseStatus({ ...base, status: 'closed', is_enrollment_open: false }, '2027-01-15'), { label: 'Cerrado', variant: 'outline' })
})

test('the staff status keeps the previous states', () => {
  const base = { status: 'open', is_enrollment_open: true, enrollment_starts_on: '2027-01-10' }
  assert.deepEqual(staffCourseStatus(base, '2027-01-15'), courseStatus(base, '2027-01-15'))
  assert.deepEqual(staffCourseStatus({ ...base, is_enrollment_open: false }, '2027-01-05'), { label: 'Programado', variant: 'info' })
  assert.deepEqual(staffCourseStatus({ ...base, status: 'closed' }, '2027-01-15'), { label: 'Cerrado', variant: 'outline' })
})
