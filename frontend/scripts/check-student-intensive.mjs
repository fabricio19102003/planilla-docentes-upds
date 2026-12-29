import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import { expandMessages } from './check-student-i18n-source.mjs'
import { es } from '../src/i18n/student/es.ts'
import { ptBR } from '../src/i18n/student/pt-BR.ts'
import { loadStudentDictionary, makeTranslator } from '../src/i18n/student/core.ts'

// pt-BR is a lazy dictionary in the app; the checks load it up front.
await loadStudentDictionary('pt-BR')

// intensive-tickets S1-S5 (student side): class dates and weekly schedule, offered courses, minimum, enrollment ticket and payment.

const root = resolve(import.meta.dirname, '..')
const read = (path) => expandMessages(readFileSync(resolve(root, path), 'utf8'))
const raw = (path) => readFileSync(resolve(root, path), 'utf8')

const {
  classDatesLabel, courseState, enrollmentFeedback, enrollmentNote, formatAmount, homePaymentAction, intensiveTag,
  intensiveRefetchInterval, isIntensiveEntry, limitSummary, normalizeSchedule, openingView, paymentDue, ticketView, weeklySchedule,
} = await import('../src/lib/studentIntensive.ts')

const pt = makeTranslator('pt-BR')

const block = (over = {}) => ({ id: 1, weekday: 1, start_time: '08:00', end_time: '10:00', classroom: { id: 4, code: 'A-1', name: 'Aula 1' }, ...over })
const course = (over = {}) => ({
  id: 3, term_code: 'VER/2027', subject: { id: 9, code: 'MED 330', name: 'Bioquímica' }, price: 1650, required_enrolled: 4, paid_enrolled: 1,
  missing_enrolled: 3, is_covered: false, enrollment_starts_on: '2027-01-05', enrollment_ends_on: '2027-01-10', payment_ends_on: '2027-01-13',
  is_enrollment_open: true, theory_hours: 40, practice_hours: 20, status: 'open', teacher_name: 'Docente A',
  classes_start_on: '2027-01-25', classes_end_on: '2027-02-20', blocks: [block()], cancel_reason: null, ...over,
})
const payment = (over = {}) => ({ status: 'pendiente', amount: 1650, label: 'x', url: 'https://pagos.upds.edu.bo/', ...over })
const ticket = (over = {}, enrollment = {}, courseOver = {}) => ({
  ...course(courseOver),
  enrollment: { id: 70, status: 'por_pagar', observation: null, payment: payment(), enrolled_at: '2027-01-06T12:00:00Z', can_cancel: true, ...enrollment },
  ...over,
})
const closed = { status: 'closed', is_enrollment_open: false }
const cancelledCourse = { status: 'cancelled', is_enrollment_open: false, cancel_reason: 'El curso no se abrió por falta de inscritos' }
const at = (documentStatus = 'aprobado', today = '2027-01-08') => ({ documentStatus, today })

// S1 ──────────────────────────────────────────────────────────────────────────────────────────────────────────

test('S1: class dates read «Clases del 5 al 30 de enero» and «Fechas por definir» when they are missing', () => {
  assert.equal(classDatesLabel('2027-01-05', '2027-01-30'), 'Clases del 5 al 30 de enero')
  assert.equal(classDatesLabel('2027-01-25', '2027-02-12'), 'Clases del 25 de enero al 12 de febrero')
  assert.equal(classDatesLabel('2026-12-28', '2027-01-30'), 'Clases del 28 de diciembre de 2026 al 30 de enero de 2027')
  assert.equal(classDatesLabel('2027-01-05', '2027-01-05'), 'Clase el 5 de enero')
  for (const [from, to] of [[null, null], [undefined, undefined], ['2027-01-05', null], [null, '2027-01-30']]) {
    assert.equal(classDatesLabel(from, to), 'Fechas por definir')
  }
  assert.equal(classDatesLabel('2027-01-05', '2027-01-30', pt), 'Aulas de 5 a 30 de janeiro')
  assert.equal(classDatesLabel(null, null, pt), 'Datas a definir')
})

test('S1: the weekly schedule lists day, time and aula in week order, with «Aula por asignar» when there is none', () => {
  const lines = weeklySchedule([
    block({ id: 2, weekday: 3, start_time: '14:00', end_time: '16:00', classroom: null }),
    block({ id: 1 }),
    block({ id: 3, weekday: 1, start_time: '07:00', end_time: '08:00', classroom: { id: 5, code: 'B-2', name: 'Aula 2' } }),
  ])
  assert.deepEqual(lines, [
    { key: 3, day: 'Lunes', time: '07:00–08:00', room: 'Aula 2' },
    { key: 1, day: 'Lunes', time: '08:00–10:00', room: 'Aula 1' },
    { key: 2, day: 'Miércoles', time: '14:00–16:00', room: 'Aula por asignar' },
  ])
  assert.equal(weeklySchedule([block({ weekday: 6 })])[0].day, 'Sábado')
  assert.equal(weeklySchedule([block({ classroom: null })], pt)[0].room, 'Sala por definir')
  assert.deepEqual(weeklySchedule(undefined), [])
  assert.deepEqual(weeklySchedule([]), [])
})

test('S1: the schedule keeps intensive blocks inside the class dates, hides ended ones and moves the future ones to «Próximo»', () => {
  const entry = (over = {}) => ({
    source: 'intensivo', subject_code: 'MED 330', subject_name: 'Bioquímica', group_code: '', weekday: 'monday', start_time: '08:00',
    end_time: '10:00', classroom: null, activity_type: 'theory', teacher_name: null, term_code: 'VER/2027', effective_from: '2027-01-25',
    is_upcoming: false, effective_to: '2027-02-20', ...over,
  })
  const regular = { source: 'grupo', subject_code: 'MED 110', subject_name: 'Anatomía', group_code: 'M-01', weekday: 'monday', start_time: '08:00', end_time: '09:30', classroom: { code: 'A-1', name: 'Aula 1' }, activity_type: 'theory', teacher_name: 'Docente', term_code: 'I/2027', effective_from: '2027-02-01', is_upcoming: false }
  const view = (entries) => ({ status: { code: 'ok', message: null }, effective_from: null, entries, unscheduled: [] })

  const within = normalizeSchedule(view([regular, entry()]), '2027-02-01')
  assert.equal(within.entries.length, 2)
  assert.deepEqual(within.entries[0], regular, 'regular entries pass through untouched')
  assert.deepEqual(within.entries[1].classroom, { code: '', name: '' }, 'a block without aula gets an empty classroom')
  assert.equal(within.entries[1].is_upcoming, false)
  assert.equal(isIntensiveEntry(within.entries[1]), true)
  assert.equal(isIntensiveEntry(regular), false)

  assert.deepEqual(normalizeSchedule(view([entry()]), '2027-02-21').entries, [], 'classes ended')
  assert.equal(normalizeSchedule(view([entry()]), '2027-02-20').entries.length, 1, 'the last class day still counts')
  const future = normalizeSchedule(view([entry()]), '2027-01-10').entries[0]
  assert.equal(future.is_upcoming, true)
  assert.equal(future.effective_from, '2027-01-25')
  const noDates = normalizeSchedule(view([entry({ effective_to: undefined })]), '2030-01-01').entries
  assert.equal(noDates.length, 1, 'without dates nothing is hidden')
  const input = view([entry()])
  normalizeSchedule(input, '2027-01-10')
  assert.equal(input.entries[0].is_upcoming, false, 'the input is not mutated')
})

test('S1: the schedule reads the API shape: effective_to is the last class day and is_upcoming survives', () => {
  const api = (over = {}) => ({
    source: 'intensivo', subject_code: 'MED 330', subject_name: 'Bioquímica', group_code: '', weekday: 'monday', start_time: '08:00',
    end_time: '10:00', classroom: null, activity_type: 'theory', teacher_name: null, term_code: 'VER/2027',
    effective_from: '2027-01-25', effective_to: '2027-02-20', is_upcoming: false, ...over,
  })
  const view = (entries) => ({ status: { code: 'ok', message: null }, effective_from: null, entries, unscheduled: [] })
  const legacy = api({ source: 'grupo', effective_to: undefined })

  assert.equal(normalizeSchedule(view([api({ effective_to: '2027-02-20' })]), '2027-02-20').entries.length, 1, 'kept on the last class day')
  assert.deepEqual(normalizeSchedule(view([api({ effective_to: '2027-02-20' })]), '2027-02-21').entries, [], 'dropped the day after')
  assert.equal(normalizeSchedule(view([api({ effective_to: undefined })]), '2030-01-01').entries.length, 1, 'no effective_to: nothing is hidden')
  assert.equal(normalizeSchedule(view([api({ effective_to: null })]), '2030-01-01').entries.length, 1)
  assert.equal(normalizeSchedule(view([legacy]), '2030-01-01').entries.length, 1, 'a published-schedule entry is never filtered')
  const upcoming = normalizeSchedule(view([api({ is_upcoming: true })]), '2027-01-10').entries[0]
  assert.equal(upcoming.is_upcoming, true)
  assert.equal(upcoming.effective_from, '2027-01-25')
  const started = normalizeSchedule(view([api()]), '2027-02-01').entries[0]
  assert.equal(started.is_upcoming, false)
  assert.equal(started.effective_from, '2027-01-25')
  assert.equal(normalizeSchedule(view([api({ is_upcoming: true })]), '2027-01-10').entries[0].is_upcoming, true, 'the flag from the API is kept')
  assert.doesNotMatch(raw('src/lib/studentIntensive.ts'), /raw\.classes_(start|end)_on|RawScheduleEntry[^}]*classes_(start|end)_on/s, 'no invented schedule fields')
})

test('S1: intensive blocks carry a distinct «Curso de verano / invierno» tag by term', () => {
  assert.equal(intensiveTag('VER/2027'), 'Curso de verano')
  assert.equal(intensiveTag('INV/2027'), 'Curso de invierno')
  assert.equal(intensiveTag('X/1'), 'Curso intensivo')
  assert.equal(intensiveTag('VER/2027', pt), 'Curso de verão')
  assert.equal(intensiveTag('INV/2027', pt), 'Curso de inverno')
})

// S2 ──────────────────────────────────────────────────────────────────────────────────────────────────────────

test('S2: an upcoming course says «Inscripción desde …»; an open, closed or cancelled one does not', () => {
  assert.equal(enrollmentNote(course({ is_enrollment_open: false }), '2027-01-01'), 'Inscripción desde 05/01/2027')
  assert.equal(enrollmentNote(course(), '2027-01-10'), null)
  assert.equal(enrollmentNote(course({ is_enrollment_open: false, status: 'closed' }), '2027-01-01'), null)
  assert.equal(enrollmentNote(course({ is_enrollment_open: false, status: 'cancelled' }), '2027-01-01'), null)
})

test('S2: the course state tells open, upcoming, expired, closed and cancelled apart', () => {
  assert.equal(courseState(course(), '2027-01-10'), 'success')
  assert.equal(courseState(course({ is_enrollment_open: false }), '2027-01-01'), 'info')
  assert.equal(courseState(course({ is_enrollment_open: false }), '2027-01-25'), 'warning')
  assert.equal(courseState(course(closed), '2027-01-25'), 'outline')
  assert.equal(courseState(course({ status: 'cancelled', is_enrollment_open: false }), '2027-01-25'), 'error')
})

// S8-S10: the course opens when the paid enrollments cover the teacher; no capacity.

test('S9: the card says how many are missing to open the course, singular for 1, and «Curso confirmado» once covered', () => {
  assert.deepEqual(openingView(course()), { confirmed: false, text: 'Faltan 3 inscritos para abrir el curso', value: 1, max: 4 })
  assert.equal(openingView(course({ paid_enrolled: 3, missing_enrolled: 1 })).text, 'Falta 1 inscrito para abrir el curso')
  // S54: «Curso confirmado» only after Registro confirms (closes) the course.
  assert.deepEqual(openingView(course({ paid_enrolled: 5, missing_enrolled: 0, is_covered: true })), { confirmed: true, text: 'Mínimo alcanzado', value: 4, max: 4 })
  assert.equal(openingView(course({ paid_enrolled: 5, missing_enrolled: 0, is_covered: true }), pt).text, 'Mínimo atingido')
  assert.equal(openingView(course({ status: 'closed', is_covered: true, missing_enrolled: 2 })).text, 'Curso confirmado')
  assert.equal(openingView(course({ ...closed, is_covered: true })).confirmed, true)
  assert.equal(openingView(course({ paid_enrolled: 4, missing_enrolled: 0 })).confirmed, true)
  assert.equal(openingView(course(cancelledCourse)), null, 'a course that will not open promises nothing')
  assert.equal(openingView(course({ required_enrolled: undefined, missing_enrolled: undefined })), null, 'unknown numbers never break the card')
  assert.equal(openingView(course({ paid_enrolled: 3, missing_enrolled: 1 }), pt).text, 'Falta 1 inscrito para abrir o curso')
})

// S12: request → pay → enrolled.

test('S12: a request to pay shows the steps, the amount and the last day once the document is approved', () => {
  const view = ticketView(ticket(), at())
  assert.deepEqual(view.steps, ['Solicitud', 'Pago', 'Inscripción'])
  assert.deepEqual([view.label, view.tone, view.current], ['Por pagar', 'warn', 1])
  assert.deepEqual(view.payment, { kind: 'due', tone: 'bad', title: 'Paga 1.650 Bs hasta el 13/01/2027 inclusive', note: es['ci.pay.single'], showLink: true, documentLink: false })
  assert.equal(view.canCancel, true)
  assert.equal(ticketView(ticket(), at(), pt).payment.title, ptBR['ci.pay.due'].replace('{amount}', '1.650').replace('{date}', '13/01/2027'))
})

test('S12: without an approved document the student is not asked to pay yet; a missing one links to the upload', () => {
  const review = ticketView(ticket(), at('en_revision')).payment
  assert.deepEqual([review.kind, review.showLink, review.documentLink], ['hold', false, false])
  assert.match(review.title, /No pagues todavía/)
  assert.match(review.note, /13\/01\/2027/)
  for (const status of ['sin_documento', 'rechazado', 'vencido']) {
    const missing = ticketView(ticket(), at(status)).payment
    assert.deepEqual([missing.kind, missing.showLink, missing.documentLink], ['hold', false, true], status)
  }
})

test('S12: a late, uncontrolled or received payment says so', () => {
  const late = ticketView(ticket(), at('aprobado', '2027-01-14')).payment
  assert.equal(late.title, 'El plazo de pago venció el 13/01/2027')
  assert.equal(late.showLink, false)
  assert.equal(ticketView(ticket(), at('aprobado', '2027-01-13')).payment.kind, 'due', 'the last day still counts')
  const none = ticketView(ticket({}, { payment: payment({ status: 'sin_control' }) }), at()).payment
  assert.deepEqual([none.kind, none.tone, none.showLink], ['none', 'neutral', false])
  const received = ticketView(ticket({}, { payment: payment({ status: 'pagado', label: 'Pago registrado' }), can_cancel: false }), at('en_revision'))
  assert.equal(received.payment.kind, 'paid')
  assert.match(received.payment.note, /cuando Registro apruebe tu documento/)
  assert.equal(received.canCancel, false)
  const tooLate = ticketView(ticket({}, { payment: payment({ status: 'pagado', label: 'Tu pago llegó fuera de plazo; Registro lo revisará' }) }), at()).payment
  assert.equal(tooLate.title, 'Tu pago llegó fuera de plazo; Registro lo revisará')
})

test('S12: paid means enrolled; Registro completing, observing and unknown values never break the ticket', () => {
  const paid = payment({ status: 'pagado' })
  const enrolled = ticketView(ticket({}, { status: 'pendiente', payment: paid, can_cancel: false }), at())
  assert.deepEqual([enrolled.label, enrolled.tone, enrolled.current], ['Inscrito', 'ok', 3])
  assert.equal(enrolled.payment.title, 'Pago validado')
  assert.equal(ticketView(ticket({}, { status: 'realizada', payment: paid }, closed), at()).current, 3)
  const observed = ticketView(ticket({}, { status: 'observada', payment: paid, observation: { reason: 'documentos', message: 'Falta una copia' } }), at())
  assert.deepEqual([observed.label, observed.tone, observed.message, observed.observationReason], ['Observada', 'bad', 'Falta una copia', 'Documentos'])
  const unknown = ticketView(ticket({}, { status: 'algo_nuevo' }), at())
  assert.equal(unknown.label, 'En Registro')
  assert.ok(unknown.hint)
})

test('S13: a course that does not open says Registro will review the payment with Finance; no capacity wording', () => {
  const observation = { reason: 'curso_cancelado', message: 'El curso no se abrió por falta de inscritos' }
  const paid = ticketView(ticket({}, { status: 'anulada', observation, payment: payment({ status: 'pagado', amount: null }), can_cancel: false }, cancelledCourse), at())
  assert.equal(paid.label, 'No se abrió')
  assert.equal(paid.reason, observation.message)
  assert.equal(paid.payment.title, 'Registro revisará tu pago con Finanzas')
  const unpaid = ticketView(ticket({}, { status: 'anulada', observation }, cancelledCourse), at())
  assert.equal(unpaid.payment, null)
  for (const messages of [es, ptBR]) {
    for (const [key, value] of Object.entries(messages)) {
      if (/^(ci|cc|courses)\./.test(key)) assert.doesNotMatch(value, /cupo|vaga|precio (estimado|provisorio)|preço (estimado|provisório)/i, key)
    }
  }
})

test('S12: Home only adds a pending action when the student can pay', () => {
  const due = (over = {}) => paymentDue([ticket(over)], 'aprobado', '2027-01-08')
  assert.deepEqual(due(), { count: 1, total: 1650, items: [{ courseId: 3, subject: 'Bioquímica', amount: 1650, endsOn: '2027-01-13' }] })
  assert.equal(paymentDue([ticket()], 'en_revision', '2027-01-08'), null)
  assert.equal(paymentDue([ticket()], 'aprobado', '2027-01-14'), null)
  assert.equal(paymentDue([ticket({}, { payment: payment({ status: 'pagado' }) })], 'aprobado', '2027-01-08'), null)
  assert.equal(paymentDue([ticket({}, { payment: payment({ status: 'sin_control' }) })], 'aprobado', '2027-01-08'), null)
  assert.equal(paymentDue([ticket({}, { status: 'anulada' })], 'aprobado', '2027-01-08'), null)
  assert.equal(paymentDue([], 'aprobado', '2027-01-08'), null)

  const action = homePaymentAction(due())
  assert.equal(action.to, '/estudiante/intensivos')
  assert.equal(action.title, 'Pago pendiente de tu curso de verano o invierno')
  assert.match(action.text, /Paga 1\.650 Bs del curso Bioquímica hasta el 13\/01\/2027/)
  assert.match(homePaymentAction({ count: 2, total: 3300, items: [] }).text, /3\.300 Bs en 2 cursos/)
})

test('S22: the courses refresh each minute only while a payment or the document review may change', () => {
  const view = (document_status, enrollments = []) => ({ document_status, enrollments, courses: [] })
  assert.equal(intensiveRefetchInterval(undefined), false)
  assert.equal(intensiveRefetchInterval(view('aprobado')), false)
  assert.equal(intensiveRefetchInterval(view('en_revision')), 60_000)
  assert.equal(intensiveRefetchInterval(view('aprobado', [ticket()])), 60_000)
  assert.equal(intensiveRefetchInterval(view('aprobado', [ticket({}, { status: 'pendiente' })])), false)
  assert.equal(intensiveRefetchInterval(view('aprobado', [ticket({}, {}, cancelledCourse)])), false)
})

// i18n ────────────────────────────────────────────────────────────────────────────────────────────────────────

test('every ci.* copy exists in both languages with the same placeholders, and Spanish stays neutral', () => {
  const keys = Object.keys(es).filter((key) => key.startsWith('ci.'))
  assert.ok(keys.length >= 40, `found ${keys.length} ci.* keys`)
  const holders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort().join(',')
  for (const key of keys) {
    assert.ok(key in ptBR, `${key} missing in pt-BR`)
    assert.equal(holders(ptBR[key]), holders(es[key]), `${key} placeholders`)
  }
  assert.doesNotMatch(keys.map((key) => es[key]).join(' '), /\b(pagás|tenés|elegí|podés)\b/)
})

// Structure ───────────────────────────────────────────────────────────────────────────────────────────────────

test('the courses page shows every ticket in «Mis inscripciones» with its status, payment and cancel rules', () => {
  const page = read('src/pages/student/StudentIntensivePage.tsx')
  const card = read('src/components/student/courses/EnrollmentTicket.tsx')
  assert.match(page, /<EnrollmentTicket\b/)
  assert.match(page, /StudentEnrollment/)
  assert.match(card, /ticketView\(/)
    assert.match(card, /<Stepper\b/)
  assert.match(card, /PAYMENTS_URL/)
  assert.match(card, /rel="noopener noreferrer"/)
  assert.match(card, /canCancel/)
  assert.match(card, /<CourseSchedule\b/)
  assert.match(card, /<CourseOpening\b/)
  assert.doesNotMatch(card, /#[0-9a-fA-F]{3,8}\b|(?:linear|radial)-gradient|\brgba?\(/)
})

test('the offered course card shows class dates, weekly schedule, minimum and «Inscripción desde»', () => {
  const card = read('src/components/student/courses/CourseCard.tsx')
  const shared = read('src/components/student/courses/CourseSchedule.tsx')
  assert.match(card, /<CourseSchedule\b/)
  assert.match(card, /enrollmentNote\(/)
  assert.match(card, /<CourseOpening\b/)
  assert.match(shared, /classDatesLabel\(/)
  assert.match(shared, /weeklySchedule\(/)
  assert.ok(es['ci.enrollFrom'].startsWith('Inscripción desde'), es['ci.enrollFrom'])
  assert.doesNotMatch(card + shared, /#[0-9a-fA-F]{3,8}\b|(?:linear|radial)-gradient|\brgba?\(/)
})

test('the page and the hooks read the intensive types from the student module, not from the staff state', () => {
  assert.doesNotMatch(raw('src/pages/student/StudentIntensivePage.tsx'), /intensiveCoursesState/)
  assert.doesNotMatch(raw('src/components/student/courses/CourseCard.tsx'), /intensiveCoursesState/)
  const hooks = raw('src/api/hooks/useStudentPortal.ts')
  assert.match(hooks, /from '@\/lib\/studentIntensive'/)
  assert.doesNotMatch(hooks, /intensiveCoursesState/)
  assert.match(hooks, /normalizeSchedule\(/, 'the schedule hook merges the intensive blocks within their dates')
})

test('Mi horario tags intensive blocks with the season and Home shows the pending payment', () => {
  const page = read('src/pages/student/StudentSchedulePage.tsx')
  const day = read('src/components/student/schedule/DayTimeline.tsx')
  for (const code of [page, day]) {
    assert.match(code, /intensiveTag\(/)
    assert.match(code, /isIntensiveEntry\(/)
  }
  const home = read('src/pages/student/StudentHomePage.tsx')
  assert.match(home, /<IntensivePaymentNotice\b/)
  const notice = read('src/components/student/home/IntensivePaymentNotice.tsx')
  assert.match(notice, /useStudentIntensiveCourses\(\)/)
  assert.match(notice, /paymentDue\(/)
  assert.match(notice, /homePaymentAction\(/)
  assert.match(notice, /<Link\b|<LinkButton\b/)
})

test('the ticket and schedule styles are tokens with light and dark values and respect reduced motion', () => {
  const css = raw('src/styles/student/courses.css')
  for (const name of ['.ci-ticket', '.ci-pay', '.ci-sched', '.ci-tag', '.ci-open']) assert.ok(css.includes(name), name)
  for (const tone of ['ok', 'bad', 'warn', 'neutral']) assert.ok(css.includes(`.ci-pay[data-tone='${tone}']`), `payment tone ${tone}`)
  assert.match(css, /\.ci-tag--summer/)
  assert.match(css, /\.ci-tag--winter/)
  assert.match(css, /\.dark \.ci-tag/)
  assert.match(css, /prefers-reduced-motion: reduce/)
})

// intensive-subject-limits S1: the rule and what the student already holds, above the courses.

test('limit: the summary states the rule and lists what is held per term, with categories', () => {
  const holdings = [
    { term_code: 'INV/2027', subjects: [{ code: 'LIN 0130', name: 'Inglés Técnico I', category: 'complementaria' }, { code: 'PSI 0135', name: 'Salud Mental I', category: 'complementaria' }] },
    { term_code: 'VER/2027', subjects: [{ code: 'MRF 0100', name: 'Anatomía Humana I', category: 'troncal' }] },
  ]
  assert.deepEqual(limitSummary({ courses: [course()], holdings }), {
    rule: 'En cada curso de verano o invierno puedes llevar 1 materia troncal o hasta 2 complementarias.',
    held: 'Llevas: Invierno 2027: Inglés Técnico I (complementaria), Salud Mental I (complementaria); Verano 2027: Anatomía Humana I (troncal).',
  })
  assert.deepEqual(limitSummary({ courses: [course()], holdings: [] }), {
    rule: 'En cada curso de verano o invierno puedes llevar 1 materia troncal o hasta 2 complementarias.',
    held: 'Llevas: ninguna materia.',
  })
  assert.deepEqual(limitSummary({ courses: [course()] }), limitSummary({ courses: [course()], holdings: [] }), 'an older API has no holdings')
})

test('limit: nothing is shown when there are no courses to choose and nothing is held', () => {
  assert.equal(limitSummary({ courses: [], holdings: [] }), null)
  assert.equal(limitSummary({ courses: [] }), null)
  assert.notEqual(limitSummary({ courses: [], holdings: [{ term_code: 'VER/2027', subjects: [{ code: 'A', name: 'A', category: null }] }] }), null)
})

test('limit: a subject without category is listed without one, and the summary is translated', () => {
  const view = { courses: [], holdings: [{ term_code: 'VER/2027', subjects: [{ code: 'EXT 1', name: 'Fuera del plan', category: null }] }] }
  assert.equal(limitSummary(view)?.held, 'Llevas: Verano 2027: Fuera del plan.')
  const translated = limitSummary({ courses: [course()], holdings: [{ term_code: 'VER/2027', subjects: [{ code: 'M', name: 'Anatomia', category: 'complementaria' }] }] }, pt)
  assert.equal(translated?.rule, 'Em cada curso de verão ou inverno você pode cursar 1 disciplina troncal ou até 2 complementares.')
  assert.equal(translated?.held, 'Você está cursando: Verão 2027: Anatomia (complementar).')
})

test('limit: the page shows the summary above the courses', () => {
  const page = read('src/pages/student/StudentIntensivePage.tsx')
  assert.match(page, /<LimitSummary view=\{view\.data\} \/>/)
  const component = read('src/components/student/intensive/LimitSummary.tsx')
  assert.match(component, /limitSummary\(view, t\)/)
  assert.match(component, /data-testid="limit-summary"/)
})

test('a paid course whose document was rejected or expired asks to upload it again', () => {
  const item = ticket({}, { payment: payment({ status: 'pagado', label: 'Pago registrado' }), can_cancel: false })
  for (const status of ['rechazado', 'vencido', 'sin_documento']) {
    const view = ticketView(item, at(status)).payment
    assert.match(view.note, /Sube tu documento de nuevo/, status)
    assert.doesNotMatch(view.note, /cuando Registro apruebe/, status)
    assert.equal(view.documentLink, true, status)
  }
  assert.match(ticketView(item, at('en_revision')).payment.note, /cuando Registro apruebe tu documento/)
})

test('a request already paid does not say the payment is missing', () => {
  assert.equal(enrollmentFeedback('enroll', 'por_pagar', undefined, true).text, 'Guardamos tu solicitud y ya registramos tu pago.')
  assert.match(enrollmentFeedback('enroll', 'por_pagar').text, /te falta pagar/)
})

test('a request whose payment is registered reads as paid, not «Por pagar»', () => {
  const view = ticketView(ticket({}, { payment: payment({ status: 'pagado' }), can_cancel: false }), at('en_revision'))
  assert.deepEqual([view.label, view.current], ['Pago registrado', 2])
  assert.doesNotMatch(view.hint, /cuando validemos tu pago/)
  assert.equal(ticketView(ticket(), at()).label, 'Por pagar')
})

test('S46: a course charged at 0 Bs reads «Sin costo», never «ya registramos tu pago»', () => {
  const free = payment({ status: 'pagado', amount: 0, label: 'Sin costo' })
  const enrolled = ticketView(ticket({}, { status: 'pendiente', payment: free, can_cancel: false }), at())
  assert.deepEqual([enrolled.payment.title, enrolled.cancelNote], ['Sin costo', null])
  const held = ticketView(ticket({}, { payment: free, can_cancel: true }), at('en_revision'))
  assert.deepEqual([held.label, held.payment.title, held.canCancel], ['Sin costo', 'Sin costo', true])
  assert.match(held.payment.note, /cuando Registro apruebe tu documento/)
  assert.doesNotMatch(held.hint, /pago/)
  assert.equal(paymentDue([ticket({}, { payment: free })], 'aprobado', '2027-01-05'), null)
})

test('C18: a paid course with a lapsed or rejected document is titled by what the student has to do, and says the payment is safe', () => {
  const item = ticket({}, { payment: payment({ status: 'pagado', label: 'Pago registrado' }), can_cancel: false })
  for (const status of ['vencido', 'rechazado']) {
    const view = ticketView(item, at(status)).payment
    assert.equal(view.title, 'Sube tu documento de nuevo', status)
    assert.match(view.note, /Tu pago está seguro/, status)
    assert.equal(ticketView(item, at(status), pt).payment.title, 'Envie seu documento novamente', status)
  }
  assert.equal(ticketView(item, at('sin_documento')).payment.title, 'Registramos tu pago')
})
