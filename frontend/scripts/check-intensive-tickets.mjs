// intensive-tickets S1, S3, S4, S6 (staff UI): class dates and weekly blocks, minimum enrollment and the close decision,
// enrollment tickets of a course and across courses.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import {
  blockLabel,
  blockProblems,
  classesLabel,
  emptyBlock,
  sortBlocks,
  weekdayLabel,
} from '../src/lib/intensiveCourses.ts'
import {
  completeBlockReason,
  INTENSIVE_COLUMN_LABELS,
  canDragTicket,
  emptyTicketFilters,
  heldText,
  intensiveColumnFilters,
  intensiveColumns,
  intensiveDropAction,
  observationBlockReason,
  observationReady,
  reopenBlockReason,
  ticketPagination,
  ticketPaymentNote,
  ticketPaymentAmount,
  ticketPaymentBadge,
  ticketPaymentTone,
  ticketQueryParams,
  withTicketFilter,
} from '../src/lib/intensiveTickets.ts'

const root = resolve(import.meta.dirname, '..')
const read = (path) => readFileSync(resolve(root, path), 'utf8')

const block = (over = {}) => ({ ...emptyBlock('k'), weekday: '1', start_time: '08:00', end_time: '10:00', ...over })
const ticket = (over = {}) => ({
  id: 41, course: { id: 7, term_code: 'VER/2027', subject: { id: 1, code: 'BIO 0100', name: 'Biología' } },
  student: { id: 9, full_name: 'Valeria Mamani', document_number: '7654321' }, status: 'pendiente', observation: null,
  payment: { status: 'pagado', amount: 1600, plantilla: 'VERANO 2027' }, assignee: null,
  enrolled_at: '2027-01-12T10:00:00', handled_at: null, ...over,
})

// ── S1 · class dates and weekly blocks ─────────────────────────────────────────────────────────

test('S1 weekdays run Lunes to Sábado and a block reads «Lun 08:00–10:00 · A-101»', () => {
  assert.equal(weekdayLabel(1), 'Lunes')
  assert.equal(weekdayLabel('6'), 'Sábado')
  assert.equal(weekdayLabel(7), '')
  assert.equal(blockLabel({ weekday: 1, start_time: '08:00', end_time: '10:00', classroom: { id: 4, code: 'A-101', name: 'Aula 101' } }), 'Lun 08:00–10:00 · A-101')
  assert.equal(blockLabel({ weekday: 6, start_time: '14:30', end_time: '16:00', classroom: null }), 'Sáb 14:30–16:00')
  const sorted = sortBlocks([{ weekday: 3, start_time: '08:00' }, { weekday: 1, start_time: '10:00' }, { weekday: 1, start_time: '08:00' }])
  assert.deepEqual(sorted.map((b) => `${b.weekday}-${b.start_time}`), ['1-08:00', '1-10:00', '3-08:00'])
})

test('S1 classes without dates read «Fechas por definir»', () => {
  assert.equal(classesLabel({ classes_start_on: null, classes_end_on: null }), 'Fechas por definir')
  assert.equal(classesLabel({ classes_start_on: '2027-01-25', classes_end_on: '2027-02-26' }), '25/01 al 26/02')
})

test('S1 a block needs a day and times with the start before the end', () => {
  assert.deepEqual(blockProblems([block()]), [null])
  assert.match(blockProblems([block({ weekday: '' })])[0] ?? '', /día/i)
  assert.match(blockProblems([block({ start_time: '' })])[0] ?? '', /hora/i)
  assert.match(blockProblems([block({ end_time: '' })])[0] ?? '', /hora/i)
  assert.equal(blockProblems([block({ start_time: '10:00', end_time: '10:00' })])[0], 'La hora de inicio debe ser anterior a la de fin')
  assert.equal(blockProblems([block({ start_time: '11:00', end_time: '10:00' })])[0], 'La hora de inicio debe ser anterior a la de fin')
})

test('S1 blocks of the same day must not overlap; touching ones and other days are fine', () => {
  const rows = [block({ key: 'a' }), block({ key: 'b', start_time: '09:00', end_time: '11:00' })]
  assert.deepEqual(blockProblems(rows), [null, 'Se superpone con el bloque 1 (Lunes)'])
  assert.deepEqual(blockProblems([block(), block({ start_time: '10:00', end_time: '12:00' })]), [null, null])
  assert.deepEqual(blockProblems([block(), block({ weekday: '2', start_time: '09:00', end_time: '11:00' })]), [null, null])
  // an invalid row never reports an overlap
  assert.equal(blockProblems([block(), block({ start_time: '11:00', end_time: '09:00' })])[1], 'La hora de inicio debe ser anterior a la de fin')
})

test('S4 the payment of a ticket reads with its badge, amount, note and tone', () => {
  assert.deepEqual(ticketPaymentBadge({ status: 'pagado', amount: 1600, plantilla: 'X' }), { label: 'Pagado', variant: 'success' })
  assert.deepEqual(ticketPaymentBadge({ status: 'pendiente', amount: 1600, plantilla: 'X' }), { label: 'Pendiente', variant: 'warning' })
  assert.deepEqual(ticketPaymentBadge({ status: 'sin_control', amount: null, plantilla: null }), { label: 'Sin control', variant: 'outline' })
  assert.equal(ticketPaymentAmount({ status: 'pendiente', amount: 1600, plantilla: 'X' }), '1.600 Bs')
  assert.equal(ticketPaymentAmount({ status: 'sin_control', amount: null, plantilla: null }), null)
  assert.equal(ticketPaymentNote({ status: 'pendiente', amount: 1600, plantilla: 'X', label: 'Te falta pagar 1.600 Bs', url: 'https://pagos.upds.edu.bo/' }), 'Te falta pagar 1.600 Bs')
  assert.equal(ticketPaymentNote({ status: 'pagado', amount: 1600, plantilla: 'X' }), null)
  assert.equal(ticketPaymentTone('pagado'), 'success')
  assert.equal(ticketPaymentTone('pendiente'), 'warning')
  assert.equal(ticketPaymentTone('sin_control'), 'neutral')
})

test('S4 realizar is blocked with a reason until the course is closed and the payment is paid', () => {
  assert.equal(completeBlockReason(ticket(), 'closed'), null)
  assert.equal(completeBlockReason(ticket(), undefined), null)
  assert.equal(completeBlockReason(ticket(), 'open'), 'El curso sigue abierto: confírmalo antes de marcar la inscripción como realizada')
  assert.equal(completeBlockReason(ticket(), 'cancelled'), 'El curso fue cancelado')
  assert.match(completeBlockReason(ticket({ payment: { status: 'pendiente', amount: 1600, plantilla: 'X' } }), 'closed') ?? '', /Falta el pago/)
  assert.match(completeBlockReason(ticket({ payment: { status: 'sin_control', amount: null, plantilla: null } }), 'closed') ?? '', /Sin control de pagos/)
  assert.equal(completeBlockReason(ticket({ status: 'realizada' }), 'open'), null)
})

test('S4 observing needs a reason and a message of 5 or more characters; reopening a cancelled course is blocked', () => {
  assert.equal(observationReady('', 'Falta el comprobante'), false)
  assert.equal(observationReady('documentos', 'abc'), false)
  assert.equal(observationReady('otro', '  corto '), true)
  assert.equal(observationReady('pago_pendiente', 'Falta la cuota'), true)
  assert.match(reopenBlockReason(ticket({ status: 'anulada' }), 'cancelled'), /^El curso no se abrió: no se puede reabrir la inscripción/)
  assert.equal(reopenBlockReason(ticket({ status: 'observada' }), 'closed'), null)
  assert.equal(reopenBlockReason(ticket({ status: 'anulada' }), undefined), null)
})

// ── S6 · tickets across courses ────────────────────────────────────────────────────────────────

test('S6 filters travel as term_code, course_id, status, payment and page, dropping the empty ones', () => {
  assert.deepEqual(ticketQueryParams({ term_code: '', course_id: '', status: '', payment: '', search: '', assignee: '', page: 1 }), { page: 1, page_size: 25 })
  assert.deepEqual(ticketQueryParams({ term_code: ' VER/2027', course_id: '7', status: 'pendiente', payment: 'pagado', search: ' Mamani ', assignee: 'me', page: 3 }), {
    term_code: 'VER/2027', course_id: 7, status: 'pendiente', payment: 'pagado', search: 'Mamani', assignee: 'me', page: 3, page_size: 25,
  })
})

test('S6 changing a filter goes back to the first page, changing the page keeps the filters', () => {
  const filters = { term_code: '', course_id: '', status: '', payment: '', search: '', assignee: '', page: 4 }
  assert.deepEqual(withTicketFilter(filters, { status: 'observada' }), { ...filters, status: 'observada', page: 1 })
  assert.equal(withTicketFilter(filters, { term_code: 'VER/2027' }).course_id, '')
  assert.equal(withTicketFilter({ ...filters, course_id: '7' }, { term_code: 'INV/2027' }).course_id, '')
  assert.equal(withTicketFilter({ ...filters, course_id: '7' }, { status: 'realizada' }).course_id, '7')
  assert.equal(withTicketFilter(filters, { page: 2 }).page, 2)
})

test('S6 pagination reads «Página N de M» and knows its neighbours', () => {
  assert.deepEqual(ticketPagination(1, 25, 60), { pages: 3, hasPrev: false, hasNext: true, label: 'Página 1 de 3' })
  assert.deepEqual(ticketPagination(3, 25, 60), { pages: 3, hasPrev: true, hasNext: false, label: 'Página 3 de 3' })
  assert.deepEqual(ticketPagination(1, 25, 0), { pages: 1, hasPrev: false, hasNext: false, label: 'Página 1 de 1' })
})

// ── Structural contract ────────────────────────────────────────────────────────────────────────

test('hooks call the contract paths and refresh the intensive queries', () => {
  const hooks = read('src/api/hooks/useIntensiveTickets.ts')
  assert.match(hooks, /const root = '\/admin\/intensive-courses'/)
  assert.match(hooks, /`\$\{root\}\/\$\{courseId\}\/enrollments`/)
  assert.match(hooks, /`\$\{root\}\/staff`/)
  assert.match(hooks, /`\$\{root\}\/enrollments`/)
  assert.match(hooks, /`\$\{root\}\/enrollments\/\$\{ticketId\}`/)
  assert.match(hooks, /`\$\{root\}\/enrollments\/\$\{id\}\/\$\{action\}`/)
  assert.match(hooks, /`\$\{root\}\/enrollments\/\$\{id\}\/assignee`/)
  // The body says who the screen showed only when taking (check-financial-tickets pins assigneeBody).
  assert.match(hooks, /assigneeBody\(change\)/)
  assert.match(hooks, /`\$\{root\}\/enrollments\/\$\{id\}\/notes`/)
  assert.match(hooks, /const key = \['intensive-courses'\] as const/)
  assert.match(hooks, /invalidateQueries\(\{ queryKey: key \}\)/)
  const courses = read('src/api/hooks/useIntensiveCourses.ts')
  assert.match(courses, /`\$\{root\}\/\$\{id\}\/close`, \{ decision, early \}/)
  assert.match(hooks, /`\$\{root\}\/enrollments\/\$\{id\}\/annul`, \{ reason \}/)
})

test('the course dialog edits dates, the payment deadline, weekly blocks with classrooms and plantilla, without capacity or minimum', () => {
  const dialog = read('src/components/intensive/CourseDialog.tsx')
  const editor = read('src/components/intensive/CourseBlocksEditor.tsx')
  assert.match(dialog, /<CourseBlocksEditor/)
  assert.match(dialog, /htmlFor="course-classes-start"/)
  assert.match(dialog, /htmlFor="course-classes-end"/)
  assert.match(dialog, /htmlFor="course-payment-end"/)
  assert.doesNotMatch(dialog, /course-min|course-capacity/)
  assert.match(dialog, /htmlFor="course-plantilla"/)
  assert.match(dialog, /Nombre exacto de la plantilla en el portal de pagos/)
  assert.match(dialog, /courseFormProblem\(/)
  assert.match(editor, /useAcademicCollection\('classrooms'\)/)
  assert.match(editor, /from '@\/components\/ui\/select'/)
  assert.match(editor, /type="time"/)
  assert.match(editor, /Agregar bloque/)
  assert.match(editor, /Quitar bloque/)
  assert.match(editor, /blockProblems\(/)
  assert.doesNotMatch(editor, /<select/)
})

test('the weekly blocks fieldset can shrink to the dialog and its row labels stay short with a unique accessible name', () => {
  const editor = read('src/components/intensive/CourseBlocksEditor.tsx')
  assert.match(editor, /<fieldset className="[^"]*\bmin-w-0\b[^"]*"/)
  for (const [kind, label] of [['day', 'Día'], ['start', 'Inicio'], ['end', 'Fin'], ['room', 'Aula']]) {
    assert.match(editor, new RegExp(`<Label htmlFor=\\{\`block-${kind}-\\$\\{row\\.key\\}\`\\}>${label}<span className="sr-only"> del bloque \\{number\\}</span></Label>`))
  }
})

test('the close flow offers «Confirmar curso» and «No abrir», each with its consequence before accepting', () => {
  const close = read('src/components/intensive/CloseCourseDialog.tsx')
  const sheet = read('src/components/intensive/CourseSheet.tsx')
  assert.match(close, /ConfirmAlertDialog/)
  assert.match(close, /closeConsequence\(course, numbers, decision\)/)
  assert.match(close, /useClosingNumbers\(/)
  assert.match(close, /tone: decision === 'not_open' \? 'destructive' : 'default'/)
  assert.doesNotMatch(close, /mínimo/)
  assert.match(sheet, /<CloseCourseDialog/)
  assert.match(sheet, /closeOptions\(/)
  assert.match(sheet, /cancel_reason/)
  assert.match(sheet, /classesLabel\(/)
})

test('the ticket sheet reuses the re-enrollment parts without redefining them', () => {
  const sheet = read('src/components/intensive/TicketSheet.tsx')
  assert.match(sheet, /from '@\/components\/reenrollment\/TicketParts'/)
  for (const part of ['STATUS_BAND', 'StatChip', 'SectionHeader', 'SectionCard', 'AssigneeAvatar', 'EVENT_ICONS']) assert.match(sheet, new RegExp(part))
  assert.doesNotMatch(sheet, /const STATUS_BAND|function StatChip|const TONES/)
  assert.match(sheet, /data-status=\{data\?\.status\}/)
  assert.match(sheet, /aria-label="Datos clave"/)
  assert.match(sheet, /aria-label="Historial"/)
  assert.match(sheet, /Marcar como realizada/)
  assert.match(sheet, /Observar/)
  assert.match(sheet, /Reabrir como pendiente/)
  assert.match(sheet, /Tomar/)
  assert.match(sheet, /Agregar nota/)
  assert.match(sheet, /completeBlockReason\(/)
  assert.match(sheet, /useIntensiveStaff\(\)/)
  assert.match(sheet, /payment\.url/)
})

test('the course sheet lists its tickets and the page has a «Solicitudes» tab with the four filters and pagination', () => {
  const sheet = read('src/components/intensive/CourseSheet.tsx')
  const list = read('src/components/intensive/TicketRow.tsx')
  const panel = read('src/components/intensive/TicketsPanel.tsx')
  const page = read('src/pages/IntensiveCoursesPage.tsx')
  assert.match(sheet, /useCourseTickets\(/)
  assert.match(sheet, /<TicketRow/)
  assert.match(sheet, /<TicketSheet/)
  assert.match(list, /ticketPaymentBadge\(/)
  assert.match(list, /ticketStatusView\(/)
  assert.match(panel, /<TermFilterSelect id="ticket-filter-term"/)
  assert.match(panel, /id="ticket-filter-course"/)
  assert.match(panel, /id="ticket-filter-status"/)
  assert.match(panel, /id="ticket-filter-payment"/)
  assert.match(panel, /id="ticket-filter-assignee"/)
  assert.match(panel, /htmlFor="ticket-filter-search"/)
  assert.match(panel, /<Label htmlFor=\{id\}>\{label\}<\/Label>/)
  assert.match(panel, /ticketPagination\(/)
  assert.match(panel, /<TicketSheet/)
  assert.match(page, /<TabsTrigger value="courses">Cursos<\/TabsTrigger>/)
  assert.match(page, /<TabsTrigger value="tickets">Solicitudes<\/TabsTrigger>/)
  assert.match(page, /<TicketsPanel/)
  assert.match(page, /openingView\(/)
  assert.match(page, /courseStatusView\(/)
  assert.match(page, /value: 'cancelled', label: 'No abiertos'/)
})

test('the staff UI keeps off the files owned by other tasks', () => {
  for (const path of ['src/components/intensive/TicketSheet.tsx', 'src/components/intensive/TicketsPanel.tsx', 'src/lib/intensiveTickets.ts']) {
    assert.doesNotMatch(read(path), /student-portal|StudentIntensive/)
  }
})

// ux-wave1-safety S9 (EST M-10, M-13): disabled actions say why next to the button.
test('S9 M-13 a decision that is off says why next to its button', () => {
  const sheet = read('src/components/intensive/CourseSheet.tsx')
  assert.match(sheet, /<DisabledReason id="close-block-reason"/)
  assert.match(sheet, /aria-describedby=\{blockedReason \? 'close-block-reason' : undefined\}/)
})

test('S9 M-10 observing a ticket tells what is missing before «Enviar observación» turns on', () => {
  assert.equal(observationBlockReason('', ''), 'Elige el motivo para enviar la observación.')
  assert.equal(observationBlockReason('', 'Falta el comprobante'), 'Elige el motivo para enviar la observación.')
  assert.equal(observationBlockReason('pago_pendiente', ''), 'Escribe el mensaje para el estudiante (al menos 5 caracteres).')
  assert.equal(observationBlockReason('pago_pendiente', '  ab '), 'Escribe el mensaje para el estudiante (al menos 5 caracteres).')
  assert.equal(observationBlockReason('pago_pendiente', 'Falta el comprobante'), null)
  for (const reason of ['', 'pago_pendiente']) for (const message of ['', 'abcd', 'abcde']) {
    assert.equal(observationBlockReason(reason, message) === null, observationReady(reason, message))
  }
  const sheet = read('src/components/intensive/TicketSheet.tsx')
  assert.match(sheet, /observationBlockReason\(reason, message\)/)
  assert.match(sheet, /<DisabledReason id="observe-block-reason"/)
  assert.match(sheet, /disabled=\{handle\.isPending \|\| !observationReady\(reason, message\)\}/)
})

test('S9 M-10 «Abrir curso» shows its blocking problem next to the button, not in the scrolling panel', () => {
  const dialog = read('src/components/intensive/CourseDialog.tsx')
  assert.match(dialog, /<DisabledReason id="course-block-reason">\{problem\}<\/DisabledReason>/)
  assert.match(dialog, /aria-describedby=\{problem \? 'course-block-reason' : undefined\}/)
  assert.doesNotMatch(dialog, /\{problem && <p className="text-sm text-muted-foreground">/)
  // the disabled rule is unchanged
  assert.match(dialog, /disabled=\{problem !== null\}/)
})

test('S9 M-10 the shared DisabledReason is a status line with an icon', () => {
  const part = read('src/components/shared/DisabledReason.tsx')
  assert.match(part, /export function DisabledReason\b/)
  assert.match(part, /role="status"/)
  assert.match(part, /aria-hidden/)
})

// T19 S53: the board of intensive course requests.
const boardTicket = (status, payment = 'pagado', over = {}) => ({ status, payment: { status: payment }, ...over })

test('S53 the columns are the states of a request, «Anulada» only when asked', () => {
  assert.deepEqual(intensiveColumns(false).map((column) => INTENSIVE_COLUMN_LABELS[column]), ['Esperando pago', 'Pendiente', 'Observada', 'Realizada'])
  assert.deepEqual(intensiveColumns(true).at(-1), 'anulada')
  const filters = { ...emptyTicketFilters(), status: 'realizada', course_id: '7', assignee: 'me', search: 'ana', page: 3 }
  assert.deepEqual(intensiveColumnFilters('observada', filters), { ...filters, status: 'observada', page: 1 })
})

test('S53 a drop does only what the sheet of the request allows', () => {
  const drop = (ticket, to, course = 'closed') => intensiveDropAction(ticket, to, course)
  assert.deepEqual(drop(boardTicket('pendiente'), 'realizada'), { kind: 'complete' })
  assert.deepEqual(drop(boardTicket('pendiente'), 'observada'), { kind: 'observe' })
  assert.deepEqual(drop(boardTicket('observada'), 'pendiente'), { kind: 'reopen' })
  assert.deepEqual(drop(boardTicket('realizada'), 'pendiente'), { kind: 'reopen' })
  assert.deepEqual(drop(boardTicket('anulada'), 'pendiente'), { kind: 'reopen' })
  assert.deepEqual(drop(boardTicket('pendiente'), 'pendiente'), { kind: 'none' })
  const refused = (ticket, to, reason, course) => {
    const action = drop(ticket, to, course)
    assert.equal(action.kind, 'refuse', `${ticket.status} -> ${to}`)
    assert.match(action.reason, reason)
  }
  refused(boardTicket('por_pagar'), 'pendiente', /las mueve el pago/)
  for (const status of ['pendiente', 'observada', 'realizada', 'anulada']) refused(boardTicket(status), 'por_pagar', /las mueve el pago/)
  refused(boardTicket('pendiente'), 'anulada', /«Anular»/)
  refused(boardTicket('observada'), 'realizada', /Reábrela como pendiente/)
  refused(boardTicket('realizada'), 'observada', /Reábrela como pendiente/)
  refused(boardTicket('anulada'), 'realizada', /Primero reábrela/)
  refused(boardTicket('anulada', 'pendiente'), 'pendiente', /pago registrado/)
  refused(boardTicket('anulada'), 'pendiente', /El curso no se abrió/, 'cancelled')
  // «Realizada» is blocked as the sheet blocks it
  refused(boardTicket('pendiente'), 'realizada', /El curso sigue abierto/, 'open')
  refused(boardTicket('pendiente', 'pendiente'), 'realizada', /Falta el pago/)
})

test('S53 only the cards that can go somewhere by hand are draggable, and a held one says why', () => {
  assert.equal(canDragTicket(boardTicket('por_pagar')), false)
  assert.equal(canDragTicket(boardTicket('pendiente')), true)
  assert.equal(canDragTicket(boardTicket('anulada')), true)
  assert.equal(canDragTicket(boardTicket('anulada', 'pendiente')), false)
  assert.equal(heldText({ held_by_document: true }), 'Detenida por su documento')
  assert.equal(heldText({ held_by_document: false }), null)
})
