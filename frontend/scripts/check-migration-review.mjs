import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import {
  APPROVAL_FIRST_STEP,
  DEFAULT_PAGE_SIZE,
  LATE_AFTER_MINUTES,
  QUEUE_ENDPOINT,
  QUEUE_FILTERS,
  REJECTION_TEMPLATES,
  SHORTCUT_LEGEND,
  ZOOM_STEPS,
  addMonths,
  SETTINGS_LIMITS,
  approvalDates,
  approvalEffect,
  boliviaDay,
  decidedBy,
  proofExpiry,
  readFields,
  settingProblem,
  ticketTitle,
  boliviaTime,
  approvedToast,
  decisionProblem,
  effectiveBadge,
  emptyQueueMessage,
  expiryProblem,
  expiryText,
  fitLayout,
  isLate,
  nextItemId,
  pageRange,
  parseApiDate,
  queueParams,
  rejectedToast,
  requestBadge,
  resolveExpiry,
  rowAge,
  semesterLabel,
  shortcutFor,
  stepZoom,
  turn,
  waitingMinutes,
  waitingText,
  ALTERNATIVE_SHORT,
  KIND_FILTERS,
  SIDE_LABELS,
  documentSides,
  hasOptionalExpiry,
  rejectionTemplates,
  sideFile,
} from '../src/lib/migrationReviewQueue.ts'
import { reasonProblem } from '../src/lib/migrationSubmissions.ts'

const root = resolve(import.meta.dirname, '..')
const raw = (path) => readFileSync(resolve(root, path), 'utf8')

// ---- S9 pure helpers -------------------------------------------------------------------------------------------------

test('the queue filters are the six filters of the API, «Con ticket» next to «En revisión»', () => {
  assert.deepEqual(QUEUE_FILTERS.map((filter) => filter.value), ['en_revision', 'con_ticket', 'rechazado', 'aprobado', 'por_vencer', 'vencido'])
  assert.deepEqual(QUEUE_FILTERS.map((filter) => filter.label), ['En revisión', 'Con ticket', 'Rechazados', 'Aprobados', 'Por vencer', 'Vencidos'])
  assert.equal(QUEUE_ENDPOINT, '/admin/migration-documents/review-queue')
})

test('the query params are the status, the trimmed search, the page and the page size; an empty search is not sent', () => {
  assert.deepEqual(queueParams({ status: 'en_revision', search: '  ana  ', page: 2 }), {
    status: 'en_revision', search: 'ana', page: 2, page_size: DEFAULT_PAGE_SIZE,
  })
  const plain = queueParams({ status: 'vencido', search: '   ', page: 1, pageSize: 20 })
  assert.deepEqual(plain, { status: 'vencido', page: 1, page_size: 20 })
  assert.equal('search' in plain, false)
})

test('every effective status has its Spanish badge: expired and expiring are distinct from approved', () => {
  assert.deepEqual(effectiveBadge('en_revision'), { label: 'En revisión', variant: 'warning', icon: 'clock' })
  assert.deepEqual(effectiveBadge('rechazado'), { label: 'Rechazado', variant: 'error', icon: 'x' })
  assert.deepEqual(effectiveBadge('aprobado'), { label: 'Aprobado', variant: 'success', icon: 'check' })
  assert.deepEqual(effectiveBadge('por_vencer'), { label: 'Por vencer', variant: 'warning', icon: 'clock' })
  assert.deepEqual(effectiveBadge('vencido'), { label: 'Vencido', variant: 'error', icon: 'alert' })
})

test('the waiting time reads in minutes, hours and days; after two days the row is late', () => {
  const now = Date.parse('2026-12-14T10:30:00Z')
  assert.equal(waitingMinutes('2026-12-14T10:25:00', now), 5)
  assert.equal(waitingText('2026-12-14T10:30:00', now), 'hace un momento')
  assert.equal(waitingText('2026-12-14T10:25:00', now), 'hace 5 min')
  assert.equal(waitingText('2026-12-14T07:30:00', now), 'hace 3 h')
  assert.equal(waitingText('2026-12-13T10:00:00', now), 'hace 1 día')
  assert.equal(waitingText('2026-12-11T10:30:00', now), 'hace 3 días')
  assert.equal(LATE_AFTER_MINUTES, 2880)
  assert.equal(isLate({ effective_status: 'en_revision', waiting_since: '2026-12-12T10:30:00' }, now), false, 'exactly two days is not late yet')
  assert.equal(isLate({ effective_status: 'en_revision', waiting_since: '2026-12-12T10:29:00' }, now), true)
  assert.equal(isLate({ effective_status: 'rechazado', waiting_since: '2026-12-01T10:00:00' }, now), false, 'only documents in review wait')
})

test('timestamps without an offset are UTC: the waiting time and the dates do not drift four hours in Bolivia', () => {
  const instant = Date.UTC(2026, 11, 14, 10, 30)
  assert.equal(parseApiDate('2026-12-14T10:30:00'), instant)
  assert.equal(parseApiDate('2026-12-14T10:30:00Z'), instant)
  assert.equal(parseApiDate('2026-12-14T10:30:00+00:00'), instant)
  assert.equal(parseApiDate('2026-12-14T06:30:00-04:00'), instant)
  assert.equal(parseApiDate('2026-12-14T10:30:00.123456'), instant + 123, 'the microseconds of the API are accepted')
  assert.equal(parseApiDate('2026-12-14'), Date.UTC(2026, 11, 14))
  assert.equal(waitingMinutes('2026-12-14T05:30:00', instant), 300)
  assert.equal(waitingText('2026-12-14T05:30:00', instant), 'hace 5 h')
  assert.equal(waitingText('2026-12-11T10:30:00', instant), 'hace 3 días')
  assert.equal(boliviaDay('2026-12-10T02:00:00'), '2026-12-09', 'two in the morning UTC is still the day before in Bolivia')
  assert.equal(boliviaTime('2026-12-10T02:00:00'), '22:00')
  assert.equal(boliviaDay('2026-12-10T08:48:00'), '2026-12-10')
  assert.equal(boliviaTime('2026-12-10T08:48:00'), '04:48')
  const rejected = { waiting_since: '2026-12-01T10:00:00', effective_status: 'rechazado', expires_on: null }
  assert.deepEqual(rowAge({ ...rejected, reviewed_at: '2026-12-10T02:00:00' }, '2026-12-14', instant), { text: 'rechazado 09/12/2026', late: false })
})

test('expiry text counts calendar days: expired, expiring within 30 days, later and without expiry', () => {
  assert.equal(expiryText(null, '2026-12-14'), 'sin vencimiento')
  assert.equal(expiryText('2026-12-10', '2026-12-14'), 'Vencido hace 4 días')
  assert.equal(expiryText('2026-12-13', '2026-12-14'), 'Vencido hace 1 día')
  assert.equal(expiryText('2026-12-14', '2026-12-14'), 'Vence hoy')
  assert.equal(expiryText('2026-12-15', '2026-12-14'), 'Vence en 1 día')
  assert.equal(expiryText('2027-01-13', '2026-12-14'), 'Vence en 30 días')
  assert.equal(expiryText('2027-01-14', '2026-12-14'), 'Vence 14/01/2027')
})

test('the row shows the waiting time (late in review), the rejection date or the expiry', () => {
  const now = Date.parse('2026-12-14T10:30:00Z')
  const base = { waiting_since: '2026-12-12T09:00:00', reviewed_at: null, expires_on: null, effective_status: 'en_revision' }
  assert.deepEqual(rowAge(base, '2026-12-14', now), { text: 'Espera 2 días', late: true })
  assert.deepEqual(rowAge({ ...base, waiting_since: '2026-12-14T09:30:00' }, '2026-12-14', now), { text: 'hace 1 h', late: false })
  assert.deepEqual(rowAge({ ...base, effective_status: 'rechazado', reviewed_at: '2026-12-10T08:48:00' }, '2026-12-14', now), { text: 'rechazado 10/12/2026', late: false })
  assert.deepEqual(rowAge({ ...base, effective_status: 'por_vencer', expires_on: '2026-12-20' }, '2026-12-14', now), { text: 'Vence en 6 días', late: false })
  assert.deepEqual(rowAge({ ...base, effective_status: 'aprobado' }, '2026-12-14', now), { text: 'sin vencimiento', late: false })
})

test('after a decision the next document is the one after it, then the first left; none when the queue is empty', () => {
  const items = [{ id: 1 }, { id: 2 }, { id: 3 }]
  assert.equal(nextItemId(items, 1), 2)
  assert.equal(nextItemId(items, 2), 3)
  assert.equal(nextItemId(items, 3), 1)
  assert.equal(nextItemId([{ id: 7 }], 7), null)
  assert.equal(nextItemId([], 7), null)
  assert.equal(nextItemId(items, 99), 1, 'a document that is not in the list starts from the top')
})

test('months are added keeping the day, or the last day of a shorter month', () => {
  assert.equal(addMonths('2026-12-14', 6), '2027-06-14')
  assert.equal(addMonths('2026-12-14', 12), '2027-12-14')
  assert.equal(addMonths('2026-08-31', 6), '2027-02-28')
  assert.equal(addMonths('2028-02-29', 12), '2029-02-28')
})

test('the expiry is an explicit choice that resolves to a date or to none; past dates are refused', () => {
  const today = '2026-12-14'
  assert.equal(resolveExpiry({ kind: 'none' }, today), null)
  assert.equal(resolveExpiry({ kind: 'months', months: 6 }, today), '2027-06-14')
  assert.equal(resolveExpiry({ kind: 'months', months: 12 }, today), '2027-12-14')
  assert.equal(resolveExpiry({ kind: 'date', date: '2027-03-31' }, today), '2027-03-31')
  assert.equal(expiryProblem(null, today), 'Elige cómo vence el documento.')
  assert.equal(expiryProblem({ kind: 'none' }, today), null)
  assert.equal(expiryProblem({ kind: 'months', months: 6 }, today), null)
  assert.equal(expiryProblem({ kind: 'date', date: '' }, today), 'Elige una fecha de vencimiento.')
  assert.equal(expiryProblem({ kind: 'date', date: '2026-12-13' }, today), 'La fecha de vencimiento no puede ser anterior a hoy (14/12/2026).')
  assert.equal(expiryProblem({ kind: 'date', date: '2026-12-14' }, today), null, 'today is allowed')
  assert.equal(expiryProblem({ kind: 'date', date: '2027-02-30' }, today), 'La fecha de vencimiento no es válida.')
})

test('the rejection templates are editable messages the backend accepts', () => {
  assert.deepEqual(REJECTION_TEMPLATES.map((template) => template.label), [
    'Imagen borrosa', 'Documento incompleto', 'Nombre no coincide', 'Vencido', 'Archivo equivocado', 'No se abre',
  ])
  assert.equal(new Set(REJECTION_TEMPLATES.map((template) => template.id)).size, REJECTION_TEMPLATES.length)
  assert.equal(REJECTION_TEMPLATES[0].text, 'Imagen borrosa, no se leen los datos del documento. Vuelve a tomarla con buena luz y sin reflejos.')
  for (const template of REJECTION_TEMPLATES) assert.equal(reasonProblem(template.text), null, template.label)
})

test('the decision needs a mode; approving needs a seen document and an expiry, rejecting a reason of 5 or more characters', () => {
  const today = '2026-12-14'
  const base = { mode: null, expiry: null, reason: '', today, previewBlocked: false }
  assert.equal(decisionProblem(base), 'Elige aprobar o rechazar.')
  assert.equal(decisionProblem({ ...base, mode: 'approve' }), 'Elige cómo vence el documento.')
  assert.equal(decisionProblem({ ...base, mode: 'approve', expiry: { kind: 'none' } }), null)
  assert.equal(decisionProblem({ ...base, mode: 'approve', expiry: { kind: 'none' }, previewBlocked: true }), APPROVAL_FIRST_STEP)
  assert.equal(decisionProblem({ ...base, mode: 'reject', reason: 'abc' }), 'El motivo debe tener al menos 5 caracteres.')
  assert.equal(decisionProblem({ ...base, mode: 'reject', reason: '  Foto borrosa ' }), null)
  assert.equal(decisionProblem({ ...base, mode: 'reject', reason: 'Foto borrosa', previewBlocked: true }), null, 'a failed preview never blocks a rejection')
  assert.match(APPROVAL_FIRST_STEP, /^Aprobar requiere ver el documento/)
})

test('keyboard shortcuts: J/K, A, R, zoom, rotate and search fire outside inputs and ignore modifiers', () => {
  const press = (key, extra = {}) => shortcutFor({ key, target: { tagName: 'BUTTON' }, ...extra })
  assert.equal(press('j'), 'next')
  assert.equal(press('J'), 'next')
  assert.equal(press('k'), 'prev')
  assert.equal(press('a'), 'approve')
  assert.equal(press('r'), 'reject')
  assert.equal(press('+'), 'zoomIn')
  assert.equal(press('='), 'zoomIn')
  assert.equal(press('-'), 'zoomOut')
  assert.equal(press('0'), 'zoomFit')
  assert.equal(press('['), 'rotateLeft')
  assert.equal(press(']'), 'rotateRight')
  assert.equal(press('/'), 'search')
  assert.equal(press('x'), null)
  assert.equal(press('r', { ctrlKey: true }), null, 'Ctrl+R stays the browser reload')
  assert.equal(press('a', { metaKey: true }), null)
  assert.equal(press('j', { altKey: true }), null)
  assert.equal(shortcutFor({ key: 'j', target: null }), 'next', 'no focused element')
  assert.equal(shortcutFor({ key: 'j', target: { tagName: 'INPUT', type: 'checkbox' } }), 'next', 'a checkbox is not typing')
})

test('keyboard shortcuts never fire while typing; only Esc and Ctrl+Enter work in a field', () => {
  for (const tagName of ['INPUT', 'TEXTAREA', 'SELECT']) {
    const target = { tagName, type: 'text' }
    for (const key of ['j', 'k', 'a', 'r', '+', '-', '0', '[', ']', '/']) assert.equal(shortcutFor({ key, target }), null, `${tagName} ${key}`)
    assert.equal(shortcutFor({ key: 'Escape', target }), 'cancel')
    assert.equal(shortcutFor({ key: 'Enter', ctrlKey: true, target }), 'submit')
    assert.equal(shortcutFor({ key: 'Enter', metaKey: true, target }), 'submit')
    assert.equal(shortcutFor({ key: 'Enter', target }), null, 'a plain Enter belongs to the field')
  }
  assert.equal(shortcutFor({ key: 'j', target: { tagName: 'DIV', isContentEditable: true } }), null)
  assert.equal(shortcutFor({ key: 'a', target: { tagName: 'INPUT', type: 'date' } }), null)
  assert.equal(shortcutFor({ key: 'Escape', target: { tagName: 'BUTTON' } }), 'cancel')
})

test('the visible legend lists every shortcut', () => {
  assert.deepEqual(SHORTCUT_LEGEND, [
    { keys: ['J', 'K'], label: 'siguiente / anterior' },
    { keys: ['A'], label: 'aprobar' },
    { keys: ['R'], label: 'rechazar' },
    { keys: ['Ctrl', 'Enter'], label: 'confirmar' },
    { keys: ['Esc'], label: 'cancelar' },
    { keys: ['+', '−', '0'], label: 'zoom' },
    { keys: ['[', ']'], label: 'girar' },
    { keys: ['/'], label: 'buscar' },
  ])
})

test('zoom moves through fixed steps and stays between 50% and 300%; rotation turns by quarters', () => {
  assert.deepEqual(ZOOM_STEPS, [50, 75, 100, 125, 150, 200, 300])
  assert.equal(stepZoom(100, 1), 125)
  assert.equal(stepZoom(100, -1), 75)
  assert.equal(stepZoom(300, 1), 300)
  assert.equal(stepZoom(50, -1), 50)
  assert.equal(stepZoom(110, 1), 125, 'an off-step zoom snaps to the nearest step first')
  assert.equal(turn(0, 1), 90)
  assert.equal(turn(270, 1), 0)
  assert.equal(turn(0, -1), 270)
})

test('the image fits the view at 100% (never enlarged) and the layout swaps width and height when rotated', () => {
  const viewport = { w: 640, h: 440 }
  const wide = fitLayout({ natural: { w: 1600, h: 800 }, rotation: 0, zoom: 100, viewport })
  assert.equal(wide.scale, 600 / 1600)
  assert.equal(wide.boxW, 600)
  assert.equal(wide.boxH, 300)
  const turned = fitLayout({ natural: { w: 1600, h: 800 }, rotation: 90, zoom: 100, viewport })
  assert.equal(turned.boxW, 800 * turned.scale)
  assert.equal(turned.boxH, 1600 * turned.scale)
  assert.equal(turned.scale, 400 / 1600)
  const small = fitLayout({ natural: { w: 200, h: 100 }, rotation: 0, zoom: 100, viewport })
  assert.equal(small.scale, 1)
  const zoomed = fitLayout({ natural: { w: 1600, h: 800 }, rotation: 0, zoom: 200, viewport })
  assert.equal(zoomed.scale, (600 / 1600) * 2)
})

test('the student context labels the semester, the re-enrollment request and whether it is blocked by migration', () => {
  assert.equal(semesterLabel(3), '3.º semestre')
  assert.equal(semesterLabel(null), 'Semestre sin definir')
  // Without a request the number is the last semester studied, not the one being enrolled.
  assert.equal(semesterLabel(2, true), '2.º semestre cursado')
  assert.equal(semesterLabel(null, true), 'Semestre sin definir')
  assert.deepEqual(requestBadge({ request_status: null, blocked_by_migration: true }), { label: 'Rematrícula bloqueada', variant: 'error' })
  assert.deepEqual(requestBadge({ request_status: null, blocked_by_migration: false }), { label: 'Sin solicitud', variant: 'outline' })
  assert.deepEqual(requestBadge({ request_status: 'pendiente', blocked_by_migration: false }), { label: 'Solicitud pendiente', variant: 'warning' })
  assert.deepEqual(requestBadge({ request_status: 'observada', blocked_by_migration: false }), { label: 'Solicitud observada', variant: 'error' })
  assert.deepEqual(requestBadge({ request_status: 'realizada', blocked_by_migration: false }), { label: 'Rematrícula realizada', variant: 'success' })
  assert.deepEqual(requestBadge({ request_status: 'pendiente', blocked_by_migration: true }), { label: 'Solicitud pendiente · bloqueada por migración', variant: 'error' })
})

test('the final-decision warning says what the decision causes for this student', () => {
  const item = (request_status, blocked_by_migration) => ({ student: { full_name: 'Ana Carolina Ferreira' }, reenrollment: { request_status, blocked_by_migration } })
  assert.equal(approvalEffect(item(null, true), 'approve'), 'Habilita la rematrícula de Ana: se envía sola a Registro cuando su pago esté validado.')
  // A request Registro already has is not sent again.
  assert.match(approvalEffect(item('pendiente', true), 'approve'), /Quita el aviso «Migración pendiente»/)
  assert.equal(approvalEffect(item('realizada', false), 'approve'), 'Sin efecto en la rematrícula: ya fue realizada.')
  assert.equal(approvalEffect(item('pendiente', false), 'approve'), 'Quita el aviso «Migración pendiente»: Registro podrá marcar su solicitud como realizada.')
  assert.equal(approvalEffect(item(null, false), 'approve'), 'El estudiante queda regularizado con este documento mientras esté vigente.')
  assert.equal(approvalEffect(item(null, true), 'reject'), 'El estudiante verá este motivo en su portal y podrá volver a subir el documento.')
})

test('the toast after a decision names the student and the next document, or says the queue is up to date', () => {
  assert.deepEqual(approvedToast('Ana Ferreira', '2027-06-14', 'Joao Lima'), { title: 'Ana Ferreira aprobado, vence 14/06/2027', description: 'Siguiente: Joao Lima.' })
  assert.deepEqual(approvedToast('Ana Ferreira', null, null), { title: 'Ana Ferreira aprobado, sin vencimiento', description: 'Bandeja al día.' })
  assert.deepEqual(rejectedToast('Ana Ferreira', 'Joao Lima'), { title: 'Ana Ferreira rechazado', description: 'El estudiante verá el motivo y podrá volver a subir. Siguiente: Joao Lima.' })
  assert.deepEqual(rejectedToast('Ana Ferreira', null), { title: 'Ana Ferreira rechazado', description: 'El estudiante verá el motivo y podrá volver a subir. Bandeja al día.' })
})

test('the empty states: whole queue up to date, per status, and search without results', () => {
  assert.deepEqual(emptyQueueMessage('en_revision', { search: '', reviewedCount: 0 }), { title: 'Bandeja al día', text: 'No quedan documentos en revisión.' })
  assert.deepEqual(emptyQueueMessage('en_revision', { search: '', reviewedCount: 3 }), { title: 'Bandeja al día', text: 'No quedan documentos en revisión. Revisaste 3 en esta sesión.' })
  assert.deepEqual(emptyQueueMessage('rechazado', { search: '', reviewedCount: 0 }), { title: 'Sin rechazados', text: 'No hay documentos rechazados.' })
  assert.deepEqual(emptyQueueMessage('vencido', { search: '', reviewedCount: 0 }), { title: 'Sin documentos vencidos', text: 'Ningún documento aprobado está vencido.' })
  assert.deepEqual(emptyQueueMessage('por_vencer', { search: '', reviewedCount: 0 }).title, 'Sin documentos por vencer')
  assert.deepEqual(emptyQueueMessage('aprobado', { search: 'ana', reviewedCount: 0 }), { title: 'Sin resultados', text: 'Ningún documento de «Aprobados» coincide con «ana».' })
})

test('the pager reads «1–50 de 120»', () => {
  assert.deepEqual(pageRange(1, 50, 120), { from: 1, to: 50, pages: 3 })
  assert.deepEqual(pageRange(3, 50, 120), { from: 101, to: 120, pages: 3 })
  assert.deepEqual(pageRange(1, 50, 0), { from: 0, to: 0, pages: 1 })
})

// ---- ai-migratory-review S1, S2, S6, S8: tickets, proof validity, decision source and settings -----------------------

test('S1: «Con ticket» has its own empty state and the ticket says where it comes from', () => {
  assert.deepEqual(emptyQueueMessage('con_ticket', { search: '', reviewedCount: 0 }), { title: 'Sin tickets', text: 'Ningún documento en revisión tiene un ticket abierto.' })
  assert.equal(emptyQueueMessage('con_ticket', { search: 'ana', reviewedCount: 0 }).text, 'Ningún documento de «Con ticket» coincide con «ana».')
  assert.equal(ticketTitle('verificacion'), 'Necesita que lo revise una persona')
  assert.equal(ticketTitle('reapertura'), 'Registro reabrió la revisión')
})

test('S1/S5: the data read is shown next to the registered data; missing and uncertain values are said', () => {
  const item = { alternative: 'constancia_tramite', student: { full_name: 'Valeria Quispe Mamani' } }
  const extracted = { document_type: 'constancia_tramite', holder_name: '<b>Valeria</b> Quispe', issued_on: '2026-12-01', expires_on: null, uncertain: ['holder_name'] }
  assert.deepEqual(readFields(item, extracted), [
    { label: 'Tipo', read: 'Hoja de entrada a trámite', registered: 'Hoja de entrada a trámite', uncertain: false },
    { label: 'Titular', read: '<b>Valeria</b> Quispe', registered: 'Valeria Quispe Mamani', uncertain: true },
    { label: 'Emisión', read: '01/12/2026', registered: null, uncertain: false },
    { label: 'Vencimiento', read: null, registered: null, uncertain: false },
  ])
  const nothing = readFields(item, { document_type: 'otro', holder_name: null, issued_on: null, expires_on: null })
  assert.equal(nothing[0].read, 'Otro documento')
  assert.equal(nothing[1].read, null)
  assert.equal(readFields(item, {})[0].read, null)
})

test('S2: a proof expires the issue date plus the configured days, or the upload date without it', () => {
  assert.deepEqual(proofExpiry({ issuedOn: '2026-12-01', uploadedOn: '2026-12-10', validityDays: 90 }), { expiresOn: '2027-03-01', fromUpload: false })
  assert.deepEqual(proofExpiry({ issuedOn: '', uploadedOn: '2026-12-10', validityDays: 30 }), { expiresOn: '2027-01-09', fromUpload: true })
  assert.deepEqual(proofExpiry({ issuedOn: '2028-02-28', uploadedOn: '2028-03-01', validityDays: 1 }), { expiresOn: '2028-02-29', fromUpload: false })
})

test('S2: approving a constancia needs no expiry; a future issue date or an already expired result is refused', () => {
  const today = '2026-12-14'
  const proof = { issuedOn: '', uploadedOn: '2026-12-10', validityDays: 90 }
  const base = { mode: 'approve', expiry: null, reason: '', today, previewBlocked: false, proof }
  assert.equal(decisionProblem(base), null)
  assert.equal(decisionProblem({ ...base, proof: { ...proof, issuedOn: '2026-12-15' } }), 'La fecha de emisión no puede ser futura.')
  assert.equal(decisionProblem({ ...base, proof: { ...proof, issuedOn: '2026-12-14' } }), null, 'issued today is allowed')
  assert.equal(decisionProblem({ ...base, proof: { ...proof, issuedOn: '2026-09-15' } }), null, 'expiring today is still valid')
  assert.equal(decisionProblem({ ...base, proof: { ...proof, issuedOn: '2026-09-14' } }), 'La constancia ya venció según la vigencia configurada; indica la fecha de vencimiento.')
  assert.equal(decisionProblem({ ...base, proof: { ...proof, issuedOn: '2026-09-14' }, expiry: { kind: 'date', date: '2027-01-01' } }), null, 'an explicit expiry wins')
  assert.equal(decisionProblem({ ...base, expiry: { kind: 'date', date: '2026-12-13' } }), 'La fecha de vencimiento no puede ser anterior a hoy (14/12/2026).')
  assert.equal(decisionProblem({ ...base, previewBlocked: true }), APPROVAL_FIRST_STEP)
})

test('S2: the dates sent are the explicit expiry and, only for a constancia, the issue date', () => {
  const today = '2026-12-14'
  assert.deepEqual(approvalDates({ alternative: 'constancia_tramite', expiry: null, issuedOn: '2026-12-01', today }), { expiresOn: null, issuedOn: '2026-12-01' })
  assert.deepEqual(approvalDates({ alternative: 'constancia_tramite', expiry: { kind: 'months', months: 6 }, issuedOn: '', today }), { expiresOn: '2027-06-14', issuedOn: null })
  assert.deepEqual(approvalDates({ alternative: 'visto_fronterizo', expiry: { kind: 'none' }, issuedOn: '2026-12-01', today }), { expiresOn: null, issuedOn: null })
})

test('S6: a decision says whether Registro or the automatic verification took it', () => {
  assert.equal(decidedBy({ decision_source: 'registro', reviewed_by_name: 'Rosa Registro' }), 'Registro (Rosa Registro)')
  assert.equal(decidedBy({ decision_source: 'registro', reviewed_by_name: null }), 'Registro')
  assert.equal(decidedBy({ decision_source: 'automatica', reviewed_by_name: null }), 'la verificación automática')
})

test('S2/S8: the settings accept whole numbers inside their ranges', () => {
  assert.deepEqual(SETTINGS_LIMITS, { proof_validity_days: [1, 365], daily_upload_limit: [1, 20] })
  for (const value of ['1', '90', '365']) assert.equal(settingProblem('proof_validity_days', value), null, value)
  for (const value of ['1', '20']) assert.equal(settingProblem('daily_upload_limit', value), null, value)
  for (const value of ['', '0', '366', '1.5', '-3', 'abc']) assert.equal(settingProblem('proof_validity_days', value), 'Escribe un número entero entre 1 y 365.', value)
  assert.equal(settingProblem('daily_upload_limit', '21'), 'Escribe un número entero entre 1 y 20.')
})

test('S7/S8: reopen and settings go through the API, inside shared dialogs, and the extracted text is never HTML', () => {
  const hooks = raw('src/api/hooks/useMigrationDocuments.ts')
  assert.match(hooks, /\/reopen`, \{ reason:/)
  assert.match(hooks, /\.put<ReviewSettings>\(`\$\{root\}\/settings`/)
  assert.match(raw('src/components/migration-documents/ReopenDialog.tsx'), /@\/components\/ui\/alert-dialog/)
  assert.match(raw('src/components/migration-documents/ReviewSettingsDialog.tsx'), /@\/components\/ui\/dialog/)
  assert.match(raw('src/components/migration-documents/ReviewWorkspace.tsx'), /\[role="alertdialog"\]/, 'shortcuts stay quiet inside the reopen dialog')
  for (const name of ['TicketPanel', 'ReopenDialog', 'ReviewSettingsDialog']) {
    const source = raw(`src/components/migration-documents/${name}.tsx`)
    assert.doesNotMatch(source, /dangerouslySetInnerHTML|<select\b/, name)
  }
})

// ---- structural contract: what the page, the hooks and the components must keep ------------------------------------------

test('the page splits «Documentos subidos» (default) and «Tipos de documento» with the shared Tabs', () => {
  const page = raw('src/pages/MigrationDocumentsPage.tsx')
  assert.match(page, /from '@\/components\/ui\/tabs'/)
  assert.match(page, /<Tabs\b[^>]*defaultValue="uploaded"|<Tabs\b[^>]*value=\{tab\}/)
  assert.match(page, /type Tab = 'uploaded' \| 'types'/)
  assert.match(page, /useState<Tab>\('uploaded'\)/, 'the review queue is the default tab')
  assert.match(page, /<TabsTrigger value="uploaded">Documentos subidos<\/TabsTrigger>/)
  assert.match(page, /<TabsTrigger value="types">Tipos de documento<\/TabsTrigger>/)
  assert.match(page, /<ReviewWorkspace view=\{view\} onViewChange=\{setView\} \/>/)
  assert.match(page, /useState<'list' \| 'detail'>\('list'\)/, 'the page knows when a phone shows the detail')
  assert.match(page, /hideChrome && 'max-lg:hidden'/, 'the header and the tabs step aside for the detail on a phone')
  assert.match(page, /<DocumentTypesPanel \/>/)
  assert.doesNotMatch(page, /SubmissionList/, 'the old flat list is gone from the page')
})

test('the types management moved as it was: new type form, rename, expiry flag, order, deactivate and reactivate', () => {
  const panel = raw('src/components/migration-documents/DocumentTypesPanel.tsx')
  for (const text of [
    'Nuevo documento', 'Agregar documento', 'Tiene vencimiento', 'Renombrar', 'Desactivar', 'Reactivar', 'Todavía no definiste documentos',
    'Los documentos desactivados dejan de exigirse pero conservan lo ya registrado.',
    'El orden de esta lista es el que se usa al nombrar los documentos pendientes.',
  ]) assert.ok(panel.includes(text), text)
  for (const hook of ['useMigrationDocumentTypes', 'useSaveMigrationDocumentType', 'useDeactivateMigrationDocumentType']) assert.ok(panel.includes(hook), hook)
  assert.match(panel, /aria-label=\{`Subir \$\{item\.name\}`\}/)
  assert.match(panel, /aria-label=\{`Bajar \$\{item\.name\}`\}/)
})

test('the queue hook reads the review-queue endpoint with the typed params and keeps the previous page while loading', () => {
  const hook = raw('src/api/hooks/useMigrationReviewQueue.ts')
  assert.match(hook, /from '@\/lib\/migrationReviewQueue'/)
  assert.match(hook, /QUEUE_ENDPOINT/)
  assert.match(hook, /queueParams\(/)
  assert.match(hook, /keepPreviousData/)
  assert.match(hook, /queryKey: \[\.\.\.MIGRATION_DOCUMENTS_KEY, 'review-queue'/, 'under the migration-documents key so a review refreshes it')
  const documents = raw('src/api/hooks/useMigrationDocuments.ts')
  assert.match(documents, /export const MIGRATION_DOCUMENTS_KEY/)
  assert.match(documents, /export async function fetchStaffSubmissionFile/)
})

test('the workspace reuses the existing approve and reject mutation and the file endpoint', () => {
  const workspace = raw('src/components/migration-documents/ReviewWorkspace.tsx')
  assert.match(workspace, /useReviewSubmission\(\)/)
  assert.match(workspace, /action: 'approve'/)
  assert.match(workspace, /action: 'reject'/)
  assert.match(workspace, /reviewToasts\.add\(/, 'the SIPAD toast announces the decision')
  assert.match(workspace, /<ToastProvider position="top-center" toastManager=\{reviewToasts\}>/, 'its own provider keeps the toast off the action buttons')
  assert.match(workspace, /if \(action !== 'cancel'\) event\.preventDefault\(\)/, 'a shortcut key is never typed into the field it focuses')
  assert.match(workspace, /shortcutFor\(/)
  assert.match(workspace, /addEventListener\('keydown'/)
  assert.match(workspace, /nextItemId\(/)
  assert.match(workspace, /getTodayInBolivia\(/)
  const hook = raw('src/api/hooks/useMigrationReviewQueue.ts')
  assert.match(hook, /fetchStaffSubmissionFile\(/, 'the preview reads the existing file endpoint with the staff token')
  assert.match(raw('src/components/migration-documents/DocumentViewer.tsx'), /openStaffSubmissionFile\(/, 'download and open in a tab reuse the existing helper')
})

test('the viewer keeps one blob URL alive while the document is selected and revokes it when it changes', () => {
  const hook = raw('src/api/hooks/useMigrationReviewQueue.ts')
  assert.match(hook, /URL\.createObjectURL\(/)
  assert.match(hook, /return \(\) => \{[\s\S]{0,200}URL\.revokeObjectURL/, 'revoked in the effect cleanup')
  assert.match(hook, /\[id, side, slot\]/, 'the URL is rebuilt only when the document, its side or the attempt changes')
  assert.match(hook, /setResult\(null\)/, 'a revoked URL is never shown again when the same document is selected back')
  const viewer = raw('src/components/migration-documents/DocumentViewer.tsx')
  assert.doesNotMatch(viewer, /createObjectURL/, 'the viewer only shows the URL the hook owns')
  assert.match(viewer, /<object\b/, 'PDFs are shown inline')
  assert.match(viewer, /type="application\/pdf"/)
  assert.match(viewer, /<img\b/)
  assert.match(viewer, /No se pudo cargar la vista previa/)
  assert.match(viewer, /role="alert"/)
  assert.match(raw('src/api/hooks/useMigrationDocuments.ts'), /window\.open\(url, '_blank', 'noopener'\)/, 'open in a new tab keeps noopener')
  assert.match(viewer, /Comparar con el registro/)
  for (const label of ['Nombre', 'N.º de documento', 'Nacionalidad', 'Tipo elegido']) assert.ok(viewer.includes(label), label)
  for (const label of ['Alejar', 'Acercar', 'Ajustar a la vista', 'Girar a la izquierda', 'Girar a la derecha', 'Descargar']) assert.ok(viewer.includes(label), label)
  assert.match(viewer, /motion-safe:/, 'the rotation animates only without reduced motion')
})

test('a failed preview blocks approving and keeps rejecting; the panel says why', () => {
  const panel = raw('src/components/migration-documents/DecisionPanel.tsx')
  assert.match(panel, /previewBlocked/)
  assert.match(panel, /aria-describedby=\{previewBlocked \? 'approve-needs-preview' : undefined\}/)
  assert.match(panel, /<p id="approve-needs-preview"/, 'the reason sits in the footer, always in view next to the button')
  assert.match(panel, /disabled=\{previewBlocked\}/, 'only the approve button is disabled')
})

test('the decision panel has the context chips, the checklist, the explicit expiry, the templates, the final warning and the skip', () => {
  const panel = raw('src/components/migration-documents/DecisionPanel.tsx')
  const copy = panel + raw('src/lib/migrationReviewQueue.ts')
  for (const text of [
    'Verificar antes de decidir', 'El nombre y el número coinciden con el registro', 'Se lee completo, sin cortes ni reflejos',
    'Está vigente y es del tipo elegido', 'Ayuda de revisión: no se guarda ni bloquea la decisión.', 'Sin vencimiento', '6 meses', '1 año',
    'Fecha de vencimiento del documento', 'Mensaje que verá el estudiante', 'Las plantillas se pueden editar.',
    'Si te equivocas, puedes reabrir la revisión después.', 'Saltar sin decidir', 'Aprobar y siguiente', 'Rechazar y siguiente', 'Elige aprobar o rechazar',
    'Contexto del estudiante', 'Rematrícula', 'Pagos',
  ]) assert.ok(copy.includes(text), text)
  assert.match(panel, /Mínimo \{MIN_REASON_LENGTH\} caracteres/, 'the minimum is the backend one (5)')
  assert.match(panel, /rejectionTemplates\(item\.alternative, item\.sides\)/)
  assert.match(panel, /type="date"/)
  assert.match(panel, /min=\{today\}/, 'the date picker offers no past day')
  assert.match(panel, /role="alert"/)
  assert.match(panel, /aria-live="polite"/)
  assert.match(panel, /aria-pressed/)
  assert.match(panel, /<Textarea\b/)
  assert.match(panel, /paymentBadge\(/, 'the payment chip is the one the re-enrollment inbox shows')
  assert.match(panel, /maxLength/)
})

test('the queue pane has counters, search, loading, error, empty and per-row waiting state', () => {
  const pane = raw('src/components/migration-documents/ReviewQueuePane.tsx')
  const copy = pane + raw('src/lib/migrationReviewQueue.ts')
  for (const text of [
    'Filtrar por estado', 'Buscar por nombre o número de documento', 'Nombre o N.º de documento', 'Cargando documentos',
    'No se pudieron cargar los documentos subidos.', 'Reintentar', 'Todavía no hay documentos subidos', 'Borrar búsqueda', 'Más antiguos primero',
  ]) assert.ok(copy.includes(text), text)
  assert.match(pane, /aria-pressed=\{/)
  assert.match(pane, /aria-current=/)
  assert.match(pane, /type="search"/)
  assert.match(pane, /role="status"/)
  assert.match(pane, /<Alert variant="error">/, 'the shared Alert announces itself with role="alert"')
  assert.match(pane, /aria-live="polite"/)
  assert.match(pane, /rowAge\(/)
  assert.match(pane, /<EffectiveBadge status=\{item\.effective_status\}/)
  assert.match(pane, /QUEUE_FILTERS/)
  assert.match(pane, /<Skeleton\b/)
})

test('the workspace is a queue → detail flow on phones, with a back button and a fixed-height desktop area', () => {
  const workspace = raw('src/components/migration-documents/ReviewWorkspace.tsx')
  assert.match(workspace, /view: ReviewView/)
  assert.match(workspace, /max-lg:hidden/)
  assert.match(workspace, /lg:hidden/, 'the back button only exists on phones')
  assert.match(workspace, /Bandeja<\/Button>/)
  assert.match(workspace, /<ShortcutLegend \/>/)
  assert.match(workspace, /@container/, 'the viewer and the decision sit side by side only when there is room')
  const legend = raw('src/components/migration-documents/ShortcutLegend.tsx')
  assert.match(legend, /SHORTCUT_LEGEND/)
  assert.match(legend, /<Kbd\b/)
  assert.match(legend, /aria-label="Atajos de teclado"/)
  assert.match(legend, /max-lg:hidden|hidden lg:flex/, 'the legend is for keyboards: it is hidden on phones')
})

test('focus moves to the next document after a decision and to the detail when it is the only visible pane', () => {
  const workspace = raw('src/components/migration-documents/ReviewWorkspace.tsx')
  assert.match(workspace, /\.focus\(\)/)
  assert.match(workspace, /data-row-id/)
  assert.match(workspace, /data-detail-heading/)
  assert.match(raw('src/components/migration-documents/DecisionPanel.tsx'), /data-detail-heading tabIndex=\{-1\}/)
})

test('the components use SIPAD tokens and primitives: no raw palette colours and no native select', () => {
  for (const name of ['ReviewWorkspace', 'ReviewQueuePane', 'ReviewBadges', 'DocumentViewer', 'DecisionPanel', 'ShortcutLegend', 'DocumentTypesPanel']) {
    const source = raw(`src/components/migration-documents/${name}.tsx`)
    assert.doesNotMatch(source, /\b(?:bg|text|border|ring|fill|stroke)-(?:emerald|green|red|amber|yellow|blue|slate|gray|zinc|stone|violet|sky|cyan)-\d/, `${name} uses a raw palette colour`)
    assert.doesNotMatch(source, /<select\b/, `${name} uses a native select`)
    assert.doesNotMatch(source, /dangerouslySetInnerHTML/, name)
  }
})

test('the components never cut an API timestamp with slice: dates and times go through the UTC → Bolivia helpers', () => {
  for (const name of ['ReviewWorkspace', 'ReviewQueuePane', 'DocumentViewer', 'DecisionPanel']) {
    const source = raw(`src/components/migration-documents/${name}.tsx`)
    assert.doesNotMatch(source, /(?:created_at|reviewed_at|waiting_since)\.slice\(/, name)
  }
  assert.match(raw('src/components/migration-documents/DocumentViewer.tsx'), /boliviaDate\(item\.created_at\)/)
  assert.match(raw('src/components/migration-documents/DecisionPanel.tsx'), /boliviaDate\(item\.reviewed_at\)/)
})

// ---- enrollment-order S1: the cédula in the same queue -----------------------------------------------------------------

test('S1: the kind filter is sent only when it narrows the queue', () => {
  assert.deepEqual(KIND_FILTERS.map((filter) => [filter.value, filter.label]), [['all', 'Todos'], ['migratorio', 'Migratorios'], ['cedula', 'Cédulas']])
  assert.equal('kind' in queueParams({ status: 'en_revision', search: '', page: 1, kind: 'all' }), false)
  assert.equal(queueParams({ status: 'en_revision', search: '', page: 1, kind: 'cedula' }).kind, 'cedula')
})

test('S1: the cédula has its own name, rejection templates and effect, and the migratory texts stay', () => {
  assert.equal(ALTERNATIVE_SHORT.cedula_identidad, 'Cédula de identidad')
  const cedula = rejectionTemplates('cedula_identidad').map((template) => template.text).join(' ')
  assert.doesNotMatch(cedula, /migratorio|trámite|tres alternativas/)
  assert.match(cedula, /cédula/)
  assert.deepEqual(rejectionTemplates('constancia_tramite', 1), REJECTION_TEMPLATES)
  const item = { alternative: 'cedula_identidad', student: { full_name: 'Ana Pérez' }, reenrollment: { request_status: null, blocked_by_migration: false } }
  assert.equal(approvalEffect(item, 'approve'), 'La cédula queda aprobada para su rematrícula y sus cursos intensivos.')
})

test('C19: a two-sided migratory document offers «Falta un lado»; a one-file one never asks for two sides', () => {
  for (const alternative of ['visto_fronterizo', 'documento_mercosur']) {
    const missing = rejectionTemplates(alternative, 2).find((template) => template.label === 'Falta un lado')
    assert.equal(missing?.text, 'Falta una cara del documento o está cortada. Sube el anverso y el reverso completos.')
    assert.deepEqual(rejectionTemplates(alternative, 2).map((template) => template.id), REJECTION_TEMPLATES.map((template) => template.id))
  }
  const sheet = rejectionTemplates('constancia_tramite', 1)
  assert.equal(sheet.some((template) => template.label === 'Falta un lado'), false)
  assert.doesNotMatch(sheet.map((template) => template.text).join(' '), /anverso|reverso/)
})

test('S1: a cédula is approved without an expiry, computed or chosen; a given date is still checked', () => {
  const base = { mode: 'approve', expiry: null, reason: '', today: '2026-12-24', previewBlocked: false }
  assert.equal(decisionProblem({ ...base, optionalExpiry: true }), null)
  assert.equal(decisionProblem(base), 'Elige cómo vence el documento.')
  assert.match(decisionProblem({ ...base, optionalExpiry: true, expiry: { kind: 'date', date: '2026-01-01' } }), /anterior a hoy/)
  assert.equal(decisionProblem({ ...base, optionalExpiry: true, previewBlocked: true }), APPROVAL_FIRST_STEP)
  assert.equal(hasOptionalExpiry('cedula_identidad'), true)
  assert.equal(hasOptionalExpiry('documento_mercosur'), false)
})

test('S1: the sides of a cédula are named and each has its own file', () => {
  assert.deepEqual(documentSides({ has_back: false }), ['front'])
  assert.deepEqual(documentSides({ has_back: true }), ['front', 'back'])
  assert.equal(SIDE_LABELS.front, 'Anverso')
  assert.equal(SIDE_LABELS.back, 'Reverso')
  const item = { original_name: 'a.jpg', content_type: 'image/jpeg', size_bytes: 1, back_original_name: 'r.pdf', back_content_type: 'application/pdf', back_size_bytes: 2 }
  assert.deepEqual(sideFile(item, 'back'), { original_name: 'r.pdf', content_type: 'application/pdf', size_bytes: 2 })
  assert.deepEqual(sideFile(item, 'front'), { original_name: 'a.jpg', content_type: 'image/jpeg', size_bytes: 1 })
})

test('S1 a link to the review opens the queue on that document', async () => {
  const { queueLinkFromParams, reviewQueuePath } = await import('../src/lib/migrationReviewQueue.ts')
  const document = (status, expires_on = null, submission_id = 12) => ({ kind: 'cedula', status, expires_on, submission_id })
  const path = (value) => reviewQueuePath(value, 'I-77 1', '2026-12-24')
  assert.equal(path(document('en_revision')), '/migration-documents?status=en_revision&search=I-77+1&submission=12')
  assert.match(path(document('aprobado')), /status=aprobado/)
  assert.match(path(document('aprobado', '2027-01-23')), /status=por_vencer/)
  assert.match(path(document('aprobado', '2027-01-24')), /status=aprobado/)
  assert.match(path(document('rechazado')), /status=rechazado/)
  assert.match(path(document('vencido', '2026-01-01')), /status=vencido/)
  // Nothing uploaded decides it: there is nothing to open in the queue.
  assert.equal(path(document('sin_documento', null, null)), null)
  assert.equal(path(document('aprobado', null, null)), null)

  assert.deepEqual(queueLinkFromParams(new URLSearchParams('status=vencido&search=I-77+1&submission=12')), { status: 'vencido', search: 'I-77 1', selectedId: 12 })
  assert.deepEqual(queueLinkFromParams(new URLSearchParams('')), { status: 'en_revision', search: '', selectedId: null })
  assert.deepEqual(queueLinkFromParams(new URLSearchParams('status=otro&submission=abc')), { status: 'en_revision', search: '', selectedId: null })
})
