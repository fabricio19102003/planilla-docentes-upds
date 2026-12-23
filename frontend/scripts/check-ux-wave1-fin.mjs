import assert from 'node:assert/strict'
import test from 'node:test'

import { describeApiError, describeBlobApiError, detailMessage } from '../src/lib/apiError.ts'

const responseWith = (detail) => ({ response: { data: { detail } } })

test('detailMessage renders the three shapes of a FastAPI detail as plain text', () => {
  assert.equal(detailMessage('Archivo de planilla no encontrado'), 'Archivo de planilla no encontrado')
  assert.equal(
    detailMessage([{ msg: 'Value error, El período no es válido' }, { msg: 'Otro motivo' }]),
    'El período no es válido · Otro motivo',
  )
  assert.equal(
    detailMessage({ code: 'payment_override_reason_missing', message: 'Cada ajuste manual necesita un motivo.', sample: ['a'] }),
    'Cada ajuste manual necesita un motivo.',
  )
  assert.equal(
    detailMessage({ message: 'Revisa los datos de la designación.', errors: ['El docente está dado de baja.'] }),
    'Revisa los datos de la designación. El docente está dado de baja.',
  )
})

test('detailMessage is null when the server gave no usable reason', () => {
  for (const detail of [undefined, null, '', '   ', [], [{}], {}, { code: 'x' }, 42]) {
    assert.equal(detailMessage(detail), null)
  }
})

test('describeApiError falls back when the response has no detail', () => {
  assert.equal(describeApiError(responseWith('Docente no encontrado'), 'No se pudo.'), 'Docente no encontrado')
  assert.equal(describeApiError(new Error('Network Error'), 'No se pudo.'), 'No se pudo.')
  assert.equal(describeApiError({ response: { data: {} } }, 'No se pudo.'), 'No se pudo.')
})

test('describeBlobApiError reads the reason of a failed download from the Blob body', async () => {
  const blob = new Blob([JSON.stringify({ detail: 'Archivo de planilla no encontrado' })], { type: 'application/json' })
  assert.equal(await describeBlobApiError({ response: { data: blob } }, 'No se pudo descargar.'), 'Archivo de planilla no encontrado')
})

test('describeBlobApiError falls back on a Blob that is not JSON and keeps plain errors working', async () => {
  const html = new Blob(['<html>502</html>'], { type: 'text/html' })
  assert.equal(await describeBlobApiError({ response: { data: html } }, 'No se pudo descargar.'), 'No se pudo descargar.')
  assert.equal(await describeBlobApiError(responseWith('Sin permiso'), 'No se pudo descargar.'), 'Sin permiso')
  assert.equal(await describeBlobApiError(new Error('Network Error'), 'No se pudo descargar.'), 'No se pudo descargar.')
})

// ── S1: baja and permanent deletion of teachers ─────────────────────────────────────────────────
import {
  TEACHER_STATUS_OPTIONS,
  buildBajaSummary,
  buildDeleteSummary,
  deletionConfirmed,
  describeBlockedDeletions,
  summarizeNames,
} from '../src/lib/teacherLifecycle.ts'

const teachers = [
  { ci: '1', full_name: 'ANA PEREZ' },
  { ci: '2', full_name: 'BRUNO ROJAS' },
  { ci: '3', full_name: 'CARLA SOLIZ' },
]

test('the status filter offers Activos, De baja and Todos, starting with Activos', () => {
  assert.deepEqual(TEACHER_STATUS_OPTIONS.map((option) => [option.value, option.label]), [
    ['active', 'Activos'],
    ['inactive', 'De baja'],
    ['all', 'Todos'],
  ])
})

test('summarizeNames lists every name up to the limit and counts the rest', () => {
  assert.deepEqual(summarizeNames(teachers, 5), { shown: ['ANA PEREZ', 'BRUNO ROJAS', 'CARLA SOLIZ'], hidden: 0 })
  assert.deepEqual(summarizeNames(teachers, 2), { shown: ['ANA PEREZ', 'BRUNO ROJAS'], hidden: 1 })
})

test('the permanent deletion needs the exact number of selected teachers typed in', () => {
  assert.equal(deletionConfirmed('3', 3), true)
  assert.equal(deletionConfirmed(' 3 ', 3), true)
  for (const typed of ['', '2', '30', 'tres', '3.0', '03']) assert.equal(deletionConfirmed(typed, 3), false)
  assert.equal(deletionConfirmed('0', 0), false)
})

test('the delete summary is destructive, names the teachers and says what is kept', () => {
  const summary = buildDeleteSummary(teachers)
  assert.equal(summary.tone, 'destructive')
  assert.equal(summary.title, 'Eliminar definitivamente 3 docentes')
  assert.equal(summary.confirmLabel, 'Eliminar definitivamente')
  assert.deepEqual(summary.rows, [{ label: 'Docentes seleccionados', value: '3' }])
  assert.deepEqual(summary.names, ['ANA PEREZ', 'BRUNO ROJAS', 'CARLA SOLIZ'])
  assert.match(summary.warning, /sin designaciones, contratos, asistencia ni pagos/)
  assert.match(summary.warning, /dar de baja/)
  assert.equal(summary.consequence, 'No se puede deshacer.')
  assert.equal(buildDeleteSummary(teachers.slice(0, 1)).title, 'Eliminar definitivamente 1 docente')
})

test('the baja summary is reversible and not destructive', () => {
  const summary = buildBajaSummary(teachers.slice(0, 2), true)
  assert.equal(summary.tone, 'default')
  assert.equal(summary.title, 'Dar de baja a 2 docentes')
  assert.equal(summary.confirmLabel, 'Dar de baja')
  assert.match(summary.consequence, /Puedes reactivarlos/)
  assert.match(summary.consequence, /designaciones, contratos, asistencia y pagos/)
  const back = buildBajaSummary(teachers.slice(0, 1), false)
  assert.equal(back.title, 'Reactivar a 1 docente')
  assert.equal(back.confirmLabel, 'Reactivar')
})

test('blocked deletions explain per teacher why they were kept', () => {
  assert.deepEqual(describeBlockedDeletions([
    { ci: '1', full_name: 'ANA PEREZ', reasons: ['2 designación(es)', '1 contrato(s)'] },
  ]), ['ANA PEREZ: 2 designación(es), 1 contrato(s)'])
  assert.deepEqual(describeBlockedDeletions([]), [])
})

// ── S5 (H15): the error sits on the field, the first one takes focus and the summary counts them ──
import { firstIssue, issuesSummary, teacherFormIssues } from '../src/lib/formValidation.ts'
import { formErrors, formFieldIssues } from '../src/lib/designationAdminState.ts'

test('a teacher without CI and name has two required issues, each on its own field', () => {
  const issues = teacherFormIssues({ ci: ' ', full_name: '' })
  assert.deepEqual(issues, [
    { id: 'teacher-ci', message: 'Ingresa el CI del docente.', kind: 'required' },
    { id: 'teacher-full-name', message: 'Ingresa el nombre completo del docente.', kind: 'required' },
  ])
  assert.equal(firstIssue(issues)?.id, 'teacher-ci')
  assert.deepEqual(teacherFormIssues({ ci: '123', full_name: 'Ana' }), [])
  assert.equal(firstIssue([]), null)
})

test('the summary counts required data and corrections separately', () => {
  const required = (id) => ({ id, message: 'x', kind: 'required' })
  const invalid = (id) => ({ id, message: 'y', kind: 'invalid' })
  assert.equal(issuesSummary([required('a')]), 'Falta 1 dato obligatorio.')
  assert.equal(issuesSummary([required('a'), required('b')]), 'Faltan 2 datos obligatorios.')
  assert.equal(issuesSummary([required('a'), invalid('b')]), 'Hay 2 datos para corregir.')
  assert.equal(issuesSummary([invalid('a')]), 'Hay 1 dato para corregir.')
  assert.equal(issuesSummary([]), '')
})

const designationForm = (overrides = {}) => ({
  teacherCi: 'CI-1', subject: 'ANATOMIA', semester: 'PRIMERO', groupCode: 'M-1', academicPeriod: 'II/2026',
  designationType: 'regular', slots: [{ dia: 'lunes', hora_inicio: '08:00', hora_fin: '09:30' }],
  monthlyHours: '8', semesterHours: '', contractStartDate: '', contractEndDate: '', classroomId: null, ...overrides,
})

test('designation issues point at the control of each field and keep the messages of formErrors', () => {
  const form = designationForm({
    teacherCi: '', subject: ' ', slots: [{ dia: '', hora_inicio: '', hora_fin: '' }], monthlyHours: '',
    contractStartDate: '2026-09-10', contractEndDate: '2026-09-01',
  })
  const issues = formFieldIssues(form)
  assert.deepEqual(issues.map((issue) => issue.id), [
    'designation-teacher', 'designation-subject', 'slot-0-day', 'slot-0-start', 'designation-monthly', 'designation-end',
  ])
  assert.deepEqual(issues.map((issue) => issue.message), formErrors(form))
  assert.equal(issues[0].kind, 'required')
  assert.equal(issues.at(-1).kind, 'invalid')
  assert.deepEqual(formFieldIssues(designationForm()), [])
})

// ── S2 (H4): a manual adjustment is never negative, always has a reason and is listed before generating ──
import {
  adjustmentsWithoutReason,
  checkAdjustment,
  formatDifference,
  summarizeAdjustments,
} from '../src/lib/planillaAdjustments.ts'
import { buildConfirmSummary } from '../src/lib/planillaGenerationGuard.ts'

test('an adjustment needs a non-negative amount with at most two decimals and a reason', () => {
  assert.deepEqual(checkAdjustment('11000', 'Reemplazo del 3 al 7'), { amount: 11000, errors: {} })
  assert.deepEqual(checkAdjustment('0', 'Licencia sin goce'), { amount: 0, errors: {} })
  assert.deepEqual(checkAdjustment('  120.5 ', '  motivo  '), { amount: 120.5, errors: {} })
  assert.equal(checkAdjustment('-5', 'x').errors.amount, 'El ajuste no puede ser negativo; el mínimo es Bs 0,00.')
  assert.equal(checkAdjustment('-5', 'x').amount, null)
  assert.equal(checkAdjustment('', 'x').errors.amount, 'Ingresa el monto del ajuste.')
  assert.equal(checkAdjustment('abc', 'x').errors.amount, 'El monto del ajuste no es válido.')
  assert.equal(checkAdjustment('1e400', 'x').errors.amount, 'El monto del ajuste no es válido.')
  assert.equal(checkAdjustment('10000000000', 'x').errors.amount, 'El monto del ajuste es demasiado grande.')
  assert.equal(checkAdjustment('10.123', 'x').errors.amount, 'Usa como máximo dos decimales.')
  assert.equal(checkAdjustment('10', '   ').errors.reason, 'Escribe el motivo del ajuste.')
  assert.equal(checkAdjustment('10', 'x'.repeat(201)).errors.reason, 'El motivo no puede superar 200 caracteres.')
  assert.equal(checkAdjustment('10', 'x'.repeat(200)).errors.reason, undefined)
})

test('the difference is shown signed against the calculated amount', () => {
  assert.equal(formatDifference(11970, 11850), '−Bs 120,00')
  assert.equal(formatDifference(11970, 12000), '+Bs 30,00')
  assert.equal(formatDifference(100, 100), 'Sin cambio')
  assert.equal(formatDifference(100.1, 100.1000001), 'Sin cambio')
})

test('adjustments are summarized with count, net difference and one line each', () => {
  const rows = [
    { id: 'T-1', name: 'ANA PEREZ', original: 11970, amount: 11850, reason: 'Reemplazo' },
    { id: 'T-2', name: 'BRUNO ROJAS', original: 500, amount: 650, reason: 'Bono' },
  ]
  const summary = summarizeAdjustments(rows)
  assert.equal(summary.count, 2)
  assert.equal(summary.delta, 30)
  assert.deepEqual(summary.items, [
    'ANA PEREZ: Bs 11.970,00 → Bs 11.850,00 (−Bs 120,00) · Reemplazo',
    'BRUNO ROJAS: Bs 500,00 → Bs 650,00 (+Bs 150,00) · Bono',
  ])
  assert.deepEqual(summarizeAdjustments([]), { count: 0, delta: 0, items: [] })
})

test('the adjustments that lost their reason are the ones the generation must wait for', () => {
  assert.deepEqual(adjustmentsWithoutReason({ 'T-1': 10, 'T-2': 20, 'T-3': 30 }, { 'T-1': 'a', 'T-2': '  ' }), ['T-2', 'T-3'])
  assert.deepEqual(adjustmentsWithoutReason({}, {}), [])
})

test('the generate confirmation lists the adjustments and the other confirmations stay as they were', () => {
  const base = { kind: 'teoricas', month: 11, year: 2026, startDate: '2026-10-21', endDate: '2026-11-20', mode: 'attendance', docentes: 10, totalPayment: 1000 }
  const withAdjustments = buildConfirmSummary({
    ...base, action: 'generate',
    adjustments: { count: 2, delta: -120, items: ['ANA: Bs 100,00 → Bs 80,00 (−Bs 20,00) · motivo'] },
  })
  assert.deepEqual(withAdjustments.rows.at(-1), { label: 'Ajustes manuales', value: '2 (Δ −Bs 120,00)' })
  assert.deepEqual(withAdjustments.items, ['ANA: Bs 100,00 → Bs 80,00 (−Bs 20,00) · motivo'])
  const plain = buildConfirmSummary({ ...base, action: 'generate' })
  assert.equal(plain.rows.some((row) => row.label === 'Ajustes manuales'), false)
  assert.equal(plain.items, undefined)
  const approve = buildConfirmSummary({ ...base, action: 'approve', adjustments: { count: 1, delta: 5, items: ['x'] } })
  assert.equal(approve.rows.some((row) => row.label === 'Ajustes manuales'), false)
})

// ── S5 (H12, H13): totals that say what they include and one status path for the planilla ───────
import { exclusionProblem } from '../src/lib/exclusionProblem.ts'
import { planillaStages, publicationDifference } from '../src/lib/planillaStages.ts'
import { planillaTotals } from '../src/lib/planillaTotals.ts'

test('the totals split net, retention and gross, and the net is the one the planilla pays', () => {
  const totals = planillaTotals(12470, [
    { total_payment: 11970, retention_amount: 1530, final_payment: 11970 },
    { total_payment: 500, retention_amount: 0, final_payment: 500 },
  ])
  assert.deepEqual(totals, { net: 12470, retention: 1530, gross: 14000 })
  assert.deepEqual(planillaTotals(0, []), { net: 0, retention: 0, gross: 0 })
  assert.deepEqual(planillaTotals(100, [{ total_payment: 100 }]), { net: 100, retention: 0, gross: 100 })
})

test('the planilla path shows generated, approved and published with the last reached step marked', () => {
  const states = (stages) => stages.map((stage) => `${stage.id}:${stage.state}`)
  assert.deepEqual(states(planillaStages({ planillaStatus: 'generated', published: false })), ['generated:done', 'approved:pending', 'published:pending'])
  assert.deepEqual(states(planillaStages({ planillaStatus: 'approved', published: false })), ['generated:done', 'approved:done', 'published:pending'])
  assert.deepEqual(states(planillaStages({ planillaStatus: 'approved', published: true })), ['generated:done', 'approved:done', 'published:done'])
  assert.deepEqual(states(planillaStages({ planillaStatus: 'rejected', published: false })), ['generated:done', 'approved:rejected', 'published:pending'])
  const current = (input) => {
    const found = planillaStages(input).find((stage) => stage.current)
    return found ? found.id : undefined
  }
  assert.equal(current({ planillaStatus: 'generated', published: false }), 'generated')
  assert.equal(current({ planillaStatus: 'approved', published: false }), 'approved')
  assert.equal(current({ planillaStatus: 'approved', published: true }), 'published')
  assert.equal(current({ planillaStatus: 'rejected', published: false }), 'generated')
})

test('a publication without an approved planilla is flagged instead of hidden', () => {
  const contradictory = planillaStages({ planillaStatus: 'generated', published: true })
  assert.deepEqual(contradictory.map((stage) => stage.state), ['done', 'pending', 'done'])
  assert.equal(contradictory[1].note, 'La publicación existe aunque la planilla no figura como aprobada.')
  assert.equal(planillaStages({ planillaStatus: 'approved', published: true })[1].note, undefined)
})

test('the published total is compared with the planilla and the difference is signed', () => {
  assert.equal(publicationDifference(241172.4, '558999.00'), '−Bs 317.826,60')
  assert.equal(publicationDifference(100, '90.50'), '+Bs 9,50')
  assert.equal(publicationDifference(100, '100.00'), null)
  assert.equal(publicationDifference(100, null), null)
  assert.equal(publicationDifference(100, 'x'), null)
})

test('an exclusion that matches nothing is reported as text, never with a browser alert', () => {
  assert.equal(exclusionProblem([]), null)
  assert.equal(exclusionProblem([{ scope: 'global' }]), null)
  assert.equal(
    exclusionProblem([{ scope: 'global' }, { scope: 'semester', selectedSemesters: [] }]),
    'Exclusión #2: selecciona al menos un semestre o cambia el alcance.',
  )
  assert.equal(
    exclusionProblem([{ scope: 'subject', subjectSelections: undefined }]),
    'Exclusión #1: selecciona al menos una materia/grupo o cambia el alcance.',
  )
  assert.equal(exclusionProblem([{ scope: 'semester', selectedSemesters: ['I'] }, { scope: 'subject', subjectSelections: ['a'] }]), null)
})

// ── S4 (H6): the e-mail send is confirmed first and its result always shows the three figures ──
import { buildEmailConfirmSummary, describeEmailResult } from '../src/lib/billingDelivery.ts'

test('the e-mail confirmation names the count, the period and the channel', () => {
  const summary = buildEmailConfirmSummary({ count: 152, month: 11, year: 2026 })
  assert.equal(summary.title, 'Enviar correos de facturación')
  assert.equal(summary.confirmLabel, 'Enviar correos')
  assert.equal(summary.tone, 'default')
  assert.deepEqual(summary.rows, [
    { label: 'Docentes', value: '152' },
    { label: 'Período', value: 'Noviembre 2026' },
    { label: 'Canal', value: 'Correo electrónico' },
  ])
  assert.match(summary.consequence, /no se puede deshacer/i)
})

test('the e-mail result always has sent, failed and skipped, even when they are 0', () => {
  const result = describeEmailResult({ sent: 0, failed: 0, skipped: 7 }, 7)
  assert.deepEqual(result.figures, [
    { label: '0 enviado(s)', tone: 'neutral' },
    { label: '0 fallido(s)', tone: 'neutral' },
    { label: '7 omitido(s)', tone: 'warning' },
  ])
  assert.equal(result.tone, 'warning')
  assert.equal(result.title, 'Resultado del envío de correos')
  assert.equal(result.note, 'No se envió ningún correo: todos los docentes seleccionados quedaron omitidos.')
})

test('the e-mail result is a success only when everything selected was sent', () => {
  const ok = describeEmailResult({ sent: 3, failed: 0, skipped: 0 }, 3)
  assert.equal(ok.tone, 'success')
  assert.equal(ok.note, 'Se enviaron los 3 correos.')
  assert.deepEqual(ok.figures.map((figure) => figure.tone), ['success', 'neutral', 'neutral'])

  const failed = describeEmailResult({ sent: 2, failed: 1, skipped: 0 }, 3)
  assert.equal(failed.tone, 'warning')
  assert.equal(failed.note, 'Se enviaron 2 de 3 correos; 1 falló.')
  assert.equal(failed.figures[1].tone, 'destructive')

  const skipped = describeEmailResult({ sent: 150, failed: 0, skipped: 2 }, 152)
  assert.equal(skipped.tone, 'warning')
  assert.equal(skipped.note, 'Se enviaron 150 de 152 correos; 2 se omitieron (por ejemplo, ya enviados o sin cuenta de usuario).')

  const mismatch = describeEmailResult({ sent: 1, failed: 0, skipped: 0 }, 3)
  assert.equal(mismatch.tone, 'warning')
  assert.equal(mismatch.note, 'La suma de enviados, fallidos y omitidos (1) no coincide con los 3 docentes seleccionados.')
})

// ── S4 (H7): the contract batch is confirmed with new / recovered / skipped and reports the same three ──
import { batchAllScopeText, batchResultFigures, buildBatchPreviewSummary, canConfirmBatch } from '../src/lib/contractBatch.ts'

const preview = {
  academic_period: 'II/2026',
  department: 'Pando',
  total_teachers: 165,
  to_issue: 12,
  to_recover: 150,
  skipped: 3,
  skipped_items: [
    { teacher_ci: '1', teacher_name: 'ANA PEREZ', reason: 'El docente ANA PEREZ no tiene carga efectiva en II/2026.' },
    { teacher_ci: '2', teacher_name: 'BRUNO ROJAS', reason: 'El docente está dado de baja; reactívalo para emitirle contratos nuevos.' },
  ],
}

test('the batch confirmation states what will be issued, recovered and skipped before acting', () => {
  const summary = buildBatchPreviewSummary(preview)
  assert.equal(summary.title, 'Emitir contratos del período II/2026')
  assert.equal(summary.confirmLabel, 'Emitir 12 contratos nuevos')
  assert.equal(summary.tone, 'default')
  assert.deepEqual(summary.rows, [
    { label: 'Período', value: 'II/2026' },
    { label: 'Departamento', value: 'Pando' },
    { label: 'Docentes considerados', value: '165' },
    { label: 'A emitir (nuevos)', value: '12' },
    { label: 'Se recuperan (ya emitidos)', value: '150' },
    { label: 'Omitidos (sin carga o de baja)', value: '3' },
  ])
  assert.deepEqual(summary.items, [
    'ANA PEREZ: El docente ANA PEREZ no tiene carga efectiva en II/2026.',
    'BRUNO ROJAS: El docente está dado de baja; reactívalo para emitirle contratos nuevos.',
  ])
  assert.match(summary.consequence, /historial inmutable/)
})

test('the confirm label follows what the batch really does', () => {
  assert.equal(buildBatchPreviewSummary({ ...preview, to_issue: 1 }).confirmLabel, 'Emitir 1 contrato nuevo')
  assert.equal(buildBatchPreviewSummary({ ...preview, to_issue: 0 }).confirmLabel, 'Recuperar 150 contratos')
  assert.equal(buildBatchPreviewSummary({ ...preview, to_issue: 0, to_recover: 1 }).confirmLabel, 'Recuperar 1 contrato')
  assert.equal(canConfirmBatch(preview), true)
  assert.equal(canConfirmBatch({ ...preview, to_issue: 0, to_recover: 5 }), true)
  assert.equal(canConfirmBatch({ ...preview, to_issue: 0, to_recover: 0 }), false)
})

test('the batch result repeats the three figures, also when they are 0', () => {
  assert.deepEqual(batchResultFigures({ issued_new: 12, recovered: 150, skipped: 3 }), [
    { label: '12 nuevos', tone: 'success' },
    { label: '150 recuperados', tone: 'neutral' },
    { label: '3 omitidos', tone: 'warning' },
  ])
  assert.deepEqual(batchResultFigures({ issued_new: 0, recovered: 0, skipped: 0 }), [
    { label: '0 nuevos', tone: 'neutral' },
    { label: '0 recuperados', tone: 'neutral' },
    { label: '0 omitidos', tone: 'neutral' },
  ])
  assert.deepEqual(batchResultFigures({}), [
    { label: '0 nuevos', tone: 'neutral' },
    { label: '0 recuperados', tone: 'neutral' },
    { label: '0 omitidos', tone: 'neutral' },
  ])
})

test('the «todos los docentes» text states no count, because the server preview decides how many are considered', () => {
  const text = batchAllScopeText()
  assert.doesNotMatch(text, /\d/)
  assert.match(text, /de baja/)
  assert.match(text, /nuevo/)
  assert.match(text, /recuper/)
  assert.match(text, /omit/)
  const page = readFileSync(resolve(import.meta.dirname, '../src/pages/ContractsPage.tsx'), 'utf8')
  assert.match(page, /batchAllScopeText\(\)/)
  assert.doesNotMatch(page, /\{teachers\.length\}/)
  assert.doesNotMatch(page, /docentes activos/)
})

// ── S3: no native browser dialog and no silent download in the finance screens ──────────────────
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const srcRoot = resolve(import.meta.dirname, '../src')
const read = (path) => readFileSync(resolve(srcRoot, path), 'utf8')
const planillaComponents = readdirSync(resolve(srcRoot, 'components/planilla'))
  .filter((name) => name.endsWith('.tsx') || name.endsWith('.ts'))
  .map((name) => `components/planilla/${name}`)
const financeScreens = [
  'pages/PlanillaPage.tsx', 'pages/PracticaPlanillaContent.tsx', 'pages/TeachersPage.tsx', 'pages/TeacherDetailPage.tsx',
  'pages/SettingsPage.tsx', 'pages/ContractsPage.tsx', 'pages/DashboardPage.tsx', 'pages/ReportsPage.tsx', ...planillaComponents,
]

test('the finance screens never open a native alert, confirm or prompt', () => {
  for (const file of financeScreens) {
    assert.doesNotMatch(read(file), /(^|[^\w.])(window\.)?(alert|confirm|prompt)\(/m, `${file} uses a native browser dialog`)
  }
})

test('every planilla and contract download goes through runDownload so a failure is never silent', () => {
  for (const file of ['components/planilla/GenerationResultAlert.tsx', 'components/planilla/PlanillaHistoryCard.tsx', 'pages/PracticaPlanillaContent.tsx', 'pages/ContractsPage.tsx']) {
    const source = read(file)
    assert.match(source, /runDownload\(/, `${file} must report download failures`)
    assert.doesNotMatch(source, /void download(Planilla|PracticePlanilla)\(/, `${file} fires a download and forgets it`)
  }
})

test('the practice planilla reuses the shared adjustment, e-mail and status pieces', () => {
  const practice = read('pages/PracticaPlanillaContent.tsx')
  for (const piece of ['AmountAdjustmentEditor', 'PendingAdjustmentsAlert', 'EmailSendResult', 'PlanillaStatusPath', 'buildEmailConfirmSummary', 'payment_override_reasons']) {
    assert.match(practice, new RegExp(piece), `PracticaPlanillaContent should use ${piece}`)
  }
  assert.doesNotMatch(practice, /Correos procesados exitosamente/)
})
