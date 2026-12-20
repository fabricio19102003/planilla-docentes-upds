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
  canCancelEnrollment, classDatesLabel, courseState, enrollmentNote, formatAmount, homePaymentAction, intensiveTag,
  isIntensiveEntry, limitSummary, minimumView, normalizeSchedule, paymentDue, paymentView, ticketView, weeklySchedule,
} = await import('../src/lib/studentIntensive.ts')

const pt = makeTranslator('pt-BR')

const block = (over = {}) => ({ id: 1, weekday: 1, start_time: '08:00', end_time: '10:00', classroom: { id: 4, code: 'A-1', name: 'Aula 1' }, ...over })
const course = (over = {}) => ({
  id: 3, term_code: 'VER/2027', subject: { id: 9, code: 'MED 330', name: 'Bioquímica' }, capacity: 30, enrolled: 12, free: 18,
  is_full: false, enrollment_starts_on: '2027-01-05', enrollment_ends_on: '2027-01-20', is_enrollment_open: true,
  theory_hours: 40, practice_hours: 20, status: 'open', price: { amount: 450, is_final: false }, teacher_name: 'Docente A',
  classes_start_on: '2027-01-25', classes_end_on: '2027-02-20', blocks: [block()], min_enrolled: 5, below_minimum: false, cancel_reason: null,
  ...over,
})
const ticket = (over = {}, enrollment = {}, courseOver = {}) => ({
  ...course(courseOver),
  enrollment: {
    id: 70, status: 'pendiente', observation: null, payment: { status: 'pendiente', amount: 450 }, enrolled_at: '2027-01-06T12:00:00Z', ...enrollment,
  },
  ...over,
})
const closed = { status: 'closed', is_enrollment_open: false, price: { amount: 1600, is_final: true } }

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

// S3 ──────────────────────────────────────────────────────────────────────────────────────────────────────────

test('S3: «N de mínimo M inscritos» and the warning appear only while the course is open and below the minimum', () => {
  assert.deepEqual(minimumView(course({ enrolled: 3, below_minimum: true })), {
    label: '3 de mínimo 5 inscritos', notice: 'Aún no alcanza el mínimo: Registro decidirá si el curso se dicta',
  })
  assert.deepEqual(minimumView(course({ enrolled: 5, below_minimum: false })), { label: '5 de mínimo 5 inscritos', notice: null })
  assert.equal(minimumView(course({ enrolled: 2, below_minimum: undefined }))?.notice !== null, true, 'it derives below_minimum when the API omits it')
  assert.equal(minimumView(course(closed)), null)
  assert.equal(minimumView(course({ status: 'cancelled' })), null)
  assert.equal(minimumView(course({ min_enrolled: undefined })), null)
  assert.equal(minimumView(course({ enrolled: 3, below_minimum: true }), pt)?.label, '3 de mínimo 5 inscritos')
})

test('S3: a cancelled course shows its reason in the ticket (ticket message, course reason, then a default)', () => {
  const reason = 'Curso cancelado por no alcanzar el mínimo'
  const cancelledBy = { reason: 'curso_cancelado', label: 'Curso cancelado', message: reason }
  const view = ticketView(ticket({}, { status: 'anulada', observation: cancelledBy }, { status: 'cancelled', is_enrollment_open: false, cancel_reason: 'otro texto' }))
  assert.equal(view.status, 'anulada')
  assert.equal(view.label, 'Anulada')
  assert.equal(view.reason, reason)
  assert.equal(view.canCancel, false)
  const fromCourse = ticketView(ticket({}, { status: 'anulada' }, { status: 'cancelled', is_enrollment_open: false, cancel_reason: 'Registro canceló el curso' }))
  assert.equal(fromCourse.reason, 'Registro canceló el curso', 'the course reason is used when the ticket carries none')
  const fallback = ticketView(ticket({}, { status: 'anulada' }, { status: 'cancelled', is_enrollment_open: false, cancel_reason: null }))
  assert.equal(fallback.reason, reason)
  assert.equal(ticketView(ticket({}, { status: 'anulada' })).reason, null, 'the student cancelled it: no reason line')
})

// S4 ──────────────────────────────────────────────────────────────────────────────────────────────────────────

test('S4: the ticket status reuses the re-enrollment names, tones and flow', () => {
  const pending = ticketView(ticket())
  assert.deepEqual([pending.label, pending.tone, pending.icon, pending.current], ['En revisión', 'warn', 'hourglass', 1])
  assert.deepEqual(pending.steps, ['Enviada', 'En revisión', 'Realizada'])
  assert.equal(pending.message, null)
  assert.match(pending.hint, /Registro/)

  const observed = ticketView(ticket({}, { status: 'observada', observation: { reason: 'documentos', message: 'Falta una copia de tu CI' } }))
  assert.deepEqual([observed.label, observed.tone, observed.icon], ['Observada', 'bad', 'alert'])
  assert.deepEqual(observed.steps, ['Enviada', 'Observada', 'Realizada'])
  assert.equal(observed.message, 'Falta una copia de tu CI')
  assert.equal(observed.observationReason, 'Documentos')
  assert.equal(ticketView(ticket({}, { status: 'observada', observation: { reason: 'pago_pendiente', message: 'x' } })).observationReason, 'Pago pendiente')
  assert.equal(ticketView(ticket({}, { status: 'observada', observation: { reason: 'otro', message: 'x' } })).observationReason, 'Otro motivo')

  const done = ticketView(ticket({}, { status: 'realizada' }, closed))
  assert.deepEqual([done.label, done.tone, done.icon, done.current], ['Realizada', 'ok', 'check', 3])

  const cancelled = ticketView(ticket({}, { status: 'anulada' }))
  assert.deepEqual([cancelled.label, cancelled.tone, cancelled.icon], ['Anulada', 'neutral', 'ban'])
  assert.deepEqual(cancelled.steps, ['Enviada', 'Anulada'])

  assert.equal(ticketView(ticket(), pt).label, ptBR['request.pendiente'])
})

test('S4: the student can cancel only a pendiente or observada ticket while the enrollment is open', () => {
  assert.equal(canCancelEnrollment(ticket()), true)
  assert.equal(canCancelEnrollment(ticket({}, { status: 'observada' })), true)
  assert.equal(canCancelEnrollment(ticket({}, { status: 'realizada' })), false)
  assert.equal(canCancelEnrollment(ticket({}, { status: 'anulada' })), false)
  assert.equal(canCancelEnrollment(ticket({}, {}, { is_enrollment_open: false })), false, 'enrollment window over')
  assert.equal(canCancelEnrollment(ticket({}, {}, closed)), false, 'course closed')
  assert.equal(ticketView(ticket({}, {}, closed)).canCancel, false)
  assert.match(ticketView(ticket({}, {}, closed)).cancelNote ?? '', /cerró/)
  assert.equal(ticketView(ticket()).cancelNote, null)
  assert.equal(ticketView(ticket({}, { status: 'anulada' }, closed)).cancelNote, null, 'a cancelled ticket needs no cancel note')
})

// S5 ──────────────────────────────────────────────────────────────────────────────────────────────────────────

test('S5: amounts use the thousands dot and keep decimals only when the amount has them', () => {
  assert.equal(formatAmount(450), '450')
  assert.equal(formatAmount(1600), '1.600')
  assert.equal(formatAmount(1234567), '1.234.567')
  assert.equal(formatAmount(1599.5), '1.599,50')
})

test('S5: before the close the price is provisional and nothing is due yet', () => {
  assert.deepEqual(paymentView(ticket()), {
    kind: 'provisional', tone: 'warn', title: 'Precio provisorio 450 Bs · pagas cuando Registro cierre la inscripción', note: null, showLink: false,
  })
  assert.equal(paymentView(ticket({}, { payment: { status: 'pendiente', amount: null } })).title, 'Precio provisorio 450 Bs · pagas cuando Registro cierre la inscripción')
})

test('S5: after the close «Te falta pagar {amount} Bs» comes with the payment portal and the single-payment note', () => {
  const view = paymentView(ticket({}, { payment: { status: 'pendiente', amount: 1600 } }, closed))
  assert.equal(view.kind, 'due')
  assert.equal(view.tone, 'bad')
  assert.equal(view.title, 'Te falta pagar 1.600 Bs')
  assert.equal(view.showLink, true)
  assert.match(view.note, /un solo pago/)
  assert.match(view.note, /pagos\.upds\.edu\.bo/)
  assert.equal(paymentView(ticket({}, { payment: { status: 'pendiente', amount: null } }, closed)).title, 'Te falta pagar 1.600 Bs', 'falls back to the final price')
  assert.equal(paymentView(ticket({}, { payment: { status: 'pendiente', amount: 1600 } }, closed), pt).title, 'Falta pagar 1.600 Bs')
})

test('S5: «Pagado» is green, «Sin control de pagos» is neutral and an anulada ticket has no payment', () => {
  assert.deepEqual(paymentView(ticket({}, { payment: { status: 'pagado', amount: 1600 } }, closed)), {
    kind: 'paid', tone: 'ok', title: 'Pagado', note: null, showLink: false,
  })
  const paidBefore = paymentView(ticket({}, { payment: { status: 'pagado', amount: 450 } }))
  assert.equal(paidBefore.title, 'Pagado')
  for (const over of [{}, closed]) {
    const none = paymentView(ticket({}, { payment: { status: 'sin_control', amount: null } }, over))
    assert.deepEqual([none.kind, none.tone, none.title, none.showLink], ['none', 'neutral', 'Sin control de pagos', false])
  }
  assert.equal(paymentView(ticket({}, { status: 'anulada' })), null)
  assert.equal(paymentView(ticket({}, { status: 'anulada', payment: { status: 'pendiente', amount: 1600 } }, closed)), null)
})

test('S5: Home only adds a pending action for closed courses with a payment due', () => {
  assert.equal(paymentDue([]), null)
  assert.equal(paymentDue([ticket()]), null, 'before the close nothing is due')
  assert.equal(paymentDue([ticket({}, { payment: { status: 'pagado', amount: 1600 } }, closed)]), null)
  assert.equal(paymentDue([ticket({}, { payment: { status: 'sin_control', amount: null } }, closed)]), null)
  assert.equal(paymentDue([ticket({}, { status: 'anulada' }, closed)]), null)

  const due = [
    ticket({ id: 3 }, { payment: { status: 'pendiente', amount: 1600 } }, closed),
    ticket({ id: 4, subject: { id: 8, code: 'MED 340', name: 'Fisiología' } }, { status: 'observada', payment: { status: 'pendiente', amount: 450 } }, closed),
  ]
  assert.deepEqual(paymentDue(due), {
    count: 2, total: 2050,
    items: [{ courseId: 3, subject: 'Bioquímica', amount: 1600 }, { courseId: 4, subject: 'Fisiología', amount: 450 }],
  })
})

test('S5: the Home action names the course and amount and points to the courses page', () => {
  const one = paymentDue([ticket({}, { payment: { status: 'pendiente', amount: 1600 } }, closed)])
  const action = homePaymentAction(one)
  assert.equal(action.to, '/estudiante/intensivos')
  assert.equal(action.title, 'Pago pendiente de tu curso de verano o invierno')
  assert.match(action.text, /Te falta pagar 1\.600 Bs del curso Bioquímica/)
  assert.equal(action.cta, 'Ver mis cursos')
  const many = homePaymentAction({ count: 2, total: 2050, items: [] })
  assert.match(many.text, /Te falta pagar 2\.050 Bs en 2 cursos/)
  assert.match(homePaymentAction(one, pt).text, /Falta pagar 1\.600 Bs do curso Bioquímica/)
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
  assert.match(card, /paymentView\(/)
  assert.match(card, /<Stepper\b/)
  assert.match(card, /PAYMENTS_URL/)
  assert.match(card, /rel="noopener noreferrer"/)
  assert.match(card, /canCancel/)
  assert.match(card, /<CourseSchedule\b/)
  assert.match(card, /minimumView\(|<CourseMinimum\b/)
  assert.doesNotMatch(card, /#[0-9a-fA-F]{3,8}\b|(?:linear|radial)-gradient|\brgba?\(/)
})

test('the offered course card shows class dates, weekly schedule, minimum and «Inscripción desde»', () => {
  const card = read('src/components/student/courses/CourseCard.tsx')
  const shared = read('src/components/student/courses/CourseSchedule.tsx')
  assert.match(card, /<CourseSchedule\b/)
  assert.match(card, /enrollmentNote\(/)
  assert.match(card, /minimumView\(/)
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
  for (const name of ['.ci-ticket', '.ci-pay', '.ci-sched', '.ci-tag', '.ci-min']) assert.ok(css.includes(name), name)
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
