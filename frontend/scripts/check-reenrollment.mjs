import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import {
  OBSERVATION_REASONS,
  accountStatus,
  blockedRequirement,
  credentialsCsv,
  electiveSlotLabel,
  electivesSummary,
  exportPath,
  formatBs,
  formatImportTime,
  importRefusal,
  importSummary,
  inboxQueryParams,
  lastImportLabel,
  manualReviewText,
  paymentBadge,
  paymentBlockReason,
  paymentPeriodLabel,
  paymentPeriodPayload,
  requestStatus,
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
    ['documentos_migracion', 'Documentos de migración'],
    ['pago_pendiente', 'Pago pendiente'],
    ['otro', 'Otro'],
  ])
})

test('portal account status covers every state', () => {
  assert.deepEqual(accountStatus(null), { label: 'Sin cuenta', variant: 'outline' })
  const base = { is_active: true, must_change_password: false, temporary_issued_at: null, last_login: null }
  assert.deepEqual(accountStatus(base), { label: 'Activa', variant: 'success' })
  assert.deepEqual(accountStatus({ ...base, must_change_password: true }), { label: 'Con clave temporal', variant: 'warning' })
  assert.deepEqual(accountStatus({ ...base, is_active: false, must_change_password: true }), { label: 'Deshabilitada', variant: 'error' })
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
  assert.equal(paymentBlockReason({ status: 'sin_configurar', reasons: ['Importá el reporte del portal de pagos antes de completar rematrículas'] }),
    'Importá el reporte del portal de pagos antes de completar rematrículas')
  assert.equal(paymentBlockReason({ status: 'sin_configurar', reasons: [] }),
    'Configurá el período de pago de la ventana antes de completar rematrículas')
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
  assert.equal(paymentPeriodLabel({ year: 2026, period: 2 }), 'Año 2026 · Periodo 2')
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

test('an import result is summarised in one line', () => {
  assert.equal(importSummary({ filas_leidas: 40, nuevas: 30, actualizadas: 4, pagadas_nuevas: 12 }),
    '40 fila(s) leída(s) · 30 nueva(s) · 4 actualizada(s) · 12 pagada(s) nueva(s)')
})

test('a refused report keeps its message and row errors; other errors are not refusals', () => {
  const refused = { response: { status: 422, data: { message: 'El reporte tiene filas inválidas: no se importó nada', errors: [
    { row: 3, message: 'Monto inválido' }, { row: 'x', message: 'ignorada' }, { row: 9, message: 'Estado de pago desconocido' },
  ] } } }
  assert.deepEqual(importRefusal(refused), {
    message: 'El reporte tiene filas inválidas: no se importó nada',
    errors: [{ row: 3, message: 'Monto inválido' }, { row: 9, message: 'Estado de pago desconocido' }],
  })
  assert.deepEqual(importRefusal({ response: { status: 422, data: { message: 'El archivo está vacío', errors: [] } } }),
    { message: 'El archivo está vacío', errors: [] })
  assert.equal(importRefusal({ response: { status: 413, data: { detail: 'El archivo supera el límite de 10 MB' } } }), null)
  assert.equal(importRefusal({ response: { status: 422, data: { detail: [{ msg: 'x' }] } } }), null)
  assert.equal(importRefusal(new Error('network')), null)
})

test('the student reads their payment state, what is missing and when the report was imported', () => {
  const updated = 'Último reporte importado el 09/12/2026 12:30'
  const base = { manual_review: [], last_import_at: '2026-12-09T16:30:00' }
  assert.deepEqual(studentPaymentCopy({ ...base, status: 'al_dia', reasons: [] }),
    { tone: 'ok', title: 'Tus pagos están al día', reasons: [], updated })
  assert.deepEqual(studentPaymentCopy({ ...base, status: 'no_al_dia', reasons: ['Cuota 1 de P-2027 sin pagar'] }),
    { tone: 'bad', title: 'Tenés pagos pendientes', reasons: ['Cuota 1 de P-2027 sin pagar'], updated })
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

test('the admin sheet and the student page download the server PDF receipt and the inbox exports to Excel', () => {
  const root = resolve(import.meta.dirname, '..')
  const read = (path) => readFileSync(resolve(root, path), 'utf8')
  const sheet = read('src/components/reenrollment/RequestSheet.tsx')
  assert.match(sheet, /useDownloadRequestReceipt\(/)
  assert.ok(sheet.includes('Descargar comprobante (PDF)'))
  const admin = read('src/api/hooks/useReenrollment.ts')
  assert.match(admin, /\/requests\/\$\{[^}]+\}\/receipt\.pdf/)
  const student = read('src/api/hooks/useStudentPortal.ts')
  assert.match(student, /'\/reenrollment\/receipt\.pdf'/)
  assert.match(student, /studentApi\.get\([^)]*responseType: 'blob'/)
  const studentPage = read('src/pages/student/StudentReenrollmentPage.tsx')
  assert.match(studentPage, /<ReceiptDownload\b/)
  assert.ok(read('src/components/student/reenrollment/ReceiptDownload.tsx').includes('Descargar comprobante (PDF)'))
  const page = read('src/pages/ReenrollmentPage.tsx')
  assert.match(page, /useExportRequests\(/)
  assert.match(admin, /exportPath\(windowId, filters\)/)
  assert.ok(page.includes('Exportar Excel'))
})
