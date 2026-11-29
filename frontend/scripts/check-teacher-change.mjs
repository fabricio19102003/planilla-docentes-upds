import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'

import {
  activeDesignations,
  apiErrorText,
  changeRequestBody,
  formatBs,
  groupBlockers,
  impactRows,
  impactTotals,
  outgoingUntil,
  periodOptions,
} from '../src/lib/teacherChangeState.ts'

const root = resolve(import.meta.dirname, '..')
const read = (path) => readFileSync(resolve(root, path), 'utf8')
// The planner page is split into components: assertions on markup read the page and the whole folder.
const sourcesIn = (dir) => readdirSync(resolve(root, dir), { withFileTypes: true }).flatMap((entry) => (
  entry.isDirectory() ? sourcesIn(join(dir, entry.name)) : /\.tsx?$/.test(entry.name) ? [join(dir, entry.name)] : []
))
const plannerSource = () => ['src/pages/SchedulePlannerPage.tsx', ...sourcesIn('src/components/schedule-planner')].map(read).join('\n')

const designations = [
  { id: 1, teacher_ci: 'T1', subject: 'Anatomia', semester: '1', group_code: 'M-1', designation_type: 'regular', monthly_hours: 8, weekly_hours: 2, schedule_raw: null, contract_start_date: null, contract_end_date: null },
  { id: 2, teacher_ci: 'T1', subject: 'Ended', semester: '1', group_code: 'M-1', designation_type: 'regular', monthly_hours: 8, weekly_hours: 2, schedule_raw: null, contract_start_date: null, contract_end_date: '2026-04-30' },
  { id: 3, teacher_ci: 'T1', subject: 'Late', semester: '1', group_code: 'M-2', designation_type: 'practice', monthly_hours: 4, weekly_hours: 1, schedule_raw: null, contract_start_date: '2026-06-01', contract_end_date: null },
]

test('only designations still running on the change date can be changed', () => {
  assert.deepEqual(activeDesignations(designations, '2026-05-18').map((d) => d.id), [1, 3])
  assert.deepEqual(activeDesignations(designations, '2026-04-30').map((d) => d.id), [1, 2, 3])
})

test('builds the request for one designation or every active one of the teacher', () => {
  assert.deepEqual(
    changeRequestBody({ period: 'II/2026', effectiveFrom: '2026-05-18', incomingCi: 'T2', outgoingCi: 'T1', designationId: 1 }),
    { academic_period: 'II/2026', effective_from: '2026-05-18', incoming_teacher_ci: 'T2', scope: 'designation', designation_id: 1 },
  )
  assert.deepEqual(
    changeRequestBody({ period: 'II/2026', effectiveFrom: '2026-05-18', incomingCi: 'T2', outgoingCi: 'T1', designationId: null }),
    { academic_period: 'II/2026', effective_from: '2026-05-18', incoming_teacher_ci: 'T2', scope: 'teacher', outgoing_teacher_ci: 'T1' },
  )
  assert.equal(changeRequestBody({ period: 'II/2026', effectiveFrom: '', incomingCi: 'T2', outgoingCi: 'T1', designationId: 1 }), null)
  assert.equal(changeRequestBody({ period: 'II/2026', effectiveFrom: '2026-05-18', incomingCi: '', outgoingCi: 'T1', designationId: 1 }), null)
})

test('explains the outgoing end date', () => {
  assert.equal(outgoingUntil('2026-05-18'), '2026-05-17')
  assert.equal(outgoingUntil('2026-03-01'), '2026-02-28')
})

test('impact rows carry the Bs difference and totals', () => {
  const teachers = [
    { teacher_ci: 'T1', teacher_name: 'Uno', activity: 'theory', hours_before: 8, hours_after: 4, amount_before: 560, amount_after: 280 },
    { teacher_ci: 'T2', teacher_name: 'Dos', activity: 'theory', hours_before: 0, hours_after: 4, amount_before: 0, amount_after: 280 },
  ]
  assert.deepEqual(impactRows(teachers).map((row) => [row.teacher_ci, row.hours_delta, row.amount_delta]), [
    ['T1', -4, -280], ['T2', 4, 280],
  ])
  assert.deepEqual(impactTotals(teachers), { before: 560, after: 560, delta: 0 })
  assert.equal(formatBs(1234.5), 'Bs 1.234,50')
  assert.equal(formatBs(-280), '-Bs 280,00')
})

test('wires the wizard, hooks, simulator and tab', () => {
  const hooks = read('src/api/hooks/useTeacherChange.ts')
  for (const path of ['/designation-changes/preview', '/designation-changes/apply', '/designation-changes/designations', '/payroll-simulation']) {
    assert.match(hooks, new RegExp(path.replace(/[/-]/g, '\\$&')))
  }
  const wizard = read('src/components/academic-management/TeacherChangeSection.tsx')
  for (const text of ['Docente saliente', 'Docente entrante', 'Fecha del cambio', 'Vista previa', 'Aplicar cambio', 'Planillas para regenerar']) {
    assert.ok(wizard.includes(text), text)
  }
  assert.match(read('src/pages/AcademicManagementPage.tsx'), /TabsTrigger value="teacher-change">Cambiar docente</)
  assert.match(plannerSource(), /Simular planilla/)
  const types = read('src/api/types.ts')
  for (const name of ['DesignationChangePreview', 'DesignationChangeResult', 'PublicationPayrollSimulation', 'TeacherDesignationSummary']) {
    assert.match(types, new RegExp(`interface ${name}`))
  }
})

test('error text shows the server reason and every blocker', () => {
  const error = (detail) => ({ response: { data: { detail } } })
  assert.equal(apiErrorText(error('Solo se puede simular un borrador editable.'), 'x'), 'Solo se puede simular un borrador editable.')
  assert.equal(
    apiErrorText(error({ message: 'El cambio de docente no se puede aplicar.', blockers: [{ message: 'A.' }, { message: 'B.' }] }), 'x'),
    'El cambio de docente no se puede aplicar. A. B.',
  )
  assert.equal(apiErrorText(new Error('network'), 'No se pudo.'), 'No se pudo.')
  const planner = plannerSource()
  assert.match(planner, /apiErrorText\(simulatePayroll\.error/)
})

test('period options list the active period first, then draft periods newest first', () => {
  assert.deepEqual(periodOptions('II/2026', ['I/2026', 'II/2026', '', 'I/2027', 'I/2026']), ['II/2026', 'I/2027', 'I/2026'])
  assert.deepEqual(periodOptions(undefined, ['I/2026', 'II/2026', 'II/2025']), ['II/2026', 'I/2026', 'II/2025'])
  assert.deepEqual(periodOptions('I/2026', ['Verano', 'II/2026', 'Invierno']), ['I/2026', 'II/2026', 'Invierno', 'Verano'])
  assert.deepEqual(periodOptions('', []), [])
})

test('blockers are grouped by designation in item order with a final General group', () => {
  const items = [
    { designation_id: 7, subject: 'Anatomia', semester: '1', group_code: 'M-1' },
    { designation_id: 3, subject: 'Fisiologia', semester: '2', group_code: 'T-2' },
  ]
  const blockers = [
    { code: 'a', message: 'Payroll cerrada.', designation_id: null, dates: [] },
    { code: 'b', message: 'Choque 1.', designation_id: 3, dates: [] },
    { code: 'c', message: 'Choque 2.', designation_id: 7, dates: [] },
    { code: 'd', message: 'Choque 3.', designation_id: 3, dates: [] },
    { code: 'e', message: 'Desconocida.', designation_id: 99, dates: [] },
  ]
  assert.deepEqual(groupBlockers(blockers, items), [
    { key: '7', title: 'Anatomia · Sem. 1 · M-1', messages: ['Choque 2.'] },
    { key: '3', title: 'Fisiologia · Sem. 2 · T-2', messages: ['Choque 1.', 'Choque 3.'] },
    { key: '99', title: 'Designación #99', messages: ['Desconocida.'] },
    { key: 'general', title: 'General', messages: ['Payroll cerrada.'] },
  ])
  assert.deepEqual(groupBlockers([], items), [])
})

test('wizard picks the period from a list, links follow-ups and scrolls the impact table', () => {
  const wizard = read('src/components/academic-management/TeacherChangeSection.tsx')
  assert.doesNotMatch(wizard, /useState\('II\/2026'\)/)
  assert.match(wizard, /<select\s+id="teacher-change-period"/)
  assert.match(wizard, /useAppSettings\(\)/)
  assert.match(wizard, /useScheduleDrafts\(\)/)
  assert.match(wizard, /<Link to="\/planilla"/)
  assert.match(wizard, /<Link to="\/schedule-planner"/)
  assert.ok(wizard.includes('Ir a Planilla') && wizard.includes('Ir al planificador'))
  assert.match(read('src/components/ui/table.tsx'), /overflow-x-auto/)
  assert.match(wizard, /<Table className="min-w-\[40rem\]">/)
  assert.match(wizard, /groupBlockers\(/)
})
