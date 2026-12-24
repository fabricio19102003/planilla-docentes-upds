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
const PAID = { status: 'al_dia', reasons: [] }
const UNPAID = { status: 'no_al_dia', reasons: ['Cuota 5 vencida'] }
const FOREIGN = { is_foreign: true, migration_regularizado: false }
const CLEARED = { is_foreign: true, migration_regularizado: true }
const NATIONAL = { is_foreign: false, migration_regularizado: null }
const hero = (over = {}, submissions = []) => homeHero({ window: OPEN, request: null, payment: PAID, gates: NATIONAL, ...over }, submissions)
const plain = (text) => text.replaceAll('**', '')

test('Home hero: a foreign student without the migration document is told to upload it, not to request', () => {
  const view = hero({ gates: FOREIGN, payment: UNPAID })
  assert.match(plain(view.lead), /Sube tu documento migratorio/)
  assert.equal(view.cta.label, 'Sube tu documento migratorio')
  assert.equal(view.cta.to, '/estudiante/rematricula')
  assert.doesNotMatch(view.cta.label, /Solicitar/)
})

test('Home hero: a document in review waits for Registro; a rejected one asks to upload again with the reason', () => {
  const review = hero({ gates: FOREIGN }, [{ id: 1, status: 'en_revision' }])
  assert.match(plain(review.lead), /Registro está revisando tu documento migratorio/)
  assert.equal(review.cta.label, 'Ver mi rematrícula')
  const rejected = hero({ gates: FOREIGN }, [{ id: 2, status: 'rechazado', rejection_reason: 'Foto borrosa' }])
  assert.match(plain(rejected.lead), /Foto borrosa/)
  assert.equal(rejected.cta.label, 'Sube tu documento migratorio')
})

test('Home hero: with the document approved but payments due the step is «Pago pendiente»', () => {
  const view = hero({ gates: CLEARED, payment: UNPAID })
  assert.match(plain(view.lead), /Pago pendiente/)
  assert.match(plain(view.lead), /pagos\.upds\.edu\.bo/)
  assert.equal(view.cta.label, 'Ver mi pago pendiente')
})

test('Home hero: every step done and the window open means «Elige tu grupo» with the closing date', () => {
  const view = hero({ gates: CLEARED })
  assert.match(plain(view.lead), /Elige tu grupo/)
  assert.match(plain(view.lead), /20\/12\/2026/)
  assert.equal(view.cta.label, 'Elige tu grupo')
  assert.equal(hero().cta.label, 'Elige tu grupo', 'a national student only needs the payment')
})

test('Home hero: a sent request shows its status and can be edited while the window is open', () => {
  const view = hero({ request: { status: 'pendiente' } })
  assert.match(plain(view.lead), /en revisión/)
  assert.match(plain(view.lead), /20\/12\/2026/)
  assert.equal(view.cta.label, 'Ver mi solicitud')
  assert.equal(hero({ window: CLOSED, request: { status: 'pendiente' } }).cta.label, 'Ver mi rematrícula')
})

test('Home hero: an observed request says so and asks to fix it', () => {
  const view = hero({ request: { status: 'observada', observation_label: 'Pago' } })
  assert.match(plain(view.lead), /observada/)
  assert.match(plain(view.lead), /Pago/)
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
  const closed = hero({ window: CLOSED })
  assert.match(plain(closed.lead), /cerrada/)
  assert.equal(closed.cta.label, 'Ver mi rematrícula')
})

test('Home hero: a cancelled request goes back to the enablement steps', () => {
  assert.equal(hero({ request: { status: 'anulada' } }).cta.label, 'Elige tu grupo')
})

test('Home hero speaks Portuguese', () => {
  const pt = makeTranslator('pt-BR')
  const view = homeHero({ window: OPEN, request: { status: 'realizada' }, payment: PAID, gates: NATIONAL }, [], pt)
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

test('the hero follows the newest migration document: an expired approval after a rejection is expired, not rejected', () => {
  const rejected = { id: 1, status: 'rechazado', rejection_reason: 'Foto borrosa' }
  const expired = { id: 2, status: 'aprobado', expires_on: '2020-03-05' }
  const view = hero({ gates: FOREIGN }, [rejected, expired])
  assert.match(view.lead, /^Tu documento venció el 05\/03\/2020\. /)
  assert.doesNotMatch(view.lead, /rechazó/)
  assert.match(hero({ gates: FOREIGN }, [expired, { ...rejected, id: 3 }]).lead, /rechazó tu documento migratorio: Foto borrosa\./)
})
