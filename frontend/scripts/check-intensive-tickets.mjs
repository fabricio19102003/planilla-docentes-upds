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
  closeBlockReason,
  closeBody,
  closeNeedsDecision,
  closeReady,
  emptyBlock,
  emptyStaffCourseForm,
  minEnrollmentLabel,
  minEnrollmentNotice,
  sortBlocks,
  staffCourseFormFrom,
  staffCourseFormProblem,
  staffCoursePayload,
  staffCourseQueryParams,
  staffCourseStatus,
  staffCourseUpdatePayload,
  weekdayLabel,
} from '../src/lib/intensiveCourses.ts'
import {
  completeBlockReason,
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
const goodForm = () => ({
  ...emptyStaffCourseForm(), term_code: 'VER/2027', subject_code: 'BIO 0100', teacher_ci: '123', capacity: '30',
  enrollment_starts_on: '2027-01-10', enrollment_ends_on: '2027-01-20', classes_start_on: '2027-01-25', classes_end_on: '2027-02-26',
  blocks: [block()], payment_plantilla: 'VERANO 2027',
})
const course = (over = {}) => ({
  id: 7, term_code: 'VER/2027', subject: { id: 1, code: 'BIO 0100', name: 'Biología' }, teacher: { ci: '123', full_name: 'Ana Docente' },
  capacity: 30, enrolled: 3, free: 27, is_full: false, enrollment_starts_on: '2027-01-10', enrollment_ends_on: '2027-01-20',
  is_enrollment_open: true, theory_hours: 48, practice_hours: 16, status: 'open', price: { amount: 1600, is_final: false },
  teacher_pay: 2000, closed_at: null, classes_start_on: '2027-01-25', classes_end_on: '2027-02-26',
  blocks: [{ id: 1, weekday: 1, start_time: '08:00', end_time: '10:00', classroom: { id: 4, code: 'A-101', name: 'Aula 101' } }],
  min_enrolled: 5, below_minimum: true, payment_plantilla: 'VERANO 2027', cancel_reason: null, ...over,
})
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

test('S1 the form starts with a minimum of 5 and without plantilla or blocks', () => {
  const form = emptyStaffCourseForm()
  assert.equal(form.min_enrolled, '5')
  assert.equal(form.payment_plantilla, '')
  assert.deepEqual(form.blocks, [])
  assert.equal(form.classes_start_on, '')
})

test('S1 the course form validates dates, blocks, minimum and keeps the previous rules', () => {
  const form = goodForm()
  assert.equal(staffCourseFormProblem(form, 'create'), null)
  assert.match(staffCourseFormProblem({ ...form, teacher_ci: '' }, 'create') ?? '', /docente/i)
  // class dates and blocks are optional (legacy courses have none) but dates come in pairs and blocks need them
  assert.match(staffCourseFormProblem({ ...form, classes_start_on: '' }, 'create') ?? '', /fechas de clases/i)
  assert.match(staffCourseFormProblem({ ...form, classes_end_on: '' }, 'create') ?? '', /fechas de clases/i)
  assert.equal(staffCourseFormProblem({ ...form, classes_start_on: '', classes_end_on: '', blocks: [] }, 'create'), null)
  assert.equal(staffCourseFormProblem({ ...form, classes_start_on: '', classes_end_on: '' }, 'create'), 'Indica las fechas de clases para cargar el horario semanal')
  assert.equal(staffCourseFormProblem({ ...form, classes_end_on: '2027-01-24' }, 'create'), 'La fecha de fin de las clases debe ser igual o posterior a la de inicio')
  assert.equal(staffCourseFormProblem({ ...form, classes_start_on: '2027-01-09', classes_end_on: '2027-02-01' }, 'create'), 'Las clases no pueden empezar antes de que abra la inscripción')
  assert.equal(staffCourseFormProblem({ ...form, classes_start_on: '2027-01-10' }, 'create'), null)
  assert.equal(staffCourseFormProblem({ ...form, blocks: [] }, 'create'), null)
  assert.equal(staffCourseFormProblem({ ...form, blocks: [block({ start_time: '10:00', end_time: '09:00' })] }, 'create'), 'Bloque 1: La hora de inicio debe ser anterior a la de fin')
  assert.match(staffCourseFormProblem({ ...form, theory_hours: '48', practice_hours: '16', blocks: [block(), block({ start_time: '09:00', end_time: '11:00' })] }, 'edit') ?? '', /^Bloque 2: Se superpone/)
  assert.match(staffCourseFormProblem({ ...form, min_enrolled: '0' }, 'create') ?? '', /mínimo de inscritos/i)
  assert.match(staffCourseFormProblem({ ...form, min_enrolled: '' }, 'create') ?? '', /mínimo de inscritos/i)
  assert.match(staffCourseFormProblem({ ...form, min_enrolled: '2.5' }, 'create') ?? '', /mínimo de inscritos/i)
  assert.equal(staffCourseFormProblem({ ...form, min_enrolled: '31' }, 'create'), 'El mínimo de inscritos no puede superar los cupos')
  assert.equal(staffCourseFormProblem({ ...form, min_enrolled: '30' }, 'create'), null)
})

test('S1 the create payload carries dates, blocks, minimum and plantilla', () => {
  const form = { ...goodForm(), blocks: [block({ classroom_id: '4' }), block({ key: 'z', weekday: '6', start_time: '14:00', end_time: '16:00' })], payment_plantilla: '  VERANO 2027 ' }
  assert.deepEqual(staffCoursePayload(form), {
    term_code: 'VER/2027', subject_code: 'BIO 0100', teacher_ci: '123', capacity: 30, enrollment_starts_on: '2027-01-10', enrollment_ends_on: '2027-01-20',
    classes_start_on: '2027-01-25', classes_end_on: '2027-02-26',
    blocks: [{ weekday: 1, start_time: '08:00', end_time: '10:00', classroom_id: 4 }, { weekday: 6, start_time: '14:00', end_time: '16:00' }],
    min_enrolled: 5, payment_plantilla: 'VERANO 2027',
  })
  assert.equal(staffCoursePayload({ ...goodForm(), payment_plantilla: '   ' }).payment_plantilla, null)
  const legacy = staffCoursePayload({ ...goodForm(), classes_start_on: '', classes_end_on: '', blocks: [] })
  assert.equal(legacy.classes_start_on, null)
  assert.equal(legacy.classes_end_on, null)
  assert.deepEqual(legacy.blocks, [])
})

test('S1 the update payload sends the hours and the schedule, never the term or subject', () => {
  const payload = staffCourseUpdatePayload({ ...goodForm(), theory_hours: '48', practice_hours: '16' })
  assert.deepEqual(Object.keys(payload).sort(), [
    'blocks', 'capacity', 'classes_end_on', 'classes_start_on', 'enrollment_ends_on', 'enrollment_starts_on', 'min_enrolled',
    'payment_plantilla', 'practice_hours', 'teacher_ci', 'theory_hours',
  ])
})

test('S1 editing loads the course schedule into the form', () => {
  const form = staffCourseFormFrom(course())
  assert.equal(form.classes_start_on, '2027-01-25')
  assert.equal(form.min_enrolled, '5')
  assert.equal(form.payment_plantilla, 'VERANO 2027')
  assert.equal(form.blocks.length, 1)
  assert.deepEqual({ ...form.blocks[0], key: '' }, { key: '', weekday: '1', start_time: '08:00', end_time: '10:00', classroom_id: '4' })
  assert.equal(staffCourseFormFrom(course({ classes_start_on: null, classes_end_on: null, payment_plantilla: null, blocks: [] })).classes_start_on, '')
  assert.equal(staffCourseFormFrom(course({ payment_plantilla: null })).payment_plantilla, '')
})

// ── S3 · minimum enrollment and the close decision ─────────────────────────────────────────────

test('S3 the minimum reads «N de mínimo M» and warns only while the course is open and below it', () => {
  assert.equal(minEnrollmentLabel({ enrolled: 3, min_enrolled: 5 }), '3 de mínimo 5')
  assert.equal(minEnrollmentNotice(course()), 'Aún no alcanza el mínimo')
  assert.equal(minEnrollmentNotice(course({ below_minimum: false, enrolled: 6 })), null)
  assert.equal(minEnrollmentNotice(course({ status: 'closed' })), null)
  assert.equal(minEnrollmentNotice(course({ status: 'cancelled' })), null)
})

test('S3 closing below the minimum requires choosing confirm or cancel; at the minimum it does not', () => {
  assert.equal(closeNeedsDecision(course()), true)
  assert.equal(closeNeedsDecision(course({ below_minimum: false })), false)
  assert.equal(closeReady(course(), ''), false)
  assert.equal(closeReady(course(), 'confirm'), true)
  assert.equal(closeReady(course(), 'cancel'), true)
  assert.equal(closeReady(course({ below_minimum: false }), ''), true)
  assert.deepEqual(closeBody(course(), 'cancel'), { decision: 'cancel' })
  assert.deepEqual(closeBody(course(), 'confirm'), { decision: 'confirm' })
  assert.deepEqual(closeBody(course({ below_minimum: false }), ''), {})
  assert.deepEqual(closeBody(course({ below_minimum: false }), 'cancel'), {})
})

test('S3 a cancelled course has its own badge and the list filter accepts it', () => {
  assert.deepEqual(staffCourseStatus(course({ status: 'cancelled' }), '2027-01-15'), { label: 'Cancelado', variant: 'error' })
  assert.deepEqual(staffCourseStatus(course({ status: 'closed', is_enrollment_open: false }), '2027-01-15'), { label: 'Cerrado', variant: 'outline' })
  assert.deepEqual(staffCourseStatus(course(), '2027-01-15'), { label: 'Inscripción abierta', variant: 'success' })
  assert.deepEqual(staffCourseQueryParams({ term_code: ' ver/2027', status: 'cancelled' }), { term_code: 'ver/2027', status: 'cancelled' })
  assert.deepEqual(staffCourseQueryParams({ term_code: '', status: '' }), {})
})

// ── S4 · tickets ───────────────────────────────────────────────────────────────────────────────

test('S4 the payment badge tells pagado, pendiente and sin control and shows the amount', () => {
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
  assert.equal(completeBlockReason(ticket(), 'open'), 'El curso sigue abierto: cierra la inscripción para fijar el precio final')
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
  assert.equal(reopenBlockReason(ticket({ status: 'anulada' }), 'cancelled'), 'El curso fue cancelado: la inscripción no se puede reabrir')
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
  assert.match(hooks, /\{ user_id: userId \}/)
  assert.match(hooks, /`\$\{root\}\/enrollments\/\$\{id\}\/notes`/)
  assert.match(hooks, /const key = \['intensive-courses'\] as const/)
  assert.match(hooks, /invalidateQueries\(\{ queryKey: key \}\)/)
  const courses = read('src/api/hooks/useIntensiveCourses.ts')
  assert.match(courses, /`\$\{root\}\/\$\{course\.id\}\/close`/)
  assert.match(courses, /closeBody\(/)
})

test('the course dialog edits dates, weekly blocks with classrooms, minimum and plantilla with the shared Select', () => {
  const dialog = read('src/components/intensive/CourseDialog.tsx')
  const editor = read('src/components/intensive/CourseBlocksEditor.tsx')
  assert.match(dialog, /<CourseBlocksEditor/)
  assert.match(dialog, /htmlFor="course-classes-start"/)
  assert.match(dialog, /htmlFor="course-classes-end"/)
  assert.match(dialog, /htmlFor="course-min"/)
  assert.match(dialog, /htmlFor="course-plantilla"/)
  assert.match(dialog, /Nombre exacto de la plantilla en el portal de pagos/)
  assert.match(dialog, /staffCourseFormProblem\(/)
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

test('the close flow asks for the decision below the minimum and offers a plain confirm otherwise', () => {
  const close = read('src/components/intensive/CloseCourseDialog.tsx')
  const sheet = read('src/components/intensive/CourseSheet.tsx')
  assert.match(close, /closeNeedsDecision\(/)
  assert.match(close, /Confirmar el curso/)
  assert.match(close, /Cancelar el curso/)
  assert.match(close, /Curso cancelado por no alcanzar el mínimo/)
  assert.match(close, /ConfirmAlertDialog/)
  assert.match(close, /role="radiogroup"/)
  assert.match(sheet, /<CloseCourseDialog/)
  assert.match(sheet, /minEnrollmentNotice\(/)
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
  assert.match(list, /requestStatus\(/)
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
  assert.match(page, /minEnrollmentLabel\(/)
  assert.match(page, /staffCourseStatus\(/)
  assert.match(page, /value: 'cancelled', label: 'Cancelados'/)
})

test('the staff UI keeps off the files owned by other tasks', () => {
  for (const path of ['src/components/intensive/TicketSheet.tsx', 'src/components/intensive/TicketsPanel.tsx', 'src/lib/intensiveTickets.ts']) {
    assert.doesNotMatch(read(path), /student-portal|StudentIntensive/)
  }
})

// ux-wave1-safety S9 (EST M-10, M-13): disabled actions say why next to the button; the close options look like options.
test('S9 M-13 closing below the minimum asks for a choice with a visible reason; at the minimum nothing is asked', () => {
  const below = { below_minimum: true }
  const ok = { below_minimum: false }
  assert.equal(closeBlockReason(below, ''), 'Elige una opción para continuar')
  assert.equal(closeBlockReason(below, 'confirm'), null)
  assert.equal(closeBlockReason(below, 'cancel'), null)
  assert.equal(closeBlockReason(ok, ''), null)
  // the reason and the disabled rule always agree
  for (const course of [below, ok]) for (const decision of ['', 'confirm', 'cancel']) {
    assert.equal(closeBlockReason(course, decision) === null, closeReady(course, decision))
  }
})

test('S9 M-13 the decision cards draw a radio indicator and the footer says why the button is off', () => {
  const close = read('src/components/intensive/CloseCourseDialog.tsx')
  assert.match(close, /data-testid="close-radio-indicator"/)
  assert.match(close, /closeBlockReason\(course, decision\)/)
  assert.match(close, /<DisabledReason id="close-block-reason"/)
  assert.match(close, /aria-describedby=\{blockReason \? 'close-block-reason' : undefined\}/)
  // previous behaviour: radiogroup semantics and both consequences stay
  assert.match(close, /role="radiogroup"/)
  assert.match(close, /aria-checked=\{selected\}/)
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
