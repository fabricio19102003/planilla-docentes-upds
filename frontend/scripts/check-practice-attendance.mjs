import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import {
  PRACTICE_STATUS_CONFIG,
  defaultPracticeDay,
  practiceRateBadge,
  practiceTotals,
} from '../src/lib/practiceAttendanceState.ts'

const root = resolve(import.meta.dirname, '..')
const read = (path) => readFileSync(resolve(root, path), 'utf8')

const summary = (overrides = {}) => ({
  teacher_ci: '1', teacher_name: 'Ana', total_scheduled: 4, total_attended: 1, total_absent: 1, total_late: 1,
  total_justified: 0, total_pending: 1, total_hours_scheduled: 8, total_hours_attended: 4, attendance_rate: 66.7,
  ...overrides,
})

test('pending is a neutral state: no tint, its own label, never the red of an absence', () => {
  assert.equal(PRACTICE_STATUS_CONFIG.pending.label, 'PENDIENTE')
  assert.equal(PRACTICE_STATUS_CONFIG.pending.tone, 'neutral')
  assert.equal(PRACTICE_STATUS_CONFIG.pending.rowTint, '')
  assert.equal(PRACTICE_STATUS_CONFIG.absent.tone, 'destructive')
  assert.deepEqual(Object.keys(PRACTICE_STATUS_CONFIG).sort(), ['absent', 'attended', 'justified', 'late', 'pending'])
})

test('totals count pending apart and rate only what was recorded', () => {
  const totals = practiceTotals([summary(), summary({ teacher_ci: '2', total_scheduled: 2, total_attended: 2, total_absent: 0, total_late: 0, total_pending: 0 })])
  assert.deepEqual(totals, { scheduled: 6, attended: 4, absent: 1, pending: 1, recorded: 5, rate: 80 })
})

test('totals of an old payload without total_pending keep the previous numbers', () => {
  const legacy = summary({ total_pending: undefined })
  assert.deepEqual(practiceTotals([legacy]), { scheduled: 4, attended: 2, absent: 1, pending: 0, recorded: 4, rate: 50 })
  assert.deepEqual(practiceTotals(undefined), { scheduled: 0, attended: 0, absent: 0, pending: 0, recorded: 0, rate: 0 })
})

test('everything pending reads as not recorded, not as 0 %', () => {
  const all = summary({ total_scheduled: 3, total_attended: 0, total_absent: 0, total_late: 0, total_pending: 3, attendance_rate: 0 })
  assert.deepEqual(practiceTotals([all]), { scheduled: 3, attended: 0, absent: 0, pending: 3, recorded: 0, rate: 0 })
  assert.deepEqual(practiceRateBadge(all), { label: 'Sin registrar', tone: 'neutral' })
})

test('the rate badge keeps its previous thresholds when something was recorded', () => {
  assert.deepEqual(practiceRateBadge(summary({ attendance_rate: 90 })), { label: '90%', tone: 'success' })
  assert.deepEqual(practiceRateBadge(summary({ attendance_rate: 60 })), { label: '60%', tone: 'warning' })
  assert.deepEqual(practiceRateBadge(summary({ attendance_rate: 10, total_pending: 0 })), { label: '10%', tone: 'destructive' })
})

test('the day panel opens on the last day with classes up to today', () => {
  const dates = ['2026-11-03', '2026-11-10', '2026-11-03', '2026-11-17', '2026-11-24']
  assert.equal(defaultPracticeDay(dates, '2026-11-18'), '2026-11-17')
  assert.equal(defaultPracticeDay(dates, '2026-11-17'), '2026-11-17')
  assert.equal(defaultPracticeDay(dates, '2026-12-30'), '2026-11-24')
  assert.equal(defaultPracticeDay(dates, '2026-10-01'), '2026-11-03')
  assert.equal(defaultPracticeDay([], '2026-11-18'), '')
})

test('the page shows the pending card, a visible bulk bar and a way back to the whole month', () => {
  const page = read('src/pages/PracticeAttendancePage.tsx')
  const hooks = read('src/api/hooks/usePracticeAttendance.ts')
  assert.match(hooks, /status: 'attended' \| 'absent' \| 'late' \| 'justified' \| 'pending'/)
  assert.match(hooks, /total_pending\?: number/)
  assert.match(page, /title="Pendientes"/)
  assert.match(page, /Ver mes completo/)
  assert.match(page, /PRACTICE_STATUS_CONFIG/)
  assert.doesNotMatch(page, /\bconfirm\(/)
})
