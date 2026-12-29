import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import { expandMessages } from './check-student-i18n-source.mjs'

import {
  boliviaClock,
  countdownLabel,
  nextClassToday,
} from '../src/lib/studentHomeState.ts'

// S1/S2/S8/S9: the redesigned Inicio (glass hero with the request stepper, stats strip, Hoy sheet, career sheet).
// Bolivia is UTC-4 all year, so 12:00Z is 08:00 in La Paz.

const root = resolve(import.meta.dirname, '..')
const read = (path) => expandMessages(readFileSync(resolve(root, path), 'utf8'))

const entry = (over = {}) => ({
  source: 'grupo', subject_code: 'MED 100', subject_name: 'Anatomía', group_code: 'M-01',
  weekday: 'monday', start_time: '08:00', end_time: '09:30', classroom: { code: 'A-1', name: 'Aula 1' },
  activity_type: 'theory', teacher_name: 'Docente A', term_code: 'I/2027', effective_from: '2027-02-01',
  is_upcoming: false, ...over,
})
const MONDAY = [
  entry({ subject_name: 'Fisiopatología', start_time: '14:00', end_time: '15:30' }),
  entry({ subject_name: 'Anatomía' }),
  entry({ subject_name: 'Microbiología', start_time: '10:15', end_time: '11:45' }),
  entry({ subject_name: 'Física', weekday: 'tuesday' }),
]
// 2027-02-01 is a Monday.
const at = (hhmm) => new Date(`2027-02-01T${String(Number(hhmm.slice(0, 2)) + 4).padStart(2, '0')}:${hhmm.slice(3)}:00Z`)
const names = (list) => list.map((item) => item.subject_name)

test('the Bolivia clock gives the weekday and minutes in America/La_Paz, not UTC', () => {
  assert.deepEqual(boliviaClock(new Date('2027-02-01T12:00:00Z')), { weekday: 'monday', minutes: 480 })
  // 03:59Z on Monday is still Sunday 23:59 in La Paz.
  assert.deepEqual(boliviaClock(new Date('2027-02-01T03:59:00Z')), { weekday: 'sunday', minutes: 1439 })
  // Tuesday 02:00Z is Monday 22:00 in La Paz.
  assert.deepEqual(boliviaClock(new Date('2027-02-02T02:00:00Z')), { weekday: 'monday', minutes: 1320 })
})

test('before the first class the next class is the first one, with the minutes left', () => {
  const plan = nextClassToday(MONDAY, at('07:00'))
  assert.equal(plan.next.entry.subject_name, 'Anatomía')
  assert.equal(plan.next.state, 'upcoming')
  assert.equal(plan.next.minutes, 60)
  assert.deepEqual(names(plan.later), ['Microbiología', 'Fisiopatología'])
  assert.equal(plan.total, 3)
})

test('a class that has started is in progress until its end time, and then it is over', () => {
  const started = nextClassToday(MONDAY, at('08:00'))
  assert.equal(started.next.entry.subject_name, 'Anatomía')
  assert.equal(started.next.state, 'in_progress')
  assert.equal(started.next.minutes, 90)
  const over = nextClassToday(MONDAY, at('09:30'))
  assert.equal(over.next.entry.subject_name, 'Microbiología', 'the end time is exclusive')
  assert.equal(over.next.state, 'upcoming')
  assert.equal(over.next.minutes, 45)
})

test('between classes the next one is the following class', () => {
  const plan = nextClassToday(MONDAY, at('12:00'))
  assert.equal(plan.next.entry.subject_name, 'Fisiopatología')
  assert.equal(plan.next.minutes, 120)
  assert.deepEqual(plan.later, [])
})

test('after the last class there is no next class but the day had classes', () => {
  const plan = nextClassToday(MONDAY, at('15:30'))
  assert.equal(plan.next, null)
  assert.deepEqual(plan.later, [])
  assert.equal(plan.total, 3)
})

test('no classes, a weekend day or an unpublished (upcoming) schedule give nothing for today', () => {
  assert.deepEqual(nextClassToday([], at('08:00')), { next: null, later: [], total: 0 })
  assert.equal(nextClassToday(MONDAY, new Date('2027-02-07T15:00:00Z')).total, 0, 'Sunday')
  assert.equal(nextClassToday(MONDAY.map((item) => ({ ...item, is_upcoming: true })), at('07:00')).total, 0)
  const saturday = [entry({ weekday: 'saturday', subject_name: 'Taller' })]
  assert.equal(nextClassToday(saturday, new Date('2027-02-06T12:00:00Z')).next.entry.subject_name, 'Taller')
})

test('the day follows La Paz: a late Monday class is still found after midnight UTC', () => {
  const evening = [entry({ start_time: '21:00', end_time: '22:30', subject_name: 'Nocturna' })]
  const plan = nextClassToday(evening, new Date('2027-02-02T02:00:00Z'))
  assert.equal(plan.next.entry.subject_name, 'Nocturna')
  assert.equal(plan.next.state, 'in_progress')
  assert.equal(plan.next.minutes, 30)
})

test('classes of the same hour are ordered by end time and the input is not mutated', () => {
  const input = [entry({ subject_name: 'B', end_time: '10:00' }), entry({ subject_name: 'A', end_time: '09:00' })]
  const copy = structuredClone(input)
  assert.deepEqual(names(nextClassToday(input, at('07:00')).later), ['B'])
  assert.deepEqual(input, copy)
})

test('countdown labels read as minutes, whole hours or hours and minutes', () => {
  const upcoming = (minutes) => countdownLabel({ state: 'upcoming', minutes })
  assert.equal(upcoming(1), 'En 1 min')
  assert.equal(upcoming(34), 'En 34 min')
  assert.equal(upcoming(60), 'En 1 h')
  assert.equal(upcoming(80), 'En 1 h 20 min')
  assert.equal(countdownLabel({ state: 'in_progress', minutes: 30 }), 'En curso')
})

const page = read('src/pages/student/StudentHomePage.tsx')
const card = read('src/components/student/HomeCard.tsx')
const css = read('src/index.css')
const homeCss = read('src/styles/student/home.css')
// The editorial Inicio is split into components/student/home/*: the strings live next to the piece that shows them.
const HOME_DIR = 'src/components/student/home'
const home = (name) => read(`${HOME_DIR}/${name}`)
const homeCode = readdirSync(resolve(root, HOME_DIR)).filter((name) => name.endsWith('.tsx')).map(home).join('\n')

test('Inicio has exactly one h1 in the hero, with the request stepper on a glass card over an Aurora stage', () => {
  assert.equal((page.match(/<h1\b/g) ?? []).length, 1)
  assert.match(page, /Hola/)
  assert.match(page, /import \{[^}]*\bGlassCard\b[^}]*\} from '@\/components\/student'/)
  assert.match(page, /import \{[^}]*\bGlassStage\b[^}]*\} from '@\/components\/student'/)
  assert.match(page, /<GlassStage\b[^>]*wallpaper="aurora"/)
  assert.match(page, /<GlassCard\b/)
  const hero = page.slice(page.indexOf('<section className="sph-hero"'), page.indexOf('</section>'))
  assert.ok(hero.includes('<h1') && hero.includes('<GlassCard') && hero.includes('<RequestStepper'), 'the h1 and the glass request card live in the hero')
  assert.ok(hero.indexOf('<GlassStage') < hero.indexOf('<GlassCard') && hero.indexOf('<GlassCard') < hero.indexOf('<RequestStepper'), 'the stepper sits on the glass card on the stage')
  assert.match(page, /'\/estudiante\/rematricula'/)
  assert.match(page, /homeHero\(/)
})

test('Inicio shows the Rematrícula request, the four stats, the Hoy and career sheets and Mis datos, each with its icon', () => {
  assert.ok(page.includes('Rematrícula'), 'the request card is titled Rematrícula')
  assert.match(page, /<RequestStepper\b/)
  const stats = home('StatsStrip.tsx')
  for (const label of ['Promedio', 'Avance de carrera', 'Aprobadas', 'Cuota mensual']) assert.ok(stats.includes(`label="${label}"`), `${label} stat`)
  assert.match(stats, /<DisplayFigure\b[^>]*prefix="Bs"/, 'the cuota is a display figure in Bs')
  assert.match(page, /<StatsStrip\b/)
  assert.match(page, /<TodaySheet\b/)
  assert.match(page, /<CareerSheet\b/)
  assert.match(page, /<DataGrid\b/)
  assert.ok(home('TodaySheet.tsx').includes('Hoy · siguiente clase'))
  assert.ok(home('DataGrid.tsx').includes('Mis datos'))
  for (const icon of ['CalendarCheck', 'Clock', 'MapPin']) assert.match(home('TodaySheet.tsx'), new RegExp(`\\b${icon}\\b`), `Hoy uses ${icon}`)
  assert.match(page, /GraduationCap|Award|ClipboardCheck/)
  for (const [text, file] of [
    ['Montos estimados; las cuotas se pagan en pagos.upds.edu.bo.', 'StatsStrip.tsx'],
    ['No tienes clases hoy', 'TodaySheet.tsx'],
    ['Ver mi horario', 'TodaySheet.tsx'],
    ['Ver historial', 'CareerSheet.tsx'],
  ]) assert.ok(home(file).includes(text), `${file} keeps "${text}"`)
  assert.ok(page.includes('Cargando tu rematrícula'))
})

test('Inicio reuses the schedule and history data with the pure helpers', () => {
  assert.match(home('TodaySheet.tsx'), /useStudentSchedule\(\)/)
  assert.match(page, /useStudentHistoryPayload\(\)/)
  assert.match(home('TodaySheet.tsx'), /nextClassToday\(/)
  assert.match(page, /summarizeHistory\(/)
  assert.match(home('StatsStrip.tsx'), /<ProgressRing\b/, 'the career progress is a ring')
  assert.match(home('CareerSheet.tsx'), /Avance|progress/)
})

test('Inicio has loading skeletons and error states for the reenrollment query and the new cards', () => {
  assert.match(page, /import \{ Skeleton \} from '@\/components\/ui\/skeleton'/)
  assert.match(page, /aria-label="Cargando tu rematrícula"/)
  assert.match(page, /import \{[^}]*\bAlert\b[^}]*\} from '@\/components\/ui\/alert'/)
  assert.match(page, /view\.isError[\s\S]*?<Alert variant="error" role="alert">[\s\S]*?No se pudo cargar tu rematrícula\./)
  assert.match(home('TodaySheet.tsx'), /schedule\.isError[\s\S]*?No se pudo cargar tu horario\./)
  assert.match(home('TodaySheet.tsx'), /<Skeleton\b/)
  assert.match(home('CareerSheet.tsx'), /history\.isError[\s\S]*?No se pudo cargar tu avance\./)
  assert.match(home('HomeSkeleton.tsx'), /role="status" aria-label="Cargando tu resumen"/)
  assert.match(page, /<RequestNotice\b/, 'keeps the observada alert as the unified dismissible notice')
})

test('cards lift on hover, give press feedback and fade in with a stagger that respects reduced motion', () => {
  assert.match(card, /<Card\b[^>]*interactive/)
  assert.match(card, /active:scale-/)
  assert.match(card, /motion-reduce:/)
  assert.match(card, /useReducedMotion/)
  assert.match(card, /initial=\{reduceMotion \? false/)
  assert.match(card, /delay: index \*/)
  assert.match(card, /<CardTitle\b[^>]*render=\{<h2/)
  assert.match(page, /sp-pop/)
  assert.match(css, /@keyframes sp-pop\b/)
  const reduced = css.slice(css.lastIndexOf('@media (prefers-reduced-motion: reduce)'))
  for (const name of ['.sp-pop', '.sp-home-cta']) assert.ok(reduced.includes(name), `reduced motion covers ${name}`)
})

test('Inicio keeps colors in tokens: no hex, gradients or palette classes in the TSX and the sheets stack on phones', () => {
  for (const code of [page, card, homeCode]) {
    assert.doesNotMatch(code, /#[0-9a-fA-F]{3,8}\b/)
    assert.doesNotMatch(code, /gradient|rgba?\(/)
    assert.doesNotMatch(code, /\b(?:bg|text|border|from|to|via)-(?:red|green|blue|violet|purple|slate|gray|zinc|amber|emerald)-\d/, 'no palette classes')
  }
  const row = homeCss.match(/\.sph-row \{[^}]*\}/)?.[0] ?? ''
  assert.doesNotMatch(row, /grid-template-columns/, 'the Hoy and career sheets are one column by default')
  const wide = homeCss.slice(homeCss.indexOf('@media (min-width: 60rem)'))
  assert.match(wide, /\.sph-row \{[^}]*grid-template-columns: minmax\(0, 26rem\) minmax\(0, 1fr\)/, 'two columns only from 60rem')
  assert.match(homeCss, /\.sph-data \{[^}]*grid-template-columns: minmax\(0, 1fr\)/, 'Mis datos is one column on phones')
})

// ---- student-ux-pass S4 (H3, H4, H5, H14, H16): Home follows the re-enrollment enablement steps. ----

import { averageFigure, formatDecimal, homeHero, showTodaySheet } from '../src/lib/studentHomeState.ts'
import { careerSemesters } from '../src/components/student/home/home-state.ts'
import { loadStudentDictionary, makeTranslator } from '../src/i18n/student/core.ts'

// pt-BR is a lazy dictionary in the app; the checks load it up front.
await loadStudentDictionary('pt-BR')

const OPEN = { is_open: true, term_code: 'II/2026', ends_on: '2026-12-20' }
const CLOSED = { is_open: false, term_code: 'II/2026', ends_on: '2026-12-20' }
const gates = (step, over = {}) => ({ is_foreign: false, document_status: 'aprobado', step, can_edit: true, can_cancel: false, ...over })
const waiting = (over = {}) => ({
  status: 'por_pagar', main_group: { code: 'M-01' }, snapshot: {},
  seat: { term_ends_on: '2026-12-15', paused: false, payment_deadline: '2026-12-25', first_payment: { amount: 1900, lines: [] } }, ...over,
})
const hero = (over = {}, submissions = []) => homeHero({ window: OPEN, request: null, gates: gates('eleccion'), ...over }, submissions)
const plain = (text) => text.replaceAll('**', '')

test('Home hero S14: without a document the student is told to upload it, by kind of document', () => {
  const foreign = hero({ gates: gates('documento', { is_foreign: true, document_status: 'sin_documento' }) })
  assert.match(plain(foreign.lead), /Sube tu documento migratorio/)
  assert.deepEqual(foreign.cta, { label: 'Sube tu documento', to: '/estudiante/rematricula' })
  assert.match(plain(hero({ gates: gates('documento', { document_status: 'sin_documento' }) }).lead), /Sube tu cédula de identidad/)
})

test('Home hero S14: a rejected document asks to upload again with its reason, an expired one says when', () => {
  const rejected = hero({ gates: gates('documento', { document_status: 'rechazado' }) }, [{ id: 2, status: 'rechazado', rejection_reason: 'Foto borrosa' }])
  assert.match(plain(rejected.lead), /Foto borrosa\./)
  assert.equal(rejected.cta.label, 'Sube tu documento')
  const expired = hero({ gates: gates('documento', { document_status: 'vencido' }) }, [{ id: 2, status: 'aprobado', expires_on: '2020-03-05' }])
  assert.match(plain(expired.lead), /venció el 05\/03\/2020/)
})

test('Home hero S14: with the document uploaded the next step is the choice, never the payment', () => {
  const view = hero({ gates: gates('eleccion', { document_status: 'en_revision' }) })
  assert.match(plain(view.lead), /Elige tu grupo/)
  assert.match(plain(view.lead), /20\/12\/2026/)
  assert.doesNotMatch(plain(view.lead), /[Pp]ag(o|a) pendiente/)
  assert.equal(view.cta.label, 'Elige tu grupo')
})

test('Home hero S16: a waiting request says how much and until when, or not to pay yet', () => {
  const due = hero({ request: waiting(), gates: gates('pago', { can_cancel: true }) })
  assert.match(plain(due.lead), /1\.900 Bs/)
  assert.match(plain(due.lead), /15\/12\/2026/)
  assert.equal(due.cta.label, 'Ver cuánto pagar')
  assert.match(plain(hero({ request: waiting(), gates: gates('revision_pago') }).lead), /No pagues todavía/)
  assert.match(plain(hero({ request: waiting(), gates: gates('documento', { is_foreign: true, document_status: 'en_revision' }) }).lead), /No pagues todavía/)
  assert.match(plain(hero({ request: waiting(), gates: gates('documento', { document_status: 'rechazado' }) }).lead), /[Ss]ube tu documento de nuevo/)
  const paid = hero({ request: waiting(), gates: gates('pago', { can_edit: false, can_cancel: false, payment_registered: true }) })
  assert.match(plain(paid.lead), /Registramos un pago/)
  const late = hero({ window: CLOSED, request: waiting(), gates: gates('pago', { can_edit: false }) })
  assert.match(plain(late.lead), /15\/12\/2026/)
})

test('Home hero S19: a sent request has nothing left to edit', () => {
  const view = hero({ request: { status: 'pendiente' }, gates: gates('enviada', { can_edit: false }) })
  assert.match(plain(view.lead), /enviada/)
  assert.doesNotMatch(plain(view.lead), /ajustarla/)
  assert.equal(view.cta.label, 'Ver mi solicitud')
})

test('Home hero: an observed request says so and asks to fix it', () => {
  const view = hero({ request: { status: 'observada', observation_label: 'Cambio de materias' }, gates: gates('observada') })
  assert.match(plain(view.lead), /observada/)
  assert.match(plain(view.lead), /Cambio de materias/)
  assert.equal(view.cta.label, 'Ver la observación')
})

test('Home hero: a completed request has no deadline and its main button is «Ver mi horario»', () => {
  for (const window of [OPEN, CLOSED, null]) {
    const view = hero({ window, request: { status: 'realizada' } })
    assert.match(plain(view.lead), /realizada/)
    assert.doesNotMatch(plain(view.lead), /20\/12|hasta el/)
    assert.deepEqual(view.cta, { label: 'Ver mi horario', to: '/estudiante/horario' })
  }
})

test('Home hero: no window and a closed window without request keep «Ver mi rematrícula»', () => {
  assert.equal(hero({ window: null }).lead, 'Todavía no hay una rematrícula programada.')
  assert.equal(hero({ window: null }).cta.label, 'Ver mi rematrícula')
  const closed = hero({ window: CLOSED, gates: gates('cerrada') })
  assert.match(plain(closed.lead), /cerrada/)
  assert.equal(closed.cta.label, 'Ver mi rematrícula')
})

test('Home hero: a cancelled request goes back to the choice, and unknown values never break it', () => {
  assert.equal(hero({ request: { status: 'anulada' } }).cta.label, 'Elige tu grupo')
  const unknown = hero({ request: { status: 'algo_nuevo' }, gates: gates('algo_nuevo') })
  assert.ok(unknown.lead && unknown.cta.label)
})

test('S25 Home hero never offers choosing to a blocked student; a cancelled or released one still gets the offer', () => {
  const blocked = hero({ request: { status: 'anulada' }, gates: gates('anulada', { can_edit: false }) })
  assert.match(plain(blocked.lead), /quedó anulada.*Acércate a Registro/)
  assert.doesNotMatch(plain(blocked.lead), /Elige/)
  assert.deepEqual(blocked.cta, { label: 'Ver mi rematrícula', to: '/estudiante/rematricula' })
  assert.equal(hero({ request: { status: 'anulada' }, gates: gates('eleccion') }).cta.label, 'Elige tu grupo')
})

test('Home hero speaks Portuguese', () => {
  const pt = makeTranslator('pt-BR')
  const view = homeHero({ window: OPEN, request: { status: 'realizada' }, gates: gates('realizada') }, [], pt)
  assert.equal(view.cta.label, 'Ver meu horário')
})

test('decimals use the es-BO comma with only the decimals the value has (at most two)', () => {
  assert.equal(formatDecimal(63.67), '63,67')
  assert.equal(formatDecimal(40.8), '40,8')
  assert.equal(formatDecimal(74), '74')
  assert.equal(formatDecimal(66.666666), '66,67')
  assert.equal(formatDecimal(null), '—')
})

test('the big average is the one that defines the scholarship (previous concluded period), not the career average', () => {
  const figure = averageFigure({ term_code: 'I/2026', average: 63.67, subjects: 6 }, 40.8)
  assert.deepEqual(figure, { value: 63.67, decimals: 2, term: 'I/2026' })
  assert.deepEqual(averageFigure({ term_code: 'I/2026', average: 70, subjects: 6 }, 40.8), { value: 70, decimals: 0, term: 'I/2026' })
  assert.equal(averageFigure(null, 40.8), null)
})

test('the «Hoy» card only shows when a schedule is published', () => {
  assert.equal(showTodaySheet(undefined), true, 'while loading the skeleton is shown')
  assert.equal(showTodaySheet({ entries: [] }), false)
  assert.equal(showTodaySheet({ entries: [entry()] }), true)
})

test('the career track says which semester was studied and which one comes next, without «Ahora» next to «Rumbo al»', () => {
  const track = careerSemesters({ primary: 3, target: 4, retake: [] })
  assert.equal(track[2].label, 'Último')
  assert.equal(track[3].label, 'Próximo')
  assert.equal(careerSemesters({ primary: 3, target: null, retake: [] })[2].label, 'Ahora')
})

test('Home wires the hero, the average and the cards to the shared logic', () => {
  assert.match(page, /homeHero\(/)
  assert.match(page, /useStudentMigrationSubmissions\(/)
  assert.match(page, /useStudentHistoryPayload\(\)/)
  assert.doesNotMatch(page, /<MigrationChecklist\b/, 'the legacy «Preséntalos en Registro» card is gone')
  assert.match(page, /<MigrationSubmissionCard\b/, 'the upload card stays')
  assert.match(home('TodaySheet.tsx'), /showTodaySheet\(/)
  assert.match(home('StatsStrip.tsx'), /averageFigure\(|formatDecimal\(/)
  assert.doesNotMatch(home('StatsStrip.tsx'), /scholarship\?\.average \?\? ''/, 'no raw «63.67» in the sub line')
})

test('Home shows the four steps from the same source as the re-enrollment page', () => {
  assert.match(home('RequestStepper.tsx'), /enablementSteps\(/)
  assert.match(page, /<RequestStepper view=\{data\}/)
})

test('S29 Home says what is still missing, and never that Registro is validating a part payment', () => {
  const lines = [{ label: 'Cuota 1 del plan Sin beca', amount: 1650, state: 'paid', source: 'choice' }, { label: 'Cuota 1 de MEDICINAROT', amount: 400, state: 'pending', source: 'report' }]
  const state = gates('pago', { can_edit: false, can_cancel: false, payment_registered: true })
  const part = hero({ request: waiting(), gates: state, to_pay: { amount: 400, lines, complete: false } })
  assert.match(part.lead, /\*\*Te falta pagar 400 Bs\*\* hasta el \d\d\/\d\d\/\d{4} inclusive/)
  assert.doesNotMatch(part.lead, /validando/)
  assert.equal(part.cta.label, 'Ver cuánto pagar')
  const done = hero({ request: waiting(), gates: state, to_pay: { amount: 0, lines: lines.map((line) => ({ ...line, state: 'paid' })), complete: true } })
  assert.match(done.lead, /validando/)
  const review = hero({ request: waiting(), gates: state, financial_status: 'en_revision', to_pay: null })
  assert.match(review.lead, /No pagues todavía/)
  assert.doesNotMatch(review.lead, /400|validando/)
})

test('S30 Home tells a paid foreign student that only the document is missing', () => {
  const lines = [{ label: 'Cuota 1 del plan Sin beca', amount: 1650, state: 'paid', source: 'choice' }]
  const view = hero({ request: waiting(), gates: gates('documento', { is_foreign: true, document_status: 'en_revision' }), to_pay: { amount: 0, lines, complete: true } })
  assert.match(view.lead, /cuando Registro apruebe tu documento/)
  assert.doesNotMatch(view.lead, /No pagues/)
})

test('S33 Home under review says what the server says of the payment, with no amount', () => {
  const message = 'Recibimos tu pago y Registro lo está revisando. No pagues todavía; te avisaremos.'
  const view = hero({
    request: waiting({ seat: { term_ends_on: null, paused: true, payment_deadline: '2026-12-25', first_payment: { amount: 1900, lines: [] } } }),
    gates: gates('revision_pago'), financial_status: 'en_revision', financial_message: message,
  })
  assert.equal(plain(view.lead), `Guardamos tu elección de la rematrícula II/2026. ${message}`)
  assert.doesNotMatch(view.lead, /Bs|hasta el/)
})

test('S32 Home never says «Paga 0 Bs»', () => {
  const view = hero({ request: waiting(), gates: gates('pago'), to_pay: { amount: 0, lines: [], complete: false } })
  assert.doesNotMatch(view.lead, /0 Bs|Paga/)
})

// ---- enrollment-order S33: before saving a choice, the screens read the server's review too. ----

import { confirmSubmitSummary, enablementSteps } from '../src/components/student/reenrollment/reenrollment-view.ts'
import { reviewMessage } from '../src/lib/studentSteps.ts'

const REVIEW = 'Recibimos tu pago y Registro lo está revisando. No pagues todavía; te avisaremos.'
const reviewing = { financial_status: 'en_revision', financial_message: REVIEW }

test('S33 the review of an answer is the server message, and nothing when the money is in order', () => {
  assert.equal(reviewMessage(reviewing), REVIEW)
  assert.match(reviewMessage({ financial_status: 'en_revision' }), /revisando tu situación de pagos/)
  assert.equal(reviewMessage({ financial_status: 'en_orden', financial_message: null }), null)
  assert.equal(reviewMessage({}), null)
})

test('S33 without a saved choice the payment step says not to pay yet and the choice stays the current step', () => {
  for (const request of [null, { status: 'anulada' }]) {
    const view = enablementSteps({ request, gates: gates('eleccion'), ...reviewing })
    assert.deepEqual(view.steps[2], { key: 'pago', label: 'Pago', state: 'locked', status: 'No pagues todavía', text: REVIEW, tone: 'warn' })
    assert.equal(view.current, 'eleccion')
  }
  assert.equal(enablementSteps({ request: null, gates: gates('eleccion') }).steps[2].status, 'Bloqueado')
})

test('S33 Home keeps the next step and adds the review message while nothing is saved', () => {
  const choose = hero({ ...reviewing })
  assert.match(plain(choose.lead), /Elige tu grupo/)
  assert.ok(choose.lead.endsWith(REVIEW))
  assert.equal(choose.cta.label, 'Elige tu grupo')
  const upload = hero({ ...reviewing, gates: gates('documento', { document_status: 'sin_documento' }) })
  assert.match(plain(upload.lead), /Sube tu cédula de identidad/)
  assert.ok(upload.lead.endsWith(REVIEW))
  assert.doesNotMatch(hero({ financial_status: 'en_orden' }).lead, /revisando/)
})

test('S33 the confirmation of a first choice under review says the server message and no first payment', () => {
  const input = { kind: 'elegida', semester: 4, groupLabel: 'M-01', extras: [], total: '8.250 Bs', firstPayment: { amount: 1900, lines: [] } }
  const first = confirmSubmitSummary({ ...input, underReview: true, reviewText: REVIEW })
  assert.equal(first.consequence, REVIEW)
  assert.equal(first.rows.some((row) => row.label === 'Primer pago'), false)
  const change = confirmSubmitSummary({ ...input, kind: 'guardada', underReview: true, reviewText: REVIEW })
  assert.equal(change.consequence, `Guardamos los cambios. ${REVIEW}`)
})

// ---- enrollment-order S16, S17: the term ran out and the seat is not released yet. ----

import { waitingPayment } from '../src/lib/studentSteps.ts'
import { makeTranslator as translator } from '../src/i18n/student/core.ts'

const overRequest = () => waiting({ seat: { term_ends_on: '2026-12-13', paused: false, payment_deadline: '2026-12-25', term_over: true, first_payment: { amount: 1900, lines: [] } } })
const OVER = 'El plazo para pagar terminó el 13/12/2026. Si pagaste hasta ese día, el próximo reporte de pagos lo valida. Si no, tu lugar puede liberarse, y si pagas ahora, Registro revisará ese pago.'

test('S16 an overdue term asks for no amount and shows no payment link, however complete the report looks', () => {
  const late = { amount: 0, lines: [{ label: 'x', amount: 825, state: 'paid', source: 'choice' }], complete: true }
  for (const to_pay of [undefined, late]) {
    const due = waitingPayment({ window: OPEN, request: overRequest(), gates: gates('pago'), to_pay })
    assert.deepEqual([due.tone, due.title, due.amount, due.showLink], ['hold', 'Plazo vencido', null, false])
    assert.deepEqual([due.lines, due.paidLines], [[], []])
    assert.equal(due.notes[0], OVER)
  }
})

test('S16 Home and the payment step say the term is over, in both languages', () => {
  const input = { request: overRequest(), gates: gates('pago') }
  assert.ok(plain(hero(input).lead).endsWith(OVER))
  assert.doesNotMatch(plain(hero(input).lead), /1\.900/)
  const step = enablementSteps(input).steps[2]
  assert.deepEqual([step.status, step.text, step.tone], ['Plazo vencido', OVER, 'warn'])
  const pt = enablementSteps(input, [], translator('pt-BR')).steps[2]
  assert.equal(pt.status, 'Prazo vencido')
  assert.match(pt.text, /13\/12\/2026.*o Registro vai analisar esse pagamento/)
})

test('S16 the confirmation of a change after the term promises no date nor first payment', () => {
  const summary = confirmSubmitSummary({ kind: 'guardada', semester: 4, groupLabel: 'M-01', extras: [], total: '1 Bs', firstPayment: { amount: 1900, lines: [] }, overText: OVER })
  assert.equal(summary.consequence, OVER)
  assert.equal(summary.rows.some((row) => row.label === 'Primer pago'), false)
})

test('S40 Home never calls a line charged at 0 Bs a payment', () => {
  const free = { label: 'Cuota 1 del plan Beca Fundador', amount: 0, state: 'paid', source: 'choice' }
  const carnet = { label: 'Carnet universitario', amount: 250, state: 'pending', source: 'choice' }
  const owing = hero({ request: waiting(), gates: gates('pago'), to_pay: { amount: 250, lines: [free, carnet], complete: false } })
  assert.match(owing.lead, /\*\*Paga 250 Bs\*\*/)
  const nothing = hero({ request: waiting(), gates: gates('pago'), to_pay: { amount: 0, lines: [free], complete: true } })
  assert.match(nothing.lead, /\*\*Sin costo\*\*/)
  assert.doesNotMatch(nothing.lead, /0 Bs|Registramos un pago/)
})

// enrollment-changes C18: a lapsed document with money paid is the student's to solve, not a wait for Registro.
const LAPSED = 'La aprobación de tu documento venció. Sube tu documento de nuevo. Tu pago está seguro y tu lugar sigue reservado; no pagues nada más todavía.'
const lapsedView = (lapsed, paid) => ({
  window: OPEN,
  request: waiting({ seat: { term_ends_on: null, paused: true, payment_deadline: '2026-12-25', first_payment: { amount: 1900, lines: [] } } }),
  gates: gates(lapsed === 'subir' ? 'documento' : 'revision_pago', {
    document_status: lapsed === 'subir' ? 'vencido' : 'en_revision', document_lapsed: lapsed, payment_registered: paid,
  }),
  financial_status: 'en_revision', financial_message: LAPSED,
})

test('C18: with everything paid the card asks for the document and opens the upload, never «No pagues todavía»', () => {
  const card = waitingPayment(lapsedView('subir', true))
  assert.deepEqual([card.title, card.notes[0], card.upload, card.showLink], ['Sube tu documento de nuevo', LAPSED, true, false])
  assert.doesNotMatch(card.notes.join(' '), /mientras Registro revisa/)
  const pt = waitingPayment(lapsedView('subir', true), translator('pt-BR'))
  assert.equal(pt.title, 'Envie seu documento novamente')
})

test('C18: with something still owed it keeps «No pagues todavía» and says to upload the document again', () => {
  const card = waitingPayment(lapsedView('subir', false))
  assert.deepEqual([card.title, card.notes[0], card.upload], ['No pagues todavía', LAPSED, true])
  assert.doesNotMatch(card.notes.join(' '), /mientras Registro revisa/)
})

test('C18: with the new document in review nothing asks to upload, and a paid student is not told to hold payment', () => {
  const paid = waitingPayment(lapsedView('revision', true))
  assert.deepEqual([paid.title, paid.upload], ['Estamos revisando tu documento', false])
  assert.deepEqual([waitingPayment(lapsedView('revision', false)).title, waitingPayment(lapsedView('revision', false)).upload], ['No pagues todavía', false])
})

test('C18: the stepper points at the document, and a paid payment reads as registered', () => {
  const paid = enablementSteps(lapsedView('subir', true))
  assert.deepEqual([paid.current, paid.steps[2].status], ['documento', 'Pago registrado'])
  const owing = enablementSteps(lapsedView('subir', false))
  assert.deepEqual([owing.current, owing.steps[2].status, owing.steps[2].text], ['documento', 'No pagues todavía', LAPSED])
  assert.equal(enablementSteps(lapsedView('revision', true)).steps[2].status, 'Pago registrado')
})

test('C18: Home sends the student to upload the document', () => {
  const view = homeHero(lapsedView('subir', true), [])
  assert.match(plain(view.lead), /Sube tu documento de nuevo/)
  assert.equal(view.cta.label, 'Sube tu documento')
  assert.equal(homeHero(lapsedView('revision', true), []).cta.label, 'Ver mi rematrícula')
})
