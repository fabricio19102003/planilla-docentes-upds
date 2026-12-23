import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ACTIVITY_SHORTCUTS,
  DEFAULT_HIDDEN_CATEGORIES,
  activityLogFilters,
} from '../src/lib/activityLog.ts'
import { ACTIVITY_CATEGORY_LABELS } from '../src/lib/displayFormat.ts'
import { blockedReason, blockedReasons } from '../src/lib/designationListView.ts'

const blank = { ci: '', category: '', startDate: '', endDate: '', showStudentPortal: false }

test('FIN H23: the activity log hides the student portal noise unless it is asked for', () => {
  assert.deepEqual(DEFAULT_HIDDEN_CATEGORIES, ['student_portal'])
  assert.deepEqual(activityLogFilters(blank), { page: 1, per_page: 50, exclude_category: ['student_portal'] })
  assert.deepEqual(activityLogFilters({ ...blank, showStudentPortal: true }), { page: 1, per_page: 50 })
})

test('FIN H23: choosing a category, including the student portal one, never hides it', () => {
  assert.deepEqual(activityLogFilters({ ...blank, category: 'planilla' }), { page: 1, per_page: 50, category: 'planilla' })
  assert.deepEqual(activityLogFilters({ ...blank, category: 'student_portal' }), { page: 1, per_page: 50, category: 'student_portal' })
})

test('FIN H23: the other filters travel with the exclusion and empty ones are left out', () => {
  assert.deepEqual(
    activityLogFilters({ ...blank, ci: '123', startDate: '2026-12-01', endDate: '2026-12-20' }),
    { page: 1, per_page: 50, user_ci: '123', start_date: '2026-12-01', end_date: '2026-12-20', exclude_category: ['student_portal'] },
  )
})

test('FIN H23: the shortcuts cover payroll, contracts and settings, each a real category with a label', () => {
  assert.deepEqual(ACTIVITY_SHORTCUTS.map((shortcut) => shortcut.label), ['Planilla', 'Contratos', 'Configuración'])
  assert.deepEqual(ACTIVITY_SHORTCUTS.map((shortcut) => shortcut.category), ['planilla', 'contracts', 'settings'])
  for (const shortcut of ACTIVITY_SHORTCUTS) assert.equal(ACTIVITY_CATEGORY_LABELS[shortcut.category], shortcut.label)
  assert.equal(ACTIVITY_CATEGORY_LABELS.student_portal, 'Portal estudiantil')
})

const allowed = { allowed: true, reason: null }
const item = (finalize, remove) => ({ actions: { edit: allowed, edit_dates: allowed, finalize, delete: remove } })

test('FIN H25: every blocked action of a designation gives its reason, delete included', () => {
  const used = item(allowed, { allowed: false, reason: 'Tiene asistencia registrada; usa Finalizar.' })
  assert.deepEqual(blockedReasons(used), ['Tiene asistencia registrada; usa Finalizar.'])
  const finished = item(
    { allowed: false, reason: 'La designación ya está finalizada.' },
    { allowed: false, reason: 'Tiene asistencia registrada; usa Finalizar.' },
  )
  assert.deepEqual(blockedReasons(finished), ['La designación ya está finalizada.', 'Tiene asistencia registrada; usa Finalizar.'])
  assert.deepEqual(blockedReasons(item(allowed, allowed)), [])
})

test('FIN H25: the finalize reason helper keeps answering as before', () => {
  assert.equal(blockedReason(item(allowed, allowed)), null)
  assert.equal(blockedReason(item({ allowed: false, reason: 'Ya finalizada.' }, allowed)), 'Ya finalizada.')
})
