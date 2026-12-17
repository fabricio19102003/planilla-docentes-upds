import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import { expandMessages } from './check-student-i18n-source.mjs'

import { loadStudentDictionary, makeTranslator } from '../src/i18n/student/core.ts'

// pt-BR is a lazy dictionary in the app; the checks load it up front.
await loadStudentDictionary('pt-BR')
import { buildReceipt } from '../src/lib/studentReceipt.ts'
import { defaultScheduleMode, scheduleViewDays, scheduleViewEmpty } from '../src/lib/studentScheduleView.ts'

// S1/S2/S8/S9: Rematrícula (R2 receipt, R3 sending state), Horario (R6 switch Hoy / Semana / Próximo),
// Historial and Cursos de verano e invierno (icons, micro-interactions).

const root = resolve(import.meta.dirname, '..')
const read = (path) => expandMessages(readFileSync(resolve(root, path), 'utf8'))

const subject = (code, name, semester = 2) => ({ code, name, semester, is_elective: false })
const eligibility = (over = {}) => ({
  target_semester: 4,
  regular: [subject('FUN 0400', 'Fisiología II', 4), subject('INF 0410', 'Informática II', 4), subject(null, 'Electiva sin código', 4)],
  recursado: [subject('LIN 0130', 'Lingüística'), subject('MRF 0110', 'Morfología')],
  pending: [subject('CBC 0200', 'Bioquímica')],
  ...over,
})
const plans = {
  semester: { category: 'diferenciado_20', label: 'Diferenciado 20%', cuota: 1320, cuotas: 5, total: 6600, counted_subjects: 4 },
  reprobadas: { subjects: 2, charged: 2, cuota: 480, cuotas: 5, total: 2400 },
}
const student = { termCode: 'I/2027', studentName: 'Valeria Mamani', documentNumber: '9876543' }
const all = { regular: ['FUN 0400', 'INF 0410'], recursado: ['LIN 0130', 'MRF 0110'] }
const receipt = (over = {}, t) => buildReceipt({ eligibility: eligibility(), choice: all, plans, ...student, ...over }, t)

test('S2 the receipt is a ticket: UPDS Cobija header with the term, student data, subjects, plan lines, total and the payment note', () => {
  const result = receipt()
  assert.equal(result.title, 'UPDS COBIJA')
  assert.equal(result.subtitle, 'Sistema académico y administrativo de la sede Cobija')
  assert.equal(result.term, 'Rematrícula I/2027')
  assert.deepEqual(result.student, [
    { label: 'Estudiante', value: 'Valeria Mamani' },
    { label: 'Documento', value: '9876543' },
    { label: 'Semestre', value: '4' },
  ])
  assert.equal(result.subjectsTitle, 'Materias (6)')
  assert.equal(result.planTitle, 'Plan de pagos')
  assert.deepEqual(result.plans.map((line) => [line.label, line.detail, line.amount]), [
    ['Plan diferenciado 20%', '5 cuotas × 1.320 Bs', '6.600 Bs'],
    ['Reprobadas · 2 materias', '5 cuotas × 480 Bs', '2.400 Bs'],
  ])
  assert.equal(result.total, '9.000 Bs')
  assert.equal(result.totalLabel, 'Total')
  assert.deepEqual(result.footer, ['Montos informativos', 'Todas las cuotas se pagan en pagos.upds.edu.bo', 'Puedes pagar todo de una vez o cuota por cuota.'])
  assert.equal(result.limitNote, null)
})

test('S4 the ticket lists the subjects chosen: regular and recursado that are checked, pendientes always, with code and kind', () => {
  const result = receipt({ choice: { regular: ['INF 0410'], recursado: ['MRF 0110'] } })
  assert.deepEqual(result.subjects.map((item) => [item.code, item.name, item.kind, item.kindLabel]), [
    ['INF 0410', 'Informática II', 'regular', 'Regular'],
    [null, 'Electiva sin código', 'regular', 'Regular'],
    ['MRF 0110', 'Morfología', 'recursado', 'Recursado'],
    ['CBC 0200', 'Bioquímica', 'pendiente', 'Pendiente'],
  ])
  assert.equal(result.subjectsTitle, 'Materias (4)')
})

test('S9 one reprobada reads in the singular and more chosen than charged leaves the limit note; no recursado leaves no reprobadas line', () => {
  const one = receipt({ plans: { ...plans, reprobadas: { subjects: 1, charged: 1, cuota: 240, cuotas: 5, total: 1200 } } })
  assert.equal(one.plans[1].label, 'Reprobadas · 1 materia')
  assert.equal(one.total, '7.800 Bs')
  const four = receipt({ plans: { ...plans, reprobadas: { subjects: 4, charged: 3, cuota: 720, cuotas: 5, total: 3600 } } })
  assert.equal(four.limitNote, 'Se cobran como máximo 3 materias.')
  assert.equal(four.total, '10.200 Bs')
  const none = receipt({ plans: { semester: plans.semester, reprobadas: null }, choice: { regular: ['FUN 0400'], recursado: [] } })
  assert.deepEqual(none.plans.map((line) => line.label), ['Plan diferenciado 20%'])
  assert.equal(none.total, '6.600 Bs')
})

test('the ticket says the plan is not ready while the plans are loading, and skips the header data not known yet', () => {
  const loading = receipt({ plans: null })
  assert.deepEqual(loading.plans, [])
  assert.equal(loading.total, '—')
  assert.equal(loading.noPlan, 'Tu plan aparece cuando eliges tus materias.')
  assert.equal(receipt().noPlan, null)
  const unknown = receipt({ termCode: undefined, studentName: undefined, documentNumber: undefined })
  assert.equal(unknown.term, null)
  assert.deepEqual(unknown.student, [{ label: 'Semestre', value: '4' }])
})

test('the ticket reads in Portuguese with the same lines', () => {
  const pt = makeTranslator('pt-BR')
  const result = receipt({}, pt)
  assert.equal(result.term, 'Rematrícula I/2027')
  assert.equal(result.plans[0].detail, '5 parcelas × 1.320 Bs')
  assert.equal(result.planTitle, 'Plano de pagamentos')
  assert.equal(result.footer[1], 'Todas as parcelas são pagas em pagos.upds.edu.bo')
})

// 2027-02-01 is a Monday; Bolivia is UTC-4, so 12:00Z is 08:00 in La Paz.
const MONDAY_NOON = new Date('2027-02-01T16:00:00Z')
const entry = (over = {}) => ({
  source: 'grupo', subject_code: 'MED 100', subject_name: 'Anatomía', group_code: 'M-01',
  weekday: 'monday', start_time: '08:00', end_time: '09:30', classroom: { code: 'A-1', name: 'Aula 1' },
  activity_type: 'theory', teacher_name: 'Docente A', term_code: 'I/2027', effective_from: '2027-02-01',
  is_upcoming: false, ...over,
})
const ENTRIES = [
  entry({ subject_name: 'Fisiopatología', start_time: '14:00', end_time: '15:30' }),
  entry({ subject_name: 'Anatomía' }),
  entry({ subject_name: 'Física', weekday: 'tuesday' }),
  entry({ subject_name: 'Genética', weekday: 'monday', start_time: '10:00', end_time: '11:00', is_upcoming: true, effective_from: '2027-03-01' }),
]
const names = (days) => days.flatMap((day) => day.entries.map((item) => item.subject_name))

test('Hoy lists only today\'s classes in La Paz time, in order, ignoring publications that have not started', () => {
  const days = scheduleViewDays(ENTRIES, 'today', MONDAY_NOON)
  assert.equal(days.length, 1)
  assert.equal(days[0].label, 'Hoy · Lunes')
  assert.deepEqual(names(days), ['Anatomía', 'Fisiopatología'])
  // 03:00Z on Tuesday is still Monday night in La Paz.
  assert.equal(scheduleViewDays(ENTRIES, 'today', new Date('2027-02-02T03:00:00Z'))[0].label, 'Hoy · Lunes')
})

test('Semana keeps the per-weekday cards of every entry', () => {
  const days = scheduleViewDays(ENTRIES, 'week', MONDAY_NOON)
  assert.deepEqual(days.map((day) => day.label), ['Lunes', 'Martes'])
  assert.deepEqual(names(days), ['Anatomía', 'Genética', 'Fisiopatología', 'Física'])
})

test('Próximo lists only entries of a publication that has not started, by weekday', () => {
  const days = scheduleViewDays(ENTRIES, 'upcoming', MONDAY_NOON)
  assert.deepEqual(days.map((day) => day.label), ['Lunes'])
  assert.deepEqual(names(days), ['Genética'])
})

test('every view is empty with no entries, and each says why', () => {
  for (const mode of ['today', 'week', 'upcoming']) {
    assert.deepEqual(scheduleViewDays([], mode, MONDAY_NOON), [])
    assert.ok(scheduleViewEmpty(mode).length > 0)
  }
  assert.equal(scheduleViewEmpty('today'), 'No tienes clases hoy.')
  assert.equal(scheduleViewEmpty('upcoming'), 'No hay un horario próximo publicado.')
  assert.deepEqual(scheduleViewDays([entry({ weekday: 'tuesday' })], 'today', MONDAY_NOON), [])
  assert.deepEqual(scheduleViewDays([entry()], 'upcoming', MONDAY_NOON), [])
})

test('the switch starts on Hoy when there are classes today and on Semana otherwise', () => {
  assert.equal(defaultScheduleMode(ENTRIES, MONDAY_NOON), 'today')
  assert.equal(defaultScheduleMode([entry({ weekday: 'tuesday' })], MONDAY_NOON), 'week')
  assert.equal(defaultScheduleMode([entry({ is_upcoming: true })], MONDAY_NOON), 'week')
  assert.equal(defaultScheduleMode([], MONDAY_NOON), 'week')
})

test('Rematrícula shows the receipt ticket and the thermal loader while sending', () => {
  const code = read('src/pages/student/StudentReenrollmentPage.tsx')
  assert.match(code, /<ReceiptTicket\b/)
  assert.match(code, /buildReceipt\(/)
  assert.match(code, /<ThermalLoader\b/)
  assert.match(code, /Enviando tu solicitud a Registro…/)
  assert.match(code, /submit\.isPending/)
  assert.match(code, /<SummarySheet\b/, 'the summary sheet holds «Costo estimado del semestre»')
  assert.doesNotMatch(code, /<select\b/, 'no native select on the page')
  assert.match(code, /<SubjectChoice\b/, 'the student checks the regular and recursado subjects')
  const choice = read('src/components/student/reenrollment/SubjectChoice.tsx')
  assert.doesNotMatch(choice, /<select\b|role="switch"|<Select\b/, 'checkboxes, not switches or selects')
  assert.doesNotMatch(code, /<dl\b/, 'the amounts live in the receipt now')
})

test('Horario switches Hoy / Semana / Próximo with the glass switch on a glass stage', () => {
  const code = read('src/pages/student/StudentSchedulePage.tsx')
  assert.match(code, /<GlassSwitch\b/)
  assert.match(code, /<GlassStage\b/)
  for (const text of ['Hoy', 'Semana', 'Próximo']) assert.ok(code.includes(`'${text}'`), `${text} is an option`)
  assert.ok(code.includes('Este horario todavía no empezó a regir; puede cambiar hasta esa fecha.'))
  assert.match(code, /role="tabpanel"/)
  for (const icon of ['Clock', 'MapPin', 'User']) assert.match(code, new RegExp(`\\b${icon}\\b[^\\n]*lucide-react|lucide-react[^\\n]*\\b${icon}\\b`), `${icon} icon`)
  assert.match(code, /<EmptyState\b[^>]*icon=\{/)
})

test('Historial keeps the metrics, icons, animated fills that respect reduced motion and the outcome tones', () => {
  const summary = read('src/components/student/history/HistorySummary.tsx')
  const row = read('src/components/student/history/SubjectRow.tsx')
  const timeline = read('src/components/student/history/HistoryTimeline.tsx')
  for (const code of [summary, row]) assert.match(code, /from 'lucide-react'/)
  assert.ok(summary.includes('Promedio del período') && summary.includes('Materias aprobadas'))
  assert.match(summary, /<ProgressRing\b/)
  // The animated fills are shared primitives: each one starts at its final state with reduced motion.
  for (const name of ['Meter', 'ProgressRing', 'DisplayFigure', 'Timeline']) assert.match(read(`src/components/student/${name}.tsx`), /useReducedMotion/, `${name} respects reduced motion`)
  assert.match(row, /<Meter\b/)
  assert.match(timeline, /<Timeline>/)
  assert.match(timeline, /<TimelineItem\b[^>]*tone=\{periodTone\(records\)\}/)
  assert.match(row, /OUTCOME_ICON\[outcome\]/)
  assert.match(row, /data-outcome=\{outcome\}/)
  assert.match(row, /tone=\{outcome === 'failed' \? 'bad' : 'ok'\}/)
  const css = read('src/styles/student/history.css')
  for (const outcome of ['failed', 'pending', 'withdrawn']) assert.ok(css.includes(`.sp-hist-row[data-outcome='${outcome}']`), `${outcome} has its tone`)
})

test('Cursos de verano e invierno puts an icon on each course and keeps the confirmation', () => {
  const code = read('src/pages/student/StudentIntensivePage.tsx')
  assert.match(code, /\b(?:Sun|Snowflake)\b/)
  assert.match(code, /<StudentConfirmDialog\b/)
  assert.match(code, /active:scale-/)
})

test('the new CSS lives in index.css, with reduced motion ending on the same state', () => {
  const css = read('src/index.css')
  for (const name of ['sp-timeline-dot', 'sp-radio-card', 'sp-sched-row', 'sp-tl-dot']) assert.ok(css.includes(`.${name}`), `${name} is styled`)
})

test('the portal scopes the violet accent, keeps the notch edge visible and the switch 74px wide', () => {
  const css = read('src/index.css')
  assert.match(css, /\.student-scope \{[^}]*--primary: var\(--student-accent\)[^}]*--brand-strong: var\(--student-accent\)/)
  assert.match(read('src/pages/student/StudentPortalLayout.tsx'), /student-scope/)
  assert.doesNotMatch(read('src/pages/student/StudentPortalLayout.tsx'), /\boutline-none\b/, 'outline-none hides the nav focus ring')
  assert.match(css, /\.sp-notch-shade \{[^}]*drop-shadow/)
  assert.match(css, /\.sp-glass-switch-tab \{[^}]*width: 74px/)
})

// reenrollment-payment-plans S8 (L6): the comprobante highlights a diferenciado plan for Registro.

const flagged = { semester: { ...plans.semester, counted_subjects: 3, total_subjects: 6, review_required: true, review_reason: 'Diferenciado: 3 de 6 materias del semestre (50%)' }, reprobadas: null }

test('S8 the ticket highlights a diferenciado plan with the share of the semester, in Spanish and Portuguese', () => {
  assert.deepEqual(receipt({ plans: flagged }).review, {
    title: 'Plan diferenciado: Registro lo revisará antes de realizar la matrícula',
    detail: '3 de 6 materias del semestre (50%)',
  })
  assert.deepEqual(receipt({ plans: flagged }, makeTranslator('pt-BR')).review, {
    title: 'Plano diferenciado: o Registro irá revisá-lo antes de realizar a matrícula',
    detail: '3 de 6 disciplinas do semestre (50%)',
  })
})

test('S8 the ticket has no highlight for sin beca, a beca, a plan stored before the rule or no plans', () => {
  const sinBeca = { semester: { category: 'sin_beca', label: 'Sin beca', cuota: 1650, cuotas: 5, total: 8250, counted_subjects: 8, total_subjects: 7, review_required: false, review_reason: null }, reprobadas: null }
  assert.equal(receipt({ plans: sinBeca }).review, null)
  assert.equal(receipt().review, null, 'a plan without the review fields')
  assert.equal(receipt({ plans: null }).review, null)
})

test('S8 the ticket component draws the highlight inside the plan section and the styles box it', () => {
  const ticket = read('src/components/student/reenrollment/ReceiptTicket.tsx')
  assert.match(ticket, /receipt\.review && \(/)
  assert.match(ticket, /className="rm-ticket-review" role="note"/)
  assert.match(read('src/styles/student/reenrollment.css'), /\.rm-ticket-review/)
})
