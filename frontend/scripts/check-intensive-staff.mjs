// enrollment-order S7-S13 (staff): fixed price, opening by paid enrollments, dates, close decision and annulment.
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  annulConsequence, annulProblem, closeConsequence, closeOptions, closingRows, courseFormFrom, courseFormProblem, createPayload, emptyCourseForm,
  openingView, freeNote, plantillaProblem, roomWarning, settingsFormFrom, settingsPayload, settingsProblem, settingsSummary, updatePayload, waitingCounts, withEnrollmentEnd,
} from '../src/lib/intensiveStaff.ts'
import { canReopen, completeBlockReason, reopenBlockReason, ticketStatusView } from '../src/lib/intensiveTickets.ts'

const settings = (over = {}) => ({
  theory_hourly_rate: 80, practice_hourly_rate: 60, price: 1650, enrollment_starts_on: '2027-01-04', enrollment_ends_on: '2027-01-10',
  payment_days: 3, is_configured: true, ...over,
})
const course = (over = {}) => ({
  id: 7, term_code: 'VER/2027', subject: { id: 1, code: 'BIO 0100', name: 'Biología' }, teacher: { ci: '123', full_name: 'Ana Docente' },
  price: 1650, required_enrolled: 4, paid_enrolled: 1, missing_enrolled: 3, is_covered: false, requested: 2, waiting_document_paid: 0,
  enrollment_starts_on: '2027-01-04', enrollment_ends_on: '2027-01-10', payment_ends_on: '2027-01-13', is_enrollment_open: true,
  theory_hours: 51, practice_hours: 34, status: 'open', classes_start_on: null, classes_end_on: null, blocks: [], cancel_reason: null,
  teacher_pay: 6120, final_enrolled: null, room_capacity: null, over_room_capacity: false, free_enrolled: 0, covered_at: null, closed_at: null,
  payment_plantilla: 'CURSO DE VERANO 2027', payment_warning: null, ...over,
})

test('S7 settings are rates, one fixed price, optional dates and payment days', () => {
  const form = settingsFormFrom(settings())
  assert.equal(settingsProblem(form), null)
  assert.deepEqual(settingsPayload(form), {
    theory_hourly_rate: 80, practice_hourly_rate: 60, price: 1650, enrollment_starts_on: '2027-01-04', enrollment_ends_on: '2027-01-10', payment_days: 3,
  })
  assert.equal(settingsPayload({ ...form, enrollment_starts_on: '', enrollment_ends_on: '' }).enrollment_starts_on, null)
  assert.equal(settingsProblem({ ...form, price: '0' }), 'El precio por materia debe ser un número mayor a 0, con hasta 2 decimales.')
  assert.equal(settingsProblem({ ...form, theory_hourly_rate: '' }), 'Indica la tarifa por hora de teoría.')
  assert.equal(settingsProblem({ ...form, enrollment_ends_on: '' }), 'Indica la fecha de inicio y la de fin de inscripciones, o ninguna.')
  assert.equal(settingsProblem({ ...form, enrollment_ends_on: '2027-01-01' }), 'La fecha de fin debe ser igual o posterior a la de inicio.')
  for (const days of ['', '61', '-1']) assert.equal(settingsProblem({ ...form, payment_days: days }), 'Los días para pagar van de 0 a 60.', days)
})

test('S7 the settings line has no margin, minimum or maximum', () => {
  assert.equal(settingsSummary(settings()), 'Precio por materia 1.650 Bs · teoría 80 Bs y práctica 60 Bs por hora · 3 días para pagar')
  assert.match(settingsSummary(settings({ theory_hourly_rate: null })), /^Sin configurar/)
})

test('S8-S9 the course says how many are missing, in singular too, or that it is confirmed', () => {
  assert.deepEqual(openingView(course()), { label: 'Faltan 3 inscritos para abrir el curso', variant: 'warning' })
  assert.deepEqual(openingView(course({ paid_enrolled: 3, missing_enrolled: 1 })), { label: 'Falta 1 inscrito para abrir el curso', variant: 'warning' })
  assert.deepEqual(openingView(course({ paid_enrolled: 4, missing_enrolled: 0, is_covered: true })), { label: 'Mínimo alcanzado', variant: 'success' })
  assert.deepEqual(openingView(course({ is_covered: true, missing_enrolled: 1 })), { label: 'Mínimo alcanzado', variant: 'success' })
  assert.deepEqual(openingView(course({ status: 'closed', is_covered: true, missing_enrolled: 1 })), { label: 'Curso confirmado', variant: 'success' })
  assert.deepEqual(openingView(course({ status: 'cancelled' })), { label: 'No se abrió', variant: 'error' })
})

test('S10 more enrolled than the smallest room is a warning and nothing else', () => {
  assert.equal(roomWarning(course()), null)
  assert.equal(roomWarning(course({ paid_enrolled: 31, room_capacity: 30, over_room_capacity: true })),
    'Hay 31 inscritos y el aula más pequeña del horario tiene 30 lugares.')
})

test('S11 a new course starts with the settings dates and the payment deadline follows the end', () => {
  const form = emptyCourseForm(settings())
  assert.deepEqual([form.enrollment_starts_on, form.enrollment_ends_on, form.payment_ends_on], ['2027-01-04', '2027-01-10', '2027-01-13'])
  assert.equal(withEnrollmentEnd(form, '2027-01-12', 3).payment_ends_on, '2027-01-15')
  assert.equal(withEnrollmentEnd({ ...form, payment_ends_on: '2027-01-20' }, '2027-01-12', 3).payment_ends_on, '2027-01-20')
  assert.equal(emptyCourseForm(settings({ enrollment_starts_on: null, enrollment_ends_on: null })).payment_ends_on, '')
})

test('S7 the course form has no capacity, minimum or margin, and the price only changes on an existing one', () => {
  const form = { ...emptyCourseForm(settings()), term_code: 'VER/2027', subject_code: 'BIO 0100', teacher_ci: '123', payment_plantilla: ' VERANO ' }
  assert.equal(courseFormProblem(form, 'create'), null)
  assert.deepEqual(createPayload(form), {
    term_code: 'VER/2027', subject_code: 'BIO 0100', teacher_ci: '123', enrollment_starts_on: '2027-01-04', enrollment_ends_on: '2027-01-10',
    payment_ends_on: '2027-01-13', classes_start_on: null, classes_end_on: null, blocks: [], payment_plantilla: 'VERANO',
  })
  const edit = courseFormFrom(course())
  assert.equal(edit.price, '1650')
  assert.equal(courseFormProblem(edit, 'edit'), null)
  const updated = updatePayload(edit)
  assert.equal(updated.price, 1650)
  for (const gone of ['capacity', 'min_enrolled', 'term_code', 'subject_code']) assert.ok(!(gone in updated), gone)
  assert.equal(courseFormProblem({ ...edit, price: '' }, 'edit'), 'El precio debe ser un número mayor a 0, con hasta 2 decimales.')
  assert.equal(courseFormProblem({ ...form, payment_ends_on: '2027-01-09' }, 'create'), 'El plazo de pago no puede terminar antes que la inscripción.')
  assert.equal(courseFormProblem({ ...form, enrollment_ends_on: '2027-01-01' }, 'create'), 'La fecha de fin debe ser igual o posterior a la de inicio')
})

test('S13 after the payment deadline both decisions are open', () => {
  const options = closeOptions(course(), '2027-01-14')
  assert.deepEqual([options.confirm.allowed, options.confirm.early, options.not_open.allowed], [true, false, true])
})

test('S13 before the deadline only a covered course can be confirmed', () => {
  const early = closeOptions(course(), '2027-01-13')
  assert.equal(early.confirm.allowed, false)
  assert.match(early.confirm.reason, /13\/01\/2027/)
  assert.equal(early.not_open.allowed, false)
  const covered = closeOptions(course({ paid_enrolled: 4, missing_enrolled: 0 }), '2027-01-11')
  assert.deepEqual([covered.confirm.allowed, covered.confirm.early, covered.not_open.allowed], [true, true, false])
})

test('S13 confirming needs a plantilla while requests wait for payment', () => {
  const options = closeOptions(course({ payment_plantilla: null }), '2027-01-14')
  assert.equal(options.confirm.allowed, false)
  assert.match(options.confirm.reason, /plantilla/)
  assert.equal(options.not_open.allowed, true)
})

// The answer of GET /admin/intensive-courses/{id}/closing.
const numbers = (over = {}) => ({ paid: 1, held_by_document: 0, unpaid: 2, paid_late: 0, tickets_on_confirm: 0, tickets_on_not_open: 1, ...over })

test('S13/S37 each decision says its consequence with the numbers of the server', () => {
  const confirm = closeConsequence(course(), numbers(), 'confirm').join(' ')
  assert.match(confirm, /con 1 inscrito pagado, aunque faltan 3/)
  assert.match(confirm, /2 solicitudes sin pagar: se anulan/)
  assert.doesNotMatch(confirm, /documento|fuera de plazo|ticket/)
  const not = closeConsequence(course(), numbers({ paid: 3, tickets_on_not_open: 3 }), 'not_open').join(' ')
  assert.match(not, /Se abren 3 tickets financieros «Curso no abierto»/)
  assert.match(not, /2 solicitudes sin pagar se anulan/)
  assert.match(not, /aviso/)
})

test('S37 a paid request its document holds is never called unpaid, and its tickets are counted', () => {
  const held = numbers({ paid: 1, held_by_document: 1, unpaid: 0, tickets_on_confirm: 1, tickets_on_not_open: 2 })
  const confirm = closeConsequence(course(), held, 'confirm').join(' ')
  assert.match(confirm, /1 pagó, pero su documento no está aprobado/)
  assert.match(confirm, /Se abre 1 ticket financiero «Pago sin inscripción»/)
  assert.doesNotMatch(confirm, /sin pagar/)
  const not = closeConsequence(course(), held, 'not_open').join(' ')
  assert.match(not, /Se abren 2 tickets financieros «Curso no abierto»/)
  assert.doesNotMatch(not, /sin pagar/)
  assert.match(closeConsequence(course(), numbers({ paid_late: 2 }), 'confirm').join(' '), /2 pagaron fuera de plazo/)
  assert.match(closeConsequence(course(), numbers({ tickets_on_not_open: 0 }), 'not_open').join(' '), /No se abre ningún ticket/)
})

test('S37 the rows of the dialog are the server numbers, the tickets of the chosen decision', () => {
  const given = numbers({ paid: 4, held_by_document: 1, unpaid: 2, paid_late: 3, tickets_on_confirm: 1, tickets_on_not_open: 8 })
  const rows = (decision) => closingRows(given, decision).map((row) => [row.label, row.value])
  assert.deepEqual(rows('confirm'), [
    ['Inscritos que pagaron', '4'], ['Pagaron, frenados por su documento', '1'], ['Pagaron fuera de plazo', '3'],
    ['Sin pagar', '2'], ['Tickets financieros que se abren', '1'],
  ])
  assert.deepEqual(rows('not_open').at(-1), ['Tickets financieros que se abren', '8'])
})

test('S24 annulling asks for a reason and, with a payment, says the ticket, the notice and the block', () => {
  assert.equal(annulProblem('abc'), 'El motivo debe tener entre 5 y 500 caracteres.')
  assert.equal(annulProblem('Pidió la baja'), null)
  for (const ticket of [{ status: 'pendiente', payment: { status: 'pagado' } }, { status: 'por_pagar', payment: { status: 'pagado' } }]) {
    const text = annulConsequence(ticket)
    assert.match(text, /ticket financiero «Pago sin inscripción»/)
    assert.match(text, /aviso/)
    assert.match(text, /no podrá volver a pedir este curso por su cuenta/)
    assert.match(text, /salvo que cierres ese ticket como utilizable/)
  }
  const unpaid = annulConsequence({ status: 'por_pagar', payment: { status: 'pendiente' } })
  assert.doesNotMatch(unpaid, /ticket financiero|volver a pedir/)
})

test('S24 a refused plantilla is a 409 that names it, and nothing else is shown beside that field', () => {
  const refused = (status, detail) => plantillaProblem({ response: { status, data: { detail } } })
  assert.equal(refused(409, 'La plantilla «X» ya la usa otro curso'), 'La plantilla «X» ya la usa otro curso')
  assert.equal(refused(409, 'No se puede cambiar el precio: ya hay estudiantes que pagaron'), null)
  assert.equal(refused(422, 'La plantilla puede tener hasta 80 caracteres'), null)
  assert.equal(plantillaProblem(null), null)
})

test('S30 a request that already paid is never «Esperando pago»', () => {
  assert.equal(ticketStatusView('por_pagar', 'pagado').label, 'En espera')
  assert.equal(ticketStatusView('por_pagar', 'pendiente').label, 'Esperando pago')
  assert.equal(ticketStatusView('pendiente', 'pagado').label, ticketStatusView('pendiente').label)
})

test('S12 a request waiting for payment is not an enrollment yet', () => {
  assert.deepEqual(ticketStatusView('por_pagar'), { label: 'Esperando pago', variant: 'info' })
  assert.equal(ticketStatusView('pendiente').label, 'Pendiente')
  assert.equal(completeBlockReason({ status: 'pendiente', payment: { status: 'pagado' } }, 'open'),
    'El curso sigue abierto: confírmalo antes de marcar la inscripción como realizada')
})

test('S35 an annulled enrollment with its payment can be reopened, whoever annulled or cancelled it', () => {
  const ticket = (status, handled, payment) => ({ status, handled_at: handled ? '2027-01-12T10:00:00' : null, payment: { status: payment } })
  assert.equal(canReopen(ticket('anulada', true, 'pagado')), true)
  assert.equal(canReopen(ticket('anulada', false, 'pagado')), true)
  assert.equal(canReopen(ticket('anulada', true, 'pendiente')), false)
  assert.equal(canReopen(ticket('observada', true, 'pendiente')), true)
  assert.equal(canReopen(ticket('realizada', true, 'pagado')), true)
  assert.equal(canReopen(ticket('pendiente', false, 'pagado')), false)
  assert.equal(canReopen(ticket('por_pagar', false, 'pendiente')), false)
})

test('S35 a course that was not opened says what to do with the payment instead of reopening', () => {
  assert.match(reopenBlockReason({ status: 'anulada' }, 'cancelled'), /devolución o traslado.*en su ticket/)
  assert.equal(reopenBlockReason({ status: 'anulada' }, 'closed'), null)
})

test('S37 unpaid requests and paid ones held by their document are named apart', () => {
  assert.deepEqual(waitingCounts({ requested: 2, waiting_document_paid: 1 }), ['2 esperando pago', '1 pagó, frenado por su documento'])
  assert.deepEqual(waitingCounts({ requested: 0, waiting_document_paid: 3 }), ['3 pagaron, frenados por su documento'])
  assert.deepEqual(waitingCounts({ requested: 0, waiting_document_paid: 0 }), [])
})

test('S37 without a plantilla a paid request held by its document also blocks confirming, as the server does', () => {
  const held = { payment_ends_on: '2027-01-13', paid_enrolled: 4, required_enrolled: 4, requested: 0, waiting_document_paid: 1, payment_plantilla: null }
  assert.equal(closeOptions(held, '2027-01-14').confirm.allowed, false)
  assert.equal(closeOptions({ ...held, waiting_document_paid: 0 }, '2027-01-14').confirm.allowed, true)
})

test('S46 free enrollments are said apart: they cover nothing', () => {
  assert.equal(freeNote(0), null)
  assert.equal(freeNote(1), '1 inscrito sin costo: no cuenta para cubrir el pago docente.')
  assert.equal(freeNote(2), '2 inscritos sin costo: no cuentan para cubrir el pago docente.')
  const confirm = closeConsequence(course(), numbers({ free: 2 }), 'confirm').join(' ')
  assert.match(confirm, /2 inscritos sin costo: no cuentan/)
  assert.ok(closingRows(numbers({ free: 2 }), 'confirm').some((row) => row.label === 'Inscritos sin costo' && row.value === '2'))
  assert.match(closeConsequence(course(), numbers({ paid: 3 }), 'confirm')[0], /aunque falta 1 para cubrir/)
})
