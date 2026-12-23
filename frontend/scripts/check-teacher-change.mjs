import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'

import {
  NOTE_MAX,
  REASON_OPTIONS,
  UNDO_RULE,
  activeDesignations,
  apiErrorText,
  changeRequestBody,
  checkCounts,
  filterHistory,
  formatBs,
  formatDmy,
  groupBlockers,
  groupWarnings,
  historyCounts,
  historyStatusLabel,
  historySummary,
  impactRows,
  impactTotals,
  consequenceText,
  incomingLoadSummary,
  joinList,
  monthLabel,
  outgoingUntil,
  periodOptions,
  plural,
  reasonError,
  reasonLabel,
  regenerateSentence,
  reviewProblems,
  rowCheck,
  timeRange,
  undoHelp,
  undoText,
  weekdayLabel,
  blockerHints,
  checkKind,
  undoRefusalText,
} from '../src/lib/teacherChangeState.ts'

const root = resolve(import.meta.dirname, '..')
const read = (path) => readFileSync(resolve(root, path), 'utf8')
const partsDir = 'src/components/academic-management/teacher-change'
const wizard = [
  'src/components/academic-management/TeacherChangeSection.tsx',
  ...readdirSync(resolve(root, partsDir)).filter((name) => name.endsWith('.tsx')).map((name) => `${partsDir}/${name}`),
].map(read).join('\n')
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

test('builds the request for one designation or every active one of the teacher, with the reason', () => {
  const form = { period: 'II/2026', effectiveFrom: '2026-05-18', incomingCi: 'T2', outgoingCi: 'T1', designationId: 1, reason: 'renuncia', note: '' }
  assert.deepEqual(changeRequestBody(form), {
    academic_period: 'II/2026', effective_from: '2026-05-18', incoming_teacher_ci: 'T2', scope: 'designation', designation_id: 1, reason: 'renuncia', note: null,
  })
  assert.deepEqual(changeRequestBody({ ...form, designationId: null, note: '  Carta del 24/11.  ' }), {
    academic_period: 'II/2026', effective_from: '2026-05-18', incoming_teacher_ci: 'T2', scope: 'teacher', outgoing_teacher_ci: 'T1', reason: 'renuncia', note: 'Carta del 24/11.',
  })
  assert.equal(changeRequestBody({ ...form, effectiveFrom: '' }), null)
  assert.equal(changeRequestBody({ ...form, incomingCi: '' }), null)
  assert.equal(changeRequestBody({ ...form, reason: '' }), null)
  assert.equal(changeRequestBody({ ...form, reason: 'otro', note: '   ' }), null)
  assert.equal(changeRequestBody({ ...form, reason: 'otro', note: 'x'.repeat(NOTE_MAX + 1) }), null)
  assert.equal(changeRequestBody({ ...form, reason: 'otro', note: 'x'.repeat(NOTE_MAX) })?.note, 'x'.repeat(NOTE_MAX))
})

test('reason is required, the note only with "otro", and the note is at most 500 characters', () => {
  assert.deepEqual(REASON_OPTIONS, [
    { value: 'renuncia', label: 'Renuncia' },
    { value: 'licencia', label: 'Licencia' },
    { value: 'reasignacion', label: 'Reasignación' },
    { value: 'otro', label: 'Otro' },
  ])
  assert.equal(reasonLabel('reasignacion'), 'Reasignación')
  assert.equal(reasonLabel('zzz'), 'zzz')
  assert.equal(reasonError('', ''), 'Elige un motivo para poder aplicar el cambio.')
  assert.equal(reasonError('inventado', ''), 'Elige un motivo para poder aplicar el cambio.')
  assert.equal(reasonError('otro', '  '), 'La nota es obligatoria con «Otro».')
  assert.equal(reasonError('renuncia', ''), null)
  assert.equal(reasonError('otro', 'Choque con otra carrera.'), null)
  assert.equal(reasonError('licencia', 'x'.repeat(NOTE_MAX + 1)), `La nota admite hasta ${NOTE_MAX} caracteres.`)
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
  for (const path of ['/designation-changes/${id}/undo', 'useTeacherChangeHistory', 'useUndoTeacherChange']) assert.ok(hooks.includes(path), path)
  for (const text of ['Docente saliente', 'Docente entrante', 'Fecha del cambio', 'Revisar y aplicar', 'Aplicar cambio', 'Planillas a regenerar']) {
    assert.ok(wizard.includes(text), text)
  }
  assert.match(read('src/pages/AcademicManagementPage.tsx'), /TabsTrigger value="teacher-change">Cambiar docente</)
  assert.match(plannerSource(), /Simular planilla/)
  const types = read('src/api/types.ts')
  for (const name of ['DesignationChangePreview', 'DesignationChangeResult', 'PublicationPayrollSimulation', 'TeacherDesignationSummary', 'DesignationChangeHistoryItem', 'DesignationChangeWarning', 'DesignationChangePublishedBlock', 'DesignationChangeIncomingLoad']) {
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
  assert.doesNotMatch(wizard, /useState\('II\/2026'\)/)
  assert.match(wizard, /<SelectTrigger id="teacher-change-period"/)
  assert.match(wizard, /<Label htmlFor="teacher-change-period">/)
  assert.match(wizard, /useAppSettings\(\)/)
  assert.match(wizard, /useScheduleDrafts\(\)/)
  assert.match(wizard, /<Link to="\/planilla"/)
  assert.match(wizard, /<Link to="\/schedule-planner"/)
  assert.ok(wizard.includes('Ir a Planilla') && wizard.includes('Ir al planificador'))
  assert.match(read('src/components/ui/table.tsx'), /overflow-x-auto/)
  assert.match(wizard, /<Table className="min-w-\[40rem\]">/)
  assert.match(wizard, /groupBlockers\(/)
  assert.match(read('src/components/academic-management/TeacherChangeSection.tsx'), /export \{ ImpactTable \}/)
})

test('rows pair every check state with an icon and a text, not only a color', () => {
  const table = read(`${partsDir}/DesignationsTable.tsx`)
  assert.match(table, /rowCheck\(/)
  assert.match(table, /check\.label/)
  assert.match(table, /OctagonX/)
  assert.match(table, /TriangleAlert/)
  assert.match(table, /CheckCircle2|Check\b/)
  assert.match(table, /useIsMobile\(\)/)
  assert.match(table, /type="radio"/)
  assert.match(table, /Cambiar solo/)
})

test('the review panel is a sheet with two steps, full screen on narrow screens', () => {
  const sheet = read(`${partsDir}/ReviewSheet.tsx`)
  assert.match(sheet, /from '@\/components\/ui\/sheet'/)
  assert.match(sheet, /max-sm:/)
  for (const text of [
    'Revisar cambio', 'Confirmar el cambio', 'Continuar a confirmación', 'Volver a la revisión', 'Designaciones que cambian',
    'Bloques del horario publicado que se reasignan', 'Bloqueos', 'Avisos', 'Carga semanal', 'Planillas a regenerar', 'Impacto en la planilla',
  ]) assert.ok(sheet.includes(text), text)
  assert.match(sheet, /groupWarnings\(/)
  assert.match(sheet, /<IncomingLoadMeter/)
  assert.match(read(`${partsDir}/IncomingLoadMeter.tsx`), /incomingLoadSummary\(/)
})

test('success state and history offer undo with the server reason shown on refusal', () => {
  const applied = read(`${partsDir}/AppliedResult.tsx`)
  const history = read(`${partsDir}/ChangeHistory.tsx`)
  const undo = read(`${partsDir}/UndoChangeDialog.tsx`)
  assert.match(undo, /useUndoTeacherChange\(\)/)
  assert.match(undo, /undoRefusalText\(/)
  assert.ok(undo.includes('¿Deshacer el cambio'))
  assert.match(applied, /<UndoChangeDialog/)
  assert.match(applied, /change_id/)
  assert.match(applied, /undoHelp\(/)
  assert.match(history, /useTeacherChangeHistory\(/)
  assert.match(history, /<UndoChangeDialog/)
  assert.match(history, /undoText\(/)
  assert.match(history, /useIsMobile\(\)/)
})

test('rows take their check state from the preview by designation id', () => {
  const preview = {
    blockers: [
      { code: 'incoming_clash', message: 'Choca con Histología · M-1.', designation_id: 1, dates: [] },
      { code: 'incoming_clash', message: 'Otro choque.', designation_id: 1, dates: [] },
      { code: 'payroll_approved', message: 'Planilla aprobada.', designation_id: null, dates: [] },
    ],
    warnings: [
      { code: 'incoming_unavailable', message: 'Jueves fuera de disponibilidad.', designation_id: 2 },
      { code: 'incoming_overload', message: 'Pasaría de 32 h a 40 h.', designation_id: 2 },
    ],
  }
  assert.deepEqual(rowCheck(1, true, preview), { state: 'blocker', label: 'Bloqueo', kind: 'Choque de horario', message: 'Choca con Histología · M-1.', more: 1 })
  assert.deepEqual(rowCheck(2, true, preview), { state: 'warning', label: 'Aviso', kind: 'Disponibilidad', message: 'Jueves fuera de disponibilidad.', more: 0 })
  assert.deepEqual(rowCheck(3, true, preview), { state: 'clear', label: 'Sin observaciones', kind: null, message: null, more: 0 })
  assert.deepEqual(rowCheck(1, false, preview), { state: 'excluded', label: 'No incluida', kind: null, message: null, more: 0 })
  assert.deepEqual(rowCheck(1, true, null), { state: 'unchecked', label: 'Sin verificar', kind: null, message: null, more: 0 })
  const both = { blockers: preview.blockers, warnings: [{ code: 'incoming_unavailable', message: 'x', designation_id: 1 }] }
  assert.equal(rowCheck(1, true, both).state, 'blocker')
  assert.equal(rowCheck(1, true, both).more, 1)
  assert.equal(rowCheck(9, true, { blockers: [], warnings: [{ code: 'unmatched_published_block', message: 'y', designation_id: null }] }).state, 'clear')
})

test('warnings are grouped by designation, then weekly load, then general', () => {
  const items = [
    { designation_id: 7, subject: 'Anatomia', semester: '1', group_code: 'M-1' },
    { designation_id: 3, subject: 'Fisiologia', semester: '2', group_code: 'T-2' },
  ]
  const warnings = [
    { code: 'unmatched_published_block', message: 'Bloque suelto.', designation_id: null },
    { code: 'incoming_overload', message: 'Pasaría de 32 h a 44 h.', designation_id: 3 },
    { code: 'incoming_unavailable', message: 'Jueves.', designation_id: 3 },
    { code: 'incoming_unavailable', message: 'Lunes.', designation_id: 7 },
  ]
  assert.deepEqual(groupWarnings(warnings, items), [
    { key: '7', title: 'Anatomia · Sem. 1 · M-1', messages: ['Lunes.'] },
    { key: '3', title: 'Fisiologia · Sem. 2 · T-2', messages: ['Jueves.'] },
    { key: 'load', title: 'Carga semanal', messages: ['Pasaría de 32 h a 44 h.'] },
    { key: 'general', title: 'General', messages: ['Bloque suelto.'] },
  ])
  assert.deepEqual(groupWarnings([], items), [])
  assert.deepEqual(checkCounts({ blockers: [{}, {}], warnings: [{}] }), { blockers: 2, warnings: 1 })
})

test('incoming load shows hours before and after against the threshold', () => {
  assert.deepEqual(incomingLoadSummary({ hours_before: 32, hours_after: 40, threshold: 40 }), { before: 32, after: 40, threshold: 40, added: 8, over: false, overBy: 0 })
  assert.deepEqual(incomingLoadSummary({ hours_before: 32, hours_after: 44.5, threshold: 40 }), { before: 32, after: 44.5, threshold: 40, added: 12.5, over: true, overBy: 4.5 })
})

test('review is blocked by server blockers and by a missing reason, warnings only count', () => {
  const clean = { can_apply: true, blockers: [], warnings: [{}, {}] }
  assert.deepEqual(reviewProblems(clean, null), { canApply: true, problems: [], warnings: 2 })
  assert.deepEqual(reviewProblems({ ...clean, can_apply: false, blockers: [{}] }, null), { canApply: false, problems: ['1 bloqueo sin resolver'], warnings: 2 })
  assert.deepEqual(reviewProblems({ ...clean, blockers: [{}, {}], can_apply: false }, 'La nota es obligatoria con «Otro».'), {
    canApply: false, problems: ['2 bloqueos sin resolver', 'La nota es obligatoria con «Otro».'], warnings: 2,
  })
  assert.equal(reviewProblems(clean, 'Elige un motivo para poder aplicar el cambio.').canApply, false)
})

test('history labels, filters and undo text come from the server fields', () => {
  const applied = { id: 4, status: 'applied', can_undo: true, undo_blocked_reason: null, designation_count: 1, block_count: 2 }
  const blocked = { id: 3, status: 'applied', can_undo: false, undo_blocked_reason: 'La planilla de octubre 2026 ya está aprobada.', designation_count: 3, block_count: 0 }
  const reverted = { id: 2, status: 'reverted', can_undo: false, undo_blocked_reason: null, designation_count: 2, block_count: 1 }
  const items = [applied, blocked, reverted]
  assert.equal(historyStatusLabel('applied'), 'Aplicado')
  assert.equal(historyStatusLabel('reverted'), 'Revertido')
  assert.deepEqual(historyCounts(items), { all: 3, applied: 2, reverted: 1 })
  assert.deepEqual(filterHistory(items, 'reverted').map((i) => i.id), [2])
  assert.deepEqual(filterHistory(items, 'applied').map((i) => i.id), [4, 3])
  assert.deepEqual(filterHistory(items, 'all').map((i) => i.id), [4, 3, 2])
  assert.equal(historySummary(applied), '1 designación · 2 bloques')
  assert.equal(historySummary(blocked), '3 designaciones · 0 bloques')
  assert.equal(undoText(applied), UNDO_RULE)
  // The server reason already reads as a full sentence: it is shown as is, never prefixed again.
  assert.equal(undoText({ ...blocked, undo_blocked_reason: 'No se puede deshacer: la planilla de teoría de octubre 2026 ya está aprobada.' }), 'No se puede deshacer: la planilla de teoría de octubre 2026 ya está aprobada.')
  assert.equal(undoText(reverted), 'Ya se revirtió.')
  assert.equal(undoText({ ...reverted, undo_blocked_reason: 'Revertido el 15/10/2026.' }), 'Revertido el 15/10/2026.')
  assert.equal(undoText({ ...blocked, undo_blocked_reason: null }), 'No se puede deshacer.')
  assert.equal(UNDO_RULE, 'Se puede deshacer mientras la planilla del mes no esté aprobada ni su facturación publicada y el entrante no tenga asistencia desde la fecha.')
})

test('dates and plurals use the Bolivian display format', () => {
  assert.equal(formatDmy('2026-12-01'), '01/12/2026')
  assert.equal(formatDmy(null), '--')
  assert.equal(monthLabel('2026-12-01'), 'diciembre 2026')
  assert.equal(monthLabel('2026-01-31'), 'enero 2026')
  assert.equal(plural(1, 'bloque', 'bloques'), '1 bloque')
  assert.equal(plural(0, 'bloque', 'bloques'), '0 bloques')
})

test('published block day and time are shown in Spanish and without seconds', () => {
  assert.equal(weekdayLabel('monday'), 'Lunes')
  assert.equal(weekdayLabel('wednesday'), 'Miércoles')
  assert.equal(weekdayLabel('miercoles'), 'Miércoles')
  assert.equal(weekdayLabel('sabado'), 'Sábado')
  assert.equal(weekdayLabel('otro-dia'), 'otro-dia')
  assert.equal(timeRange('08:00:00', '10:00:00'), '08:00–10:00')
  assert.equal(timeRange('14:30', '16:00'), '14:30–16:00')
})

test('plain-language texts say what changes, for whom and when it can be undone', () => {
  const items = [
    { designation_id: 1, subject: 'Anatomía Humana I', semester: '1', group_code: 'M-1' },
    { designation_id: 2, subject: 'Fisiología I', semester: '3', group_code: 'M-1' },
  ]
  assert.equal(
    consequenceText({ outgoingName: 'Dr. Mamani', incomingName: 'Dra. Fernández', effectiveFrom: '2026-12-01', items }),
    'Desde el 01/12/2026, Dra. Fernández dará Anatomía Humana I · M-1 y Fisiología I · M-1 y cobrará esas horas. Dr. Mamani cobra hasta el 30/11/2026.',
  )
  assert.equal(
    consequenceText({ outgoingName: 'Dr. Mamani', incomingName: 'Dra. Fernández', effectiveFrom: '2026-12-01', items: items.slice(0, 1) }),
    'Desde el 01/12/2026, Dra. Fernández dará Anatomía Humana I · M-1 y cobrará esas horas. Dr. Mamani cobra hasta el 30/11/2026.',
  )
  assert.equal(joinList([]), '')
  assert.equal(joinList(['a']), 'a')
  assert.equal(joinList(['a', 'b', 'c']), 'a, b y c')
  assert.equal(
    undoHelp('Dra. Fernández', '2026-12-01'),
    'Puedes deshacerlo hasta que se apruebe la planilla de diciembre 2026 o se publique su facturación, y mientras Dra. Fernández no tenga asistencia registrada desde el 01/12/2026. Si ya no se puede, vas a ver el motivo.',
  )
})

test('after an undo the admin is told which payrolls to regenerate, or nothing when there are none', () => {
  const item = (planilla, month, year) => ({ planilla, month, year, status: 'generated' })
  assert.equal(regenerateSentence([]), '')
  assert.equal(regenerateSentence([item('regular', 12, 2026)]), 'Regenera la planilla de teoría de diciembre 2026.')
  assert.equal(
    regenerateSentence([item('regular', 12, 2026), item('practice', 1, 2027)]),
    'Regenera la planilla de teoría de diciembre 2026 y la planilla de práctica de enero 2027.',
  )
  assert.equal(
    regenerateSentence([item('regular', 11, 2026), item('regular', 12, 2026), item('practice', 12, 2026)]),
    'Regenera la planilla de teoría de noviembre 2026, la planilla de teoría de diciembre 2026 y la planilla de práctica de diciembre 2026.',
  )
  const dialog = read(`${partsDir}/UndoChangeDialog.tsx`)
  const applied = read(`${partsDir}/AppliedResult.tsx`)
  assert.match(dialog, /regenerateSentence\(/)
  assert.match(applied, /regenerateSentence\(/)
  assert.ok(!dialog.includes('Después regenera las planillas afectadas'))
  assert.ok(!applied.includes('Regenera las planillas afectadas'))
})

test('screens speak plainly: no internal codes or ids reach the user', () => {
  for (const code of ['incoming_clash', 'incoming_unavailable', 'incoming_overload', 'future_publication', 'unmatched_published_block', 'change_id', 'designation_id']) {
    const shown = [...wizard.matchAll(/>[^<>{}]*</g)].map((match) => match[0]).join(' ')
    assert.ok(!shown.includes(code), code)
  }
  assert.match(read(`${partsDir}/AppliedResult.tsx`), /undoHelp\(/)
  assert.match(read(`${partsDir}/ReviewSheet.tsx`), /consequenceText\(/)
  assert.match(read(`${partsDir}/ReviewSheet.tsx`), /undoHelp\(/)
  assert.match(read(`${partsDir}/DesignationsTable.tsx`), /Qué hacer/)
})

test('error text also reads a message and blockers sent without the detail wrapper (undo 409)', () => {
  const error = (data) => ({ response: { data } })
  assert.equal(
    apiErrorText(error({ message: 'No se puede deshacer.', blockers: [{ code: 'payroll_approved', message: 'Planilla aprobada.' }] }), 'x'),
    'No se puede deshacer. Planilla aprobada.',
  )
  assert.equal(apiErrorText(error({ message: 'Solo el mensaje.' }), 'x'), 'Solo el mensaje.')
  assert.equal(apiErrorText(error({}), 'Fallback.'), 'Fallback.')
})

test('blocker advice depends on what blocks the change, said once per kind', () => {
  const b = (code) => ({ code, message: 'x', designation_id: null, dates: [] })
  assert.deepEqual(blockerHints([b('incoming_clash'), b('incoming_clash')]), [
    'Elige «Solo una» para dejar afuera la designación que choca, o libera ese horario del docente entrante en el Planificador.',
  ])
  assert.deepEqual(blockerHints([b('payroll_approved'), b('billing_published')]), [
    'Elige una fecha de cambio posterior al último mes con planilla aprobada o facturación publicada.',
  ])
  assert.deepEqual(blockerHints([b('future_publication')]), [
    'Hay un horario publicado que empieza después de esa fecha: revísalo en el Planificador o elige una fecha posterior a su inicio.',
  ])
  assert.deepEqual(blockerHints([b('outgoing_attendance_after_change')]), [
    'Elige como fecha del cambio el día siguiente a la última clase que dio el docente saliente.',
  ])
  assert.deepEqual(blockerHints([b('same_teacher')]), ['Elige un docente entrante distinto del saliente.'])
  assert.deepEqual(blockerHints([b('something_new')]), ['Revisa el motivo de cada bloqueo y corrige los datos del cambio.'])
  assert.deepEqual(blockerHints([]), [])
})

test('every check code has a plain-language name', () => {
  for (const code of ['incoming_clash', 'incoming_unavailable', 'incoming_overload', 'future_publication', 'unmatched_published_block',
    'published_schedule_source', 'before_assignment_start', 'before_contract_start', 'after_contract_end', 'incoming_has_designation',
    'outgoing_attendance_after_change', 'payroll_approved', 'billing_published', 'same_teacher']) {
    assert.notEqual(checkKind(code), 'Observación', code)
  }
  assert.equal(checkKind('payroll_approved'), 'Planilla aprobada')
})

test('an undo refusal shows only the reasons, without repeating the title', () => {
  const error = { response: { data: { detail: { message: 'El cambio de docente no se puede deshacer.', blockers: [
    { code: 'payroll_approved', message: 'No se puede deshacer: la planilla de teoría de abril 2027 ya está aprobada.' },
  ] } } } }
  assert.equal(undoRefusalText(error, 'x'), 'No se puede deshacer: la planilla de teoría de abril 2027 ya está aprobada.')
  assert.equal(undoRefusalText({ response: { data: { detail: 'Otro error.' } } }, 'x'), 'Otro error.')
  assert.equal(undoRefusalText(new Error('net'), 'No se pudo deshacer el cambio.'), 'No se pudo deshacer el cambio.')
  const sheet = read('src/components/academic-management/teacher-change/ReviewSheet.tsx')
  assert.match(sheet, /blockerHints\(/)
  assert.doesNotMatch(sheet, /liberá el bloque en el Planificador/)
  assert.match(read('src/components/academic-management/teacher-change/UndoChangeDialog.tsx'), /undoRefusalText\(/)
})
