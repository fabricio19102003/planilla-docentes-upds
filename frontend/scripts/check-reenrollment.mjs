import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import {
  OBSERVATION_REASONS,
  accountStatus,
  accountSummaryText,
  canSaveBirthDate,
  blockedRequirement,
  credentialsCsv,
  electiveSlotLabel,
  electivesSummary,
  exportPath,
  formatBs,
  formatImportTime,
  inboxQueryParams,
  lastImportLabel,
  manualReviewText,
  blockLine,
  candidateDisabled,
  candidateLabel,
  itemGroupLabel,
  itemScheduleLines,
  paidView,
  paymentBadge,
  paymentBlockReason,
  paymentPeriodLabel,
  paymentPeriodPayload,
  planReviewBadge,
  planReviewNotice,
  requestStatus,
  schedulingProgress,
  studentPaymentCopy,
  windowState,
} from '../src/lib/reenrollmentState.ts'

test('request statuses map to Spanish labels and badge variants', () => {
  assert.deepEqual(requestStatus('pendiente'), { label: 'Pendiente', variant: 'warning' })
  assert.deepEqual(requestStatus('realizada'), { label: 'Realizada', variant: 'success' })
  assert.deepEqual(requestStatus('observada'), { label: 'Observada', variant: 'error' })
  assert.deepEqual(requestStatus('anulada'), { label: 'Anulada', variant: 'outline' })
})

test('observation reasons match the API values', () => {
  assert.deepEqual(OBSERVATION_REASONS.map((r) => [r.value, r.label]), [
    ['documentos_migracion', 'Documento de identidad'],
    ['pago_pendiente', 'Pago pendiente'],
    ['otro', 'Otro'],
    ['cambio_materias', 'Cambio de materias'],
  ])
})

test('Registro must choose the observation reason: nothing is preselected and the form needs a reason and a message', async () => {
  const { observationReady } = await import('../src/lib/reenrollmentState.ts')
  assert.equal(observationReady('', 'Falta la cuota 5.'), false)
  assert.equal(observationReady('pago_pendiente', 'x'), false)
  assert.equal(observationReady('pago_pendiente', '  Falta  '), true)
  const sheet = readFileSync(resolve(import.meta.dirname, '../src/components/reenrollment/RequestSheet.tsx'), 'utf8')
  assert.match(sheet, /useState<ObservationReason \| ''>\(''\)/)
  assert.match(sheet, /<Select value=\{reason \|\| null\}/)
  assert.match(sheet, /<SelectValue placeholder="Elige el motivo" \/>/)
  assert.match(sheet, /disabled=\{handle\.isPending \|\| closedReason !== null \|\| !observationReady\(reason, message\)\}/)
})

test('portal account status covers every state', () => {
  assert.deepEqual(accountStatus(null), { label: 'Sin cuenta', variant: 'outline' })
  const base = { is_active: true, must_change_password: false, temporary_issued_at: null, last_login: null }
  assert.deepEqual(accountStatus(base), { label: 'Activa', variant: 'success' })
  assert.deepEqual(accountStatus({ ...base, must_change_password: true }), { label: 'Con clave temporal', variant: 'warning' })
  assert.deepEqual(accountStatus({ ...base, is_active: false, must_change_password: true }), { label: 'Deshabilitada', variant: 'error' })
})

test('the record says whether the student never entered, entered or still has to choose a password', () => {
  const text = (account, available) => accountSummaryText(account, available, (value) => value)
  const notYet = 'Todavía no entró: su primera contraseña es su fecha de nacimiento'
  assert.equal(text(null, true), notYet)
  assert.equal(text(null, false), 'Nunca ingresó. Genera una clave temporal para que el estudiante entre con su número de documento.')
  const account = { is_active: true, must_change_password: false, temporary_issued_at: null, last_login: 'ayer' }
  assert.equal(text(account, true), 'Último ingreso: ayer')
  const byDate = { ...account, must_change_password: true, birth_date_access: true }
  assert.equal(text({ ...byDate, last_login: null }, true), notYet)
  assert.equal(text(byDate, true), 'Último ingreso: ayer · pendiente de elegir su contraseña: entra con su fecha de nacimiento')
  assert.equal(text({ ...byDate, last_login: null }, false),
    'Nunca ingresó · pendiente de elegir su contraseña: el acceso con fecha de nacimiento no está disponible')
  assert.equal(text({ ...account, last_login: null, must_change_password: true, temporary_issued_at: 'hoy' }, true),
    'Nunca ingresó · pendiente de elegir su contraseña · clave temporal generada: hoy')
  assert.deepEqual(accountStatus(byDate), { label: 'Por elegir contraseña', variant: 'warning' })
})

test('a birth date correction is saved only with a different plausible date and a reason', () => {
  const ready = (next, reason = 'Revisada', current = '2001-03-05') => canSaveBirthDate(current, next, reason, '2026-12-29')
  assert.equal(ready('2001-04-05'), true)
  assert.equal(ready('2001-04-05', 'Revisada', null), true)
  assert.equal(ready('2001-04-05', '   '), false)
  assert.equal(ready('2001-03-05'), false)
  assert.equal(ready(''), false)
  assert.equal(ready('1899-12-31'), false)
  assert.equal(ready('2026-12-30'), false)
})

test('credentials export as an Excel-friendly CSV without formula injection', () => {
  const csv = credentialsCsv([
    { student_id: 1, document_number: 'I-11626046', full_name: 'Raimunda "Ray" Paiva', temporary_password: 'Abcd-Efgh-Jkm' },
    { student_id: 2, document_number: '7485000', full_name: '=HYPERLINK("x")', temporary_password: '+Abc-Defg-Hjk' },
  ])
  assert.equal(csv, '\ufeffDocumento,Nombre,Clave temporal\r\n'
    + 'I-11626046,"Raimunda ""Ray"" Paiva",Abcd-Efgh-Jkm\r\n'
    + '7485000,"\'=HYPERLINK(""x"")",\'+Abc-Defg-Hjk\r\n')
})

test('a leading tab or carriage return is also neutralised', () => {
  const csv = credentialsCsv([{ student_id: 3, document_number: '\t=1+1', full_name: '\r=2', temporary_password: 'Abcd-Efgh-Jkm' }])
  assert.equal(csv.split('\r\n')[1], '\'\t=1+1,"\'\r=2",Abcd-Efgh-Jkm')
})

test('amounts are shown in bolivianos with thousands separators', () => {
  assert.equal(formatBs(850), '850 Bs')
  assert.equal(formatBs(8000), '8.000 Bs')
  assert.equal(formatBs(0), '0 Bs')
})

test('inbox filters drop empty values', () => {
  assert.deepEqual(inboxQueryParams({ status: '', semester: '', search: '  ', foreign: 'all', page: 1 }), { page: 1, page_size: 25 })
  assert.deepEqual(inboxQueryParams({ status: 'observada', semester: '3', search: ' Paiva ', foreign: 'foreign', page: 2 }), {
    status: 'observada', semester: 3, search: 'Paiva', foreign: true, page: 2, page_size: 25,
  })
  assert.equal(inboxQueryParams({ status: 'anulada', semester: '', search: '', foreign: 'all', page: 1 }).status, 'anulada')
})

test('a window is open, scheduled or closed relative to today', () => {
  const window = { id: 1, term_code: 'I/2027', starts_on: '2026-12-01', ends_on: '2026-12-20', is_open: true }
  assert.deepEqual(windowState(window, '2026-12-10'), { label: 'Abierta', variant: 'success' })
  assert.deepEqual(windowState({ ...window, is_open: false }, '2026-11-30'), { label: 'Programada', variant: 'info' })
  assert.deepEqual(windowState({ ...window, is_open: false }, '2026-12-21'), { label: 'Cerrada', variant: 'outline' })
})

test('a blocked subject names the prerequisites still to approve', () => {
  assert.equal(blockedRequirement({ missing: ['MRF 0100'] }), 'Requiere aprobar MRF 0100')
  assert.equal(blockedRequirement({ missing: ['MRF 0100', 'LIN 0130'] }), 'Requiere aprobar MRF 0100, LIN 0130')
})

test('an elective slot is labelled with its semester', () => {
  assert.equal(electiveSlotLabel({ name: 'Electiva I', semester: 8 }), 'Electiva I (semestre 8)')
})

test('the elective summary counts the slots without a subject', () => {
  const subject = { id: 1, code: 'ELE 0690', name: 'Medicina del Deporte' }
  assert.equal(electivesSummary([]), 'La malla no tiene electivas.')
  assert.equal(electivesSummary([{ subject }, { subject: null }, { subject: null }]), '2 de 3 electiva(s) sin materia asignada.')
  assert.equal(electivesSummary([{ subject }, { subject }]), 'Las 2 electiva(s) tienen materia asignada.')
})

test('payment status maps to a badge', () => {
  assert.deepEqual(paymentBadge('al_dia'), { label: 'Al día', variant: 'success' })
  assert.deepEqual(paymentBadge('no_al_dia'), { label: 'Con pagos pendientes', variant: 'error' })
  assert.deepEqual(paymentBadge('sin_configurar'), { label: 'Pagos sin controlar', variant: 'outline' })
})

test('the completion block reason repeats what the API would answer', () => {
  assert.equal(paymentBlockReason(undefined), null)
  assert.equal(paymentBlockReason({ status: 'al_dia', reasons: [] }), null)
  assert.equal(paymentBlockReason({ status: 'sin_configurar', reasons: ['Importa el reporte del portal de pagos antes de completar rematrículas'] }),
    'Importa el reporte del portal de pagos antes de completar rematrículas')
  assert.equal(paymentBlockReason({ status: 'sin_configurar', reasons: [] }),
    'Configura el período de pago de la ventana antes de completar rematrículas')
  assert.equal(
    paymentBlockReason({ status: 'no_al_dia', reasons: ['Cuota 1 de P-2027 sin pagar', '2 cuota(s) vencida(s) en P-2026'] }),
    'No se puede completar: Cuota 1 de P-2027 sin pagar; 2 cuota(s) vencida(s) en P-2026',
  )
})

test('cuotas for manual review are listed with their plantilla', () => {
  assert.equal(
    manualReviewText([{ plantilla: 'P-2026', codigo_cuota: 'A-1' }, { plantilla: 'P-2027', codigo_cuota: 'A-2' }]),
    'Revisión manual: A-1 (P-2026), A-2 (P-2027)',
  )
})

test('the payment period is typed as a year and a period number, both or none', () => {
  assert.deepEqual(paymentPeriodPayload(' 2026 ', '2'), { year: 2026, period: 2 })
  assert.deepEqual(paymentPeriodPayload('', '  '), { year: null, period: null })
  assert.equal(paymentPeriodPayload('2026', ''), null)
  assert.equal(paymentPeriodPayload('26', '2'), null)
  assert.equal(paymentPeriodPayload('2026', '10'), null)
  assert.equal(paymentPeriodPayload('2026', 'II'), null)
})

test('the payment period reads as the portal shows it', () => {
  assert.equal(paymentPeriodLabel({ year: 2026, period: 2 }), 'Año 2026 · Período 2')
  assert.equal(paymentPeriodLabel({ year: null, period: null }), 'Sin período de pago')
  assert.equal(paymentPeriodLabel(undefined), 'Sin período de pago')
})

test('import times come in UTC and are shown in Bolivia time', () => {
  assert.equal(formatImportTime('2026-12-09T16:30:00'), '09/12/2026 12:30')
  assert.equal(formatImportTime('2026-12-09T16:30:00Z'), '09/12/2026 12:30')
  assert.equal(formatImportTime('2026-12-10T02:05:00.123456'), '09/12/2026 22:05')
  assert.equal(lastImportLabel('2026-12-09T16:30:00'), 'Último reporte importado el 09/12/2026 12:30')
  assert.equal(lastImportLabel(null), 'Todavía no se importó ningún reporte de pagos')
})

test('the student reads their payment state, what is missing and when the report was imported', () => {
  const updated = 'Último reporte importado el 09/12/2026 12:30'
  const base = { manual_review: [], last_import_at: '2026-12-09T16:30:00' }
  assert.deepEqual(studentPaymentCopy({ ...base, status: 'al_dia', reasons: [] }),
    { tone: 'ok', title: 'Tus pagos están al día', reasons: [], updated })
  assert.deepEqual(studentPaymentCopy({ ...base, status: 'no_al_dia', reasons: ['Cuota 1 de P-2027 sin pagar'] }),
    { tone: 'bad', title: 'Tienes pagos pendientes', reasons: ['Cuota 1 de P-2027 sin pagar'], updated })
  assert.deepEqual(studentPaymentCopy({ status: 'sin_configurar', reasons: [], manual_review: [], last_import_at: null }), {
    tone: 'neutral', title: 'Registro todavía no controla tus pagos en esta rematrícula', reasons: [],
    updated: 'Todavía no se importó ningún reporte de pagos',
  })
})

// --- S9 Excel export and S5 receipt download ---------------------------------------------------------------------

test('the export path carries the inbox filters but no paging', () => {
  assert.equal(exportPath(4, { status: '', semester: '', search: '  ', foreign: 'all', page: 3 }),
    '/admin/reenrollment/requests/export.xlsx?window_id=4')
  assert.equal(exportPath(4, { status: 'anulada', semester: '3', search: ' Paiva ', foreign: 'foreign', page: 2 }),
    '/admin/reenrollment/requests/export.xlsx?window_id=4&status=anulada&semester=3&search=Paiva&foreign=true')
  assert.doesNotMatch(exportPath(4, { status: '', semester: '', search: '', foreign: 'national', page: 9 }), /page/)
  assert.match(exportPath(4, { status: '', semester: '', search: '', foreign: 'national', page: 9 }), /foreign=false/)
})

test('S1 the group filter is sent as group_id to the inbox and the export, and only when a group is chosen', () => {
  const base = { status: '', semester: '', search: '', foreign: 'all', page: 1 }
  assert.equal('group_id' in inboxQueryParams(base), false)
  assert.equal('group_id' in inboxQueryParams({ ...base, group: '' }), false)
  assert.equal(inboxQueryParams({ ...base, group: '12' }).group_id, 12)
  assert.equal(exportPath(4, { ...base, status: 'anulada', group: '12' }),
    '/admin/reenrollment/requests/export.xlsx?window_id=4&status=anulada&group_id=12')
})

test('the admin sheet and the student page download the server PDF receipt and the inbox exports to Excel', () => {
  const root = resolve(import.meta.dirname, '..')
  const read = (path) => readFileSync(resolve(root, path), 'utf8')
  const sheet = read('src/components/reenrollment/RequestSheet.tsx')
  assert.match(sheet, /useDownloadRequestReceipt\(/)
  assert.ok(sheet.includes('Descargar comprobante (PDF)'))
  const admin = read('src/api/hooks/useReenrollment.ts')
  assert.match(admin, /\/requests\/\$\{[^}]+\}\/receipt\.pdf/)
  const student = read('src/api/hooks/useStudentPortal.ts')
  assert.match(student, /studentApi\.request\([^)]*responseType: 'blob'/s)
  assert.match(read('src/lib/reenrollmentPlans.ts'), /'\/reenrollment\/receipt\.pdf'/)
  assert.doesNotMatch(read('src/lib/reenrollmentPlans.ts'), /\/reenrollment\/quote\/receipt\.pdf/)
  assert.match(read('src/components/student/reenrollment/ReceiptDownload.tsx'), /receiptDownloadRequest\(/)
  assert.ok(read('src/i18n/student/es.ts').includes('"receipt.download": "Descargar comprobante"'))
  const page = read('src/pages/ReenrollmentPage.tsx')
  assert.match(page, /useExportRequests\(/)
  assert.match(admin, /exportPath\(windowId, filters\)/)
  assert.ok(page.includes('Exportar Excel'))
})

// reenrollment-tickets S3-S6: board moves, metrics formatting and history.

import {
  BOARD_COLUMNS, assigneeLabel, boardCompleteBlock, canTake, completedChartData, dropAction, eventTitle, medianLabel,
  metricTiles, nextBoardPage, paymentChartData, parseView, takenFromNote,
} from '../src/lib/reenrollmentBoard.ts'

test('the board has one column per status, Anulada last', () => {
  assert.deepEqual(BOARD_COLUMNS, ['pendiente', 'observada', 'realizada', 'anulada'])
})

test('dropping a card applies the existing transitions and never cancels', () => {
  assert.deepEqual(dropAction('pendiente', 'realizada'), { kind: 'complete' })
  assert.deepEqual(dropAction('observada', 'realizada'), { kind: 'complete' })
  assert.deepEqual(dropAction('pendiente', 'observada'), { kind: 'observe' })
  assert.deepEqual(dropAction('realizada', 'pendiente'), { kind: 'reopen' })
  assert.deepEqual(dropAction('observada', 'pendiente'), { kind: 'reopen' })
  assert.deepEqual(dropAction('pendiente', 'pendiente'), { kind: 'none' })
  assert.equal(dropAction('pendiente', 'anulada').kind, 'refuse')
  assert.equal(dropAction('anulada', 'pendiente').kind, 'refuse')
  assert.deepEqual(dropAction('anulada', 'anulada'), { kind: 'none' })
})

const alDia = { status: 'al_dia', reasons: [], manual_review: [], last_import_at: null }
const debt = { status: 'no_al_dia', reasons: ['Cuota 1 de MED sin pagar'], manual_review: [], last_import_at: null }

test('a card is blocked from Realizada by pending migration documents or payment, with the reason', () => {
  assert.equal(boardCompleteBlock({ is_foreign: false, migration_regularizado: null, payment: alDia }), null)
  assert.equal(boardCompleteBlock({ is_foreign: true, migration_regularizado: true, payment: alDia }), null)
  assert.match(boardCompleteBlock({ is_foreign: true, migration_regularizado: false, payment: alDia }), /Documentos migratorios pendientes/)
  assert.equal(boardCompleteBlock({ is_foreign: false, migration_regularizado: null, payment: debt }),
    'No se puede completar: Cuota 1 de MED sin pagar')
})

test('a card with subjects still without a group cannot be completed', () => {
  const base = { is_foreign: false, migration_regularizado: null, payment: alDia }
  assert.equal(boardCompleteBlock({ ...base, unscheduled_count: 0 }), null)
  assert.equal(boardCompleteBlock({ ...base, unscheduled_count: 2 }), 'Asigna grupo a las materias de recursado')
  // Documents and payment keep their own reasons first.
  assert.match(boardCompleteBlock({ ...base, payment: debt, unscheduled_count: 2 }), /^No se puede completar/)
})

test('the history names the scheduled event', () => {
  assert.equal(eventTitle({ kind: 'scheduled', actor_name: 'Ana Registro', details: {} }), 'Ana Registro · Asignó un grupo')
})

test('assigned items show their group and blocks; unassigned ones say Por asignar', () => {
  const none = { group: null }
  const placed = { group: { id: 3, code: 'N-01', shift: 'N', blocks: [{ subject_code: 'LIN 0130', subject_name: 'Inglés', weekday: 'wednesday', start_time: '18:00', end_time: '20:00' }] } }
  assert.equal(itemGroupLabel(none), 'Por asignar')
  assert.equal(itemGroupLabel(placed), 'N-01 · Noche')
  assert.deepEqual(itemScheduleLines(none), ['Horario por asignar'])
  assert.deepEqual(itemScheduleLines(placed), ['miércoles 18:00–20:00'])
  assert.deepEqual(itemScheduleLines({ group: { ...placed.group, blocks: [] } }), ['Grupo asignado; el horario se publica pronto'])
  assert.equal(blockLine({ weekday: 'sunday', start_time: '08:00', end_time: '09:00' }), 'domingo 08:00–09:00')
  assert.equal(schedulingProgress([]), null)
  assert.equal(schedulingProgress([none, placed]), '1 de 2 materias con grupo')
})

test('candidate groups show places and clashes, and a full or clashing one cannot be picked unless selected', () => {
  const group = { code: 'M-01', shift: 'M', free: 3, is_full: false, clash: null, selected: false }
  assert.equal(candidateLabel(group), 'M-01 · Mañana · 3 cupos libres')
  assert.equal(candidateLabel({ ...group, free: 1 }), 'M-01 · Mañana · 1 cupo libre')
  assert.equal(candidateLabel({ ...group, free: 0, is_full: true }), 'M-01 · Mañana · sin cupos')
  assert.equal(candidateLabel({ ...group, free: null }), 'M-01 · Mañana')
  assert.equal(candidateLabel({ ...group, clash: 'Choque de horario: x' }), 'M-01 · Mañana · 3 cupos libres · con choque de horario')
  assert.equal(candidateDisabled(group), false)
  assert.equal(candidateDisabled({ ...group, is_full: true }), true)
  assert.equal(candidateDisabled({ ...group, clash: 'x' }), true)
  assert.equal(candidateDisabled({ ...group, is_full: true, selected: true }), false)
})

test('the paid amounts read per plantilla and in total, and are empty without cuotas', () => {
  assert.equal(paidView(undefined), null)
  assert.equal(paidView({ plantillas: [], totals: { monto_total: 0, monto_pagado: 0, monto_pendiente: 0 } }), null)
  assert.deepEqual(paidView({
    plantillas: [
      { plantilla: 'MED SIN BECA', cuotas: 5, pagadas: 1, monto_total: 8000, monto_pagado: 1600 },
      { plantilla: 'MED RECURSADO', cuotas: 1, pagadas: 1, monto_total: 1200, monto_pagado: 1200 },
    ],
    totals: { monto_total: 9200, monto_pagado: 2800, monto_pendiente: 6400 },
  }), {
    lines: [
      { plantilla: 'MED SIN BECA', detail: '1 de 5 cuotas pagadas', amount: formatBs(1600) },
      { plantilla: 'MED RECURSADO', detail: '1 de 1 cuota pagada', amount: formatBs(1200) },
    ],
    paid: formatBs(2800), pending: formatBs(6400), total: formatBs(9200),
  })
})

test('Registro schedules items from a standalone component and hooks that hit the item endpoints', () => {
  const read = (path) => readFileSync(resolve(import.meta.dirname, '..', path), 'utf8')
  const hooks = read('src/api/hooks/useReenrollment.ts')
  assert.match(hooks, /export function useAssignItemGroup\(/)
  assert.match(hooks, /\/requests\/\$\{requestId\}\/items\/\$\{itemId\}\/group`, \{ group_id: groupId \}/)
  assert.match(hooks, /export function useItemCandidates\(/)
  const component = read('src/components/reenrollment/RecursadoScheduling.tsx')
  assert.match(component, /export function RecursadoScheduling\(/)
  assert.match(component, /useAssignItemGroup\(/)
  assert.ok(component.includes('Por asignar') || component.includes('UNSCHEDULED_LABEL'))
})

test('the inbox view is remembered as board unless the table was chosen', () => {
  assert.equal(parseView('table'), 'table')
  assert.equal(parseView('board'), 'board')
  assert.equal(parseView(null), 'board')
  assert.equal(parseView('otro'), 'board')
})

test('assignee labels and the «Tomar» rule', () => {
  assert.equal(assigneeLabel(null), 'Sin asignar')
  assert.equal(assigneeLabel({ id: 3, full_name: 'Ana Registro' }), 'Ana Registro')
  assert.equal(canTake(null, 3), true)
  assert.equal(canTake({ id: 4, full_name: 'Otro' }, 3), true)
  assert.equal(canTake({ id: 3, full_name: 'Yo' }, 3), false)
  assert.equal(canTake(null, undefined), false)
})

test('a board column asks for another page only while the total is not reached', () => {
  assert.equal(nextBoardPage(1, 30, 31), 2)
  assert.equal(nextBoardPage(2, 30, 60), undefined)
  assert.equal(nextBoardPage(1, 30, 0), undefined)
})

test('the median attention time reads in minutes, hours or days', () => {
  assert.equal(medianLabel(null), '—')
  assert.equal(medianLabel(0.25), '15 min')
  assert.equal(medianLabel(0.001), '1 min')
  assert.equal(medianLabel(3), '3 h')
  assert.equal(medianLabel(47.9), '47,9 h')
  assert.equal(medianLabel(72), '3 días')
})

const metrics = {
  window_id: 1, term_code: 'I/2027', total: 7,
  by_status: { pendiente: 3, observada: 1, realizada: 2, anulada: 1 },
  pending_by_payment: { al_dia: 1, no_al_dia: 1, sin_configurar: 1 },
  pending_unassigned: 2, open_by_assignee: [], median_hours_to_handle: 5.5,
  completed_per_day: [{ date: '2026-12-09', count: 1 }, { date: '2026-12-10', count: 1 }],
  by_semester: [],
}

test('metric tiles follow the spec order with the unassigned count and the median', () => {
  assert.deepEqual(metricTiles(metrics).map((t) => [t.label, t.value]), [
    ['Pendientes', '3'], ['Observadas', '1'], ['Realizadas', '2'], ['Anuladas', '1'],
    ['Pendientes sin asignar', '2'], ['Mediana de atención', '5,5 h'],
  ])
})

test('chart data uses short days and one bar per payment state', () => {
  assert.deepEqual(completedChartData(metrics), [{ day: '09/12', count: 1 }, { day: '10/12', count: 1 }])
  assert.deepEqual(paymentChartData(metrics).map((d) => [d.label, d.count]), [
    ['Al día', 1], ['Con pagos pendientes', 1], ['Sin controlar', 1],
  ])
  assert.ok(paymentChartData(metrics).every((d) => d.fill.startsWith('var(--color-')))
})

test('history lines name the actor, the action and its detail', () => {
  assert.equal(eventTitle({ kind: 'submitted', actor_name: 'Ana Pérez', details: null }), 'Ana Pérez · Envió la solicitud')
  assert.equal(eventTitle({ kind: 'observed', actor_name: 'Registro', details: { label: 'Pago pendiente' } }),
    'Registro · Observó la solicitud (Pago pendiente)')
  assert.equal(eventTitle({ kind: 'assigned', actor_name: 'Registro', details: { assignee_name: 'Luis' } }),
    'Registro · Asignó la solicitud a Luis')
  assert.equal(eventTitle({ kind: 'note', actor_name: 'Registro', details: null }), 'Registro · Nota interna')
})

test('the inbox query carries the assignee filter only when set', () => {
  const base = { status: '', semester: '', search: '', foreign: 'all', page: 1 }
  assert.equal(inboxQueryParams(base).assignee, undefined)
  assert.equal(inboxQueryParams({ ...base, assignee: 'me' }).assignee, 'me')
  assert.match(exportPath(4, { ...base, assignee: 'none' }), /assignee=none/)
})

// reenrollment-payment-plans S8 (L6): staff see which requests got a diferenciado plan so they review it before completing them.

test('S8 the inbox row of a diferenciado plan gets a warning badge with the reason; any other row gets none', () => {
  assert.deepEqual(planReviewBadge({ review_required: true, review_reason: 'Diferenciado: 3 de 6 materias del semestre (50%)' }), {
    label: 'Plan diferenciado: revisar', variant: 'warning', title: 'Diferenciado: 3 de 6 materias del semestre (50%)',
  })
  assert.equal(planReviewBadge({ review_required: false, review_reason: null }), null)
  assert.equal(planReviewBadge(undefined), null)
})

test('S8 the request detail warns that the plan must be reviewed before the request is completed', () => {
  const plan = { label: 'Diferenciado 20%', review_required: true, review_reason: 'Diferenciado: 4 de 6 materias del semestre (67%)' }
  assert.deepEqual(planReviewNotice(plan), {
    title: 'Diferenciado 20%: revisar el plan antes de marcar la solicitud como realizada',
    reason: 'Diferenciado: 4 de 6 materias del semestre (67%)',
  })
  assert.equal(planReviewNotice({ label: 'Sin beca', review_required: false, review_reason: null }), null)
  assert.equal(planReviewNotice({ label: 'Diferenciado 20%' }), null, 'a request stored before the rule has no flag')
  assert.equal(planReviewNotice(undefined), null)
})

test('S8 the board card, the table row and the request sheet show the review highlight', () => {
  const read = (path) => readFileSync(resolve(import.meta.dirname, path), 'utf8')
  assert.match(read('../src/components/reenrollment/RequestBoard.tsx'), /planReviewBadge\(row\) && <Badge variant="warning"/)
  assert.match(read('../src/pages/ReenrollmentPage.tsx'), /planReviewBadge\(row\) && <p className="mt-1"><Badge variant="warning"/)
  const sheet = read('../src/components/reenrollment/RequestSheet.tsx')
  assert.match(sheet, /planReviewNotice\(data\?\.snapshot\.plans\?\.semester\)/)
  assert.match(sheet, /\{planReview && \(\s*<Alert variant="warning" role="alert">/)
})

test('S25 the board never says only the student can annul, nor that every annulment was the student\'s', () => {
  for (const [from, to] of [['pendiente', 'anulada'], ['observada', 'anulada'], ['realizada', 'anulada'], ['anulada', 'pendiente']]) {
    assert.doesNotMatch(dropAction(from, to).reason, /estudiante/i, `${from} to ${to}`)
  }
  assert.equal(dropAction('pendiente', 'anulada').reason, 'El tablero no anula solicitudes: ábrela y usa «Anular».')
  assert.equal(dropAction('realizada', 'anulada').reason, 'Para anular una rematrícula realizada, ábrela, reábrela como pendiente y usa «Anular».')
  assert.equal(dropAction('anulada', 'pendiente').reason, 'La solicitud está anulada y el tablero no la mueve: ábrela para ver si se puede reabrir.')
})

test('C22 a move that takes a ticket from somebody else says who had it', () => {
  const ana = { id: 2, full_name: 'Ana Pérez' }
  assert.equal(takenFromNote(ana, { userId: 1 }), 'Antes estaba a cargo de Ana Pérez; ahora está a tu cargo.')
  assert.equal(takenFromNote(ana, { userId: 1, freed: true }), 'Antes estaba a cargo de Ana Pérez; quedó sin responsable.')
  assert.equal(takenFromNote(ana, { userId: 2 }), null)
  assert.equal(takenFromNote(null, { userId: 1 }), null)
  assert.equal(takenFromNote(undefined, { userId: 1 }), null)
})

test('C22 every board move and every sheet action that moves a ticket tells who had it', () => {
  const read = (path) => readFileSync(resolve(import.meta.dirname, '../src/components', path), 'utf8')
  for (const file of [
    'reenrollment/RequestBoard.tsx', 'reenrollment/RequestSheet.tsx', 'reenrollment/AnnulRequestForm.tsx',
    'reenrollment/changes/ChangeSheet.tsx', 'intensive/IntensiveBoard.tsx', 'intensive/TicketSheet.tsx',
    'financial-tickets/FinancialBoard.tsx', 'financial-tickets/FinancialTicketSheet.tsx',
  ]) assert.match(read(file), /useTakenFrom\(\)/, file)
})
