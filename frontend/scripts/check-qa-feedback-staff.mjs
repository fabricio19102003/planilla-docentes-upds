// qa-feedback-dec14 T2 (staff UI): S1 tickets scroll inside their container, S6 course sheet, S7 dependent filters,
// S8 change of the main group. Pure helpers first, then the structural contract of the components.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import { courseSeason, enrollmentProgress, weekGrid } from '../src/lib/intensiveCourses.ts'
import { ticketCourseItems, withTicketFilter } from '../src/lib/intensiveTickets.ts'
import {
  canChangeMainGroup,
  groupFilterItems,
  groupPickState,
  mainGroupChangeNotice,
  mainGroupChangeOf,
  mainGroupChangeProblem,
  mainGroupChangeSummary,
  withInboxFilter,
} from '../src/lib/reenrollmentState.ts'

const root = resolve(import.meta.dirname, '..')
const read = (path) => readFileSync(resolve(root, path), 'utf8')

const windowGroups = [
  { id: 11, code: 'M-01', semester: 3, shift: 'M' },
  { id: 12, code: 'N-01', semester: 3, shift: 'N' },
  { id: 21, code: 'T-02', semester: 4, shift: 'T' },
  { id: 71, code: 'M-07', semester: 7, shift: 'M' },
]
const filters = (over = {}) => ({ status: 'pendiente', semester: '', search: '', foreign: 'all', page: 1, assignee: '', group: '', ...over })
const group = (over = {}) => ({ id: 22, code: 'N-02', shift: 'N', semester: 4, capacity: 30, taken: 10, free: 20, is_full: false, ...over })

// ── S7 · dependent filters ─────────────────────────────────────────────────────────────────────

test('S7 with a semester chosen the group list holds only the groups of that semester', () => {
  assert.deepEqual(groupFilterItems(windowGroups, '7'), [
    { value: 'all', label: 'Todos los grupos' },
    { value: '71', label: 'Sem. 7 · M-07 · Mañana' },
  ])
  assert.deepEqual(groupFilterItems(windowGroups, '3').map((item) => item.value), ['all', '11', '12'])
  assert.deepEqual(groupFilterItems(windowGroups, '9'), [{ value: 'all', label: 'Todos los grupos' }])
})

test('S7 without a semester the group list keeps every group of the window', () => {
  assert.deepEqual(groupFilterItems(windowGroups, '').map((item) => item.value), ['all', '11', '12', '21', '71'])
  assert.deepEqual(groupFilterItems(windowGroups).map((item) => item.value), ['all', '11', '12', '21', '71'])
  assert.deepEqual(groupFilterItems(undefined, '7'), [{ value: 'all', label: 'Todos los grupos' }])
})

test('S7 changing the semester clears a group that no longer matches and keeps one that does', () => {
  const next = withInboxFilter(filters({ semester: '3', group: '11', page: 4 }), { semester: '4' }, windowGroups)
  assert.equal(next.group, '')
  assert.equal(next.semester, '4')
  assert.equal(next.page, 1)
  assert.equal(withInboxFilter(filters({ semester: '3', group: '11' }), { semester: '3' }, windowGroups).group, '11')
  // clearing the semester keeps the group: every group is listed again
  assert.equal(withInboxFilter(filters({ semester: '3', group: '11' }), { semester: '' }, windowGroups).group, '11')
  // the first semester chosen drops a group of another semester
  assert.equal(withInboxFilter(filters({ semester: '', group: '71' }), { semester: '3' }, windowGroups).group, '')
})

test('S7 other filters leave the group alone, and an unknown group list never clears it', () => {
  assert.equal(withInboxFilter(filters({ semester: '3', group: '11' }), { search: 'ana' }, windowGroups).group, '11')
  assert.equal(withInboxFilter(filters({ semester: '3', group: '11' }), { search: 'ana' }, windowGroups).page, 1)
  assert.equal(withInboxFilter(filters({ semester: '3', group: '11' }), { semester: '4' }, undefined).group, '11')
  // choosing a group is taken as is
  assert.equal(withInboxFilter(filters({ semester: '3' }), { group: '12' }, windowGroups).group, '12')
})

test('S7 intensive tickets: the course options follow the typed period', () => {
  const courses = [
    { id: 7, term_code: 'VER/2027', subject: { code: 'BIO 0100' } },
    { id: 8, term_code: 'INV/2026', subject: { code: 'QUI 0200' } },
  ]
  assert.deepEqual(ticketCourseItems(courses, ''), [
    { value: 'all', label: 'Todos los cursos' }, { value: '7', label: 'BIO 0100 · VER/2027' }, { value: '8', label: 'QUI 0200 · INV/2026' },
  ])
  assert.deepEqual(ticketCourseItems(courses, 'ver').map((item) => item.value), ['all', '7'])
  assert.deepEqual(ticketCourseItems(courses, ' INV/2026 ').map((item) => item.value), ['all', '8'])
  assert.deepEqual(ticketCourseItems(undefined, 'VER'), [{ value: 'all', label: 'Todos los cursos' }])
})

test('S7 intensive tickets: a new period clears a course of another period and keeps one that still matches', () => {
  const courses = [
    { id: 7, term_code: 'VER/2027', subject: { code: 'BIO 0100' } },
    { id: 8, term_code: 'INV/2026', subject: { code: 'QUI 0200' } },
  ]
  const base = { term_code: '', course_id: '7', status: '', payment: '', search: '', assignee: '', page: 3 }
  assert.equal(withTicketFilter(base, { term_code: 'VER' }, courses).course_id, '7')
  assert.equal(withTicketFilter(base, { term_code: 'INV' }, courses).course_id, '')
  assert.equal(withTicketFilter(base, { term_code: '' }, courses).course_id, '7')
  assert.equal(withTicketFilter(base, { term_code: 'VER' }, courses).page, 1)
  // without the course list the previous rule holds: any new period drops the course
  assert.equal(withTicketFilter(base, { term_code: 'VER' }).course_id, '')
})

// ── S8 · change of the main group ──────────────────────────────────────────────────────────────

test('S8 pendiente, observada and realizada requests can change group; anulada cannot', () => {
  for (const status of ['pendiente', 'observada', 'realizada']) assert.equal(canChangeMainGroup(status), true, status)
  assert.equal(canChangeMainGroup('anulada'), false)
})

test('S8 a group tile is selectable unless it is the current group, full or without capacity', () => {
  assert.deepEqual(groupPickState(group(), 21), { selectable: true, reason: null })
  assert.deepEqual(groupPickState(group({ id: 21 }), 21), { selectable: false, reason: 'Grupo actual' })
  assert.deepEqual(groupPickState(group({ taken: 30, free: 0, is_full: true }), 21), { selectable: false, reason: 'Lleno' })
  assert.deepEqual(groupPickState(group({ capacity: null, free: null }), 21), { selectable: false, reason: 'Sin cupo definido' })
})

test('S8 the change needs another group and a reason of 5 to 500 characters once trimmed', () => {
  assert.equal(mainGroupChangeProblem({ groupId: null, currentGroupId: 21, reason: 'Sin cupos en el grupo' }), 'Elige el grupo nuevo')
  assert.equal(mainGroupChangeProblem({ groupId: 21, currentGroupId: 21, reason: 'Sin cupos en el grupo' }), 'La solicitud ya está en ese grupo')
  assert.equal(mainGroupChangeProblem({ groupId: 22, currentGroupId: 21, reason: '   ' }), 'Escribe el motivo del cambio')
  assert.equal(mainGroupChangeProblem({ groupId: 22, currentGroupId: 21, reason: ' abc ' }), 'El motivo debe tener al menos 5 caracteres')
  assert.equal(mainGroupChangeProblem({ groupId: 22, currentGroupId: 21, reason: 'x'.repeat(501) }), 'El motivo no puede superar los 500 caracteres')
  assert.equal(mainGroupChangeProblem({ groupId: 22, currentGroupId: 21, reason: ' abcde ' }), null)
  assert.equal(mainGroupChangeProblem({ groupId: 22, currentGroupId: 21, reason: 'x'.repeat(500) }), null)
})

test('S8 the confirmation summarises from → to, the reason and the subjects that may go back to «Por asignar»', () => {
  const items = [
    { id: 5, kind: 'recursado', subject_code: 'MAT 101', subject_name: 'Matemática I', semester: 3, group: { id: 11, code: 'M-01', shift: 'M', blocks: [] } },
    { id: 6, kind: 'pendiente', subject_code: 'FIS 102', subject_name: 'Física I', semester: 2, group: null },
  ]
  const summary = mainGroupChangeSummary({
    studentName: 'Valeria Mamani', status: 'pendiente', from: { code: 'T-02', shift: 'T' }, to: group(), reason: '  El grupo T-02 se quedó sin cupos  ', items,
  })
  assert.equal(summary.title, 'Cambiar el grupo principal')
  assert.equal(summary.confirmLabel, 'Cambiar grupo')
  assert.deepEqual(summary.rows, [
    { label: 'Estudiante', value: 'Valeria Mamani' },
    { label: 'Grupo actual', value: 'T-02 · Tarde' },
    { label: 'Grupo nuevo', value: 'N-02 · Noche' },
    { label: 'Motivo', value: 'El grupo T-02 se quedó sin cupos' },
  ])
  assert.match(summary.warning, /vuelven a «Por asignar»/)
  assert.match(summary.warning, /Matemática I \(MAT 101\)/)
  assert.doesNotMatch(summary.warning, /Física I/)
  assert.match(summary.consequence, /El estudiante verá el aviso y el motivo/)
})

test('S8 without subjects with a group the summary has no «Por asignar» warning; a realizada request reminds the academic system', () => {
  const base = { studentName: 'Ana', from: { code: 'T-02', shift: 'T' }, to: group(), reason: 'Sin cupos en T-02', items: [] }
  assert.equal(mainGroupChangeSummary({ ...base, status: 'pendiente' }).warning, null)
  assert.match(mainGroupChangeSummary({ ...base, status: 'realizada' }).warning, /ya está realizada.*sistema académico/)
})

test('S8 the history event is a note with details.type main_group_changed carrying from, to, reason and the subjects sent back', () => {
  const event = {
    id: 9, kind: 'note', actor_name: 'Rosa Registro', message: null,
    details: {
      type: 'main_group_changed', from_group_id: 21, from_code: 'T-02', to_group_id: 22, to_code: 'N-02', reason: 'Sin cupos',
      unassigned_items: [{ subject_code: 'MAT 101', subject_name: 'Matemática I' }],
    },
  }
  assert.deepEqual(mainGroupChangeOf(event), {
    fromCode: 'T-02', toCode: 'N-02', reason: 'Sin cupos', unassigned: [{ subject_code: 'MAT 101', subject_name: 'Matemática I' }],
  })
  assert.equal(mainGroupChangeOf({ ...event, details: { type: 'other' } }), null)
  assert.equal(mainGroupChangeOf({ ...event, details: null }), null)
  assert.deepEqual(mainGroupChangeOf({ ...event, details: { type: 'main_group_changed', from_code: 'A', to_code: 'B' } }),
    { fromCode: 'A', toCode: 'B', reason: '', unassigned: [] })
})

test('S8 after the change the staff reads the new group and the subjects that went back to «Por asignar»', () => {
  assert.equal(mainGroupChangeNotice('N-02', []), 'El grupo principal ahora es N-02.')
  assert.equal(
    mainGroupChangeNotice('N-02', [{ subject_code: 'MAT 101', subject_name: 'Matemática I' }, { subject_code: 'FIS 102', subject_name: 'Física I' }]),
    'El grupo principal ahora es N-02. Volvieron a «Por asignar»: Matemática I (MAT 101), Física I (FIS 102).',
  )
})

// ── S6 · course sheet helpers ──────────────────────────────────────────────────────────────────

test('S6 the season comes from the period code', () => {
  assert.equal(courseSeason('VER/2027'), 'verano')
  assert.equal(courseSeason('INV/2026'), 'invierno')
  assert.equal(courseSeason('XYZ'), null)
})

test('S6 enrollment progress compares the enrolled students with the minimum and the capacity', () => {
  assert.deepEqual(enrollmentProgress({ enrolled: 3, min_enrolled: 5, capacity: 30 }), {
    enrolled: 3, min: 5, capacity: 30, minPercent: 60, capacityPercent: 10, reached: false,
  })
  assert.deepEqual(enrollmentProgress({ enrolled: 12, min_enrolled: 5, capacity: 30 }), {
    enrolled: 12, min: 5, capacity: 30, minPercent: 100, capacityPercent: 40, reached: true,
  })
  assert.equal(enrollmentProgress({ enrolled: 0, min_enrolled: 0, capacity: 0 }).minPercent, 100)
  assert.equal(enrollmentProgress({ enrolled: 0, min_enrolled: 0, capacity: 0 }).capacityPercent, 0)
})

test('S6 the week grid places each block by day and time inside the visible hours', () => {
  const grid = weekGrid([
    { id: 2, weekday: 3, start_time: '14:00', end_time: '16:30', classroom: null },
    { id: 1, weekday: 1, start_time: '08:00', end_time: '10:00', classroom: { id: 4, code: 'A-101', name: 'Aula 101' } },
  ])
  assert.deepEqual(grid.days.map((day) => day.short), ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'])
  assert.equal(grid.startHour, 8)
  assert.equal(grid.endHour, 17)
  assert.deepEqual(grid.hours, [8, 9, 10, 11, 12, 13, 14, 15, 16])
  const [first, second] = grid.blocks
  assert.equal(first.id, 1)
  assert.equal(first.dayIndex, 0)
  assert.equal(first.top, 0)
  assert.ok(Math.abs(first.height - (2 / 9) * 100) < 1e-9)
  assert.equal(first.room, 'A-101')
  assert.equal(second.dayIndex, 2)
  assert.ok(Math.abs(second.top - (6 / 9) * 100) < 1e-9)
  assert.ok(Math.abs(second.height - (2.5 / 9) * 100) < 1e-9)
  assert.equal(second.room, null)
  assert.equal(second.label, 'Mié 14:00–16:30')
})

test('S6 a course without blocks has an empty grid', () => {
  assert.deepEqual(weekGrid([]).blocks, [])
  assert.deepEqual(weekGrid([]).hours, [])
})

// ── S1 · scroll inside the tickets container (structural) ──────────────────────────────────────

test('S1 the shared viewport region scrolls on its own, is focusable and keeps the header sticky', () => {
  const region = read('src/components/reenrollment/TicketsViewport.tsx')
  assert.match(region, /export function TicketsViewport\(/)
  assert.match(region, /role="region"/)
  assert.match(region, /tabIndex=\{0\}/)
  assert.match(region, /overflow-auto/)
  assert.match(region, /focus-visible:ring/)
  assert.match(region, /export const STICKY_HEAD\b/)
  assert.match(region, /sticky top-0/)
  assert.match(region, /scroll-pt-/)
  assert.match(region, /export const VIEWPORT_PAGE\b/)
  assert.match(region, /100dvh/)
  assert.match(region, /lg:/)
})

test('S1 the staff re-enrollment page fixes its header, filters and metrics and scrolls only the tickets', () => {
  const page = read('src/pages/ReenrollmentPage.tsx')
  assert.match(page, /VIEWPORT_PAGE/)
  assert.match(page, /<TicketsViewport\b/)
  assert.match(page, /STICKY_HEAD/)
  assert.doesNotMatch(page, /<TableCard\b/)
  assert.match(page, /<Tabs value=\{tab\} onValueChange=/)
  assert.match(page, /withInboxFilter\(/)
  assert.match(page, /groupFilterItems\(windowGroups\.data, filters\.semester\)/)
})

test('S1 the board gives every column its own scroll and the board region the viewport height', () => {
  const board = read('src/components/reenrollment/RequestBoard.tsx')
  assert.match(board, /lg:overflow-y-auto/)
  assert.match(board, /lg:min-h-0/)
  assert.match(board, /lg:flex-1/)
  assert.match(board, /role="group" aria-label="Tablero de solicitudes"/)
  assert.match(board, /scroll-pt-/)
})

test('S1 the intensive «Solicitudes» list scrolls inside its container too', () => {
  const panel = read('src/components/intensive/TicketsPanel.tsx')
  const page = read('src/pages/IntensiveCoursesPage.tsx')
  assert.match(panel, /<TicketsViewport\b/)
  assert.match(panel, /STICKY_HEAD/)
  assert.doesNotMatch(panel, /<TableCard\b/)
  assert.match(panel, /ticketCourseItems\(/)
  assert.match(panel, /withTicketFilter\(current, patch, courses\.data\)/)
  assert.match(page, /VIEWPORT_PAGE/)
  assert.match(page, /<Tabs value=\{tab\} onValueChange=/)
  // the courses tab keeps its own table card
  assert.match(page, /<TableCard\b/)
})

test('S1 the metrics keep their totals in view and fold the charts and tables behind a disclosure', () => {
  const metrics = read('src/components/reenrollment/MetricsPanel.tsx')
  assert.match(metrics, /<Collapsible\b/)
  assert.match(metrics, /Ver gráficos<span className="sr-only @min-\[1260px\]:not-sr-only"> y carga por responsable<\/span>/)
  assert.match(metrics, /metricTiles\(metrics\)/)
})

// ── S8 · sheet structure ────────────────────────────────────────────────────────────────────────

test('S8 the hook calls PUT /requests/{id}/main-group and refreshes tickets, inbox and groups', () => {
  const hooks = read('src/api/hooks/useReenrollment.ts')
  assert.match(hooks, /export function useChangeMainGroup\(/)
  assert.match(hooks, /api\.put<[^>]*>\(`\$\{root\}\/requests\/\$\{id\}\/main-group`, \{ group_id: groupId, reason \}\)/)
  const body = hooks.slice(hooks.indexOf('export function useChangeMainGroup('))
  assert.match(body.slice(0, body.indexOf('\n}\n')), /useInvalidate\(\[\.\.\.key\]\)/)
  assert.match(body.slice(0, body.indexOf('\n}\n')), /onSettled: invalidate/)
})

test('S8 the groups section offers «Cambiar grupo» with the capacity tiles, a mandatory reason and a confirmation', () => {
  const groups = read('src/components/reenrollment/RequestGroups.tsx')
  const sheet = read('src/components/reenrollment/RequestSheet.tsx')
  assert.match(sheet, /<SemesterGroups request=\{data\} \/>/)
  assert.match(groups, /canChangeMainGroup\(/)
  assert.match(groups, /Cambiar grupo/)
  assert.match(groups, /groupPickState\(/)
  assert.match(groups, /type="radio"/)
  assert.match(groups, /disabled=\{!pick\.selectable\}/)
  assert.match(groups, /htmlFor="main-group-reason"/)
  assert.match(groups, /mainGroupChangeProblem\(/)
  assert.match(groups, /<ConfirmAlertDialog\b/)
  assert.match(groups, /mainGroupChangeSummary\(/)
  assert.match(groups, /useChangeMainGroup\(/)
  assert.match(groups, /apiErrorMessage\(change\.error/)
  assert.match(groups, /mainGroupChangeNotice\(/)
  assert.match(groups, /aria-label="Grupos del semestre"/)
  assert.doesNotMatch(groups, /#[0-9a-fA-F]{6}\b/)
})

test('S8 the history shows the change event with from, to and reason', () => {
  const sheet = read('src/components/reenrollment/RequestSheet.tsx')
  assert.match(sheet, /mainGroupChangeOf\(event\)/)
  assert.match(sheet, /ArrowRight/)
})

// ── S6 · sheet structure ───────────────────────────────────────────────────────────────────────

test('S6 the course sheet has a season band, stat chips, tinted section cards and a mini week grid', () => {
  const sheet = read('src/components/intensive/CourseSheet.tsx')
  const parts = read('src/components/intensive/CourseParts.tsx')
  assert.match(sheet, /data-season=\{/)
  assert.match(sheet, /courseSeason\(/)
  assert.match(sheet, /aria-label="Datos clave"/)
  assert.match(sheet, /<Section title="Horario" icon=\{CalendarDays\}/)
  assert.match(sheet, /<Section title=\{`Inscripciones \(/)
  assert.match(sheet, /<Section title="Pagos" icon=\{/)
  assert.match(sheet, /<Section title="Apertura" icon=\{/)
  assert.match(sheet, /<Section title="Inscripción" icon=\{/)
  assert.match(sheet, /<WeekGrid\b/)
  assert.match(sheet, /<CountUp\b/)
  assert.match(sheet, /SectionHeader/)
  assert.match(sheet, /from '@\/components\/reenrollment\/TicketParts'/)
  assert.match(parts, /export const SEASON_BAND\b/)
  assert.match(parts, /export function WeekGrid\(/)
  assert.match(parts, /role="img"|role="table"|role="list"/)
  assert.match(parts, /motion-reduce:/)
  assert.match(parts, /export function ProgressRing\(/)
  assert.match(parts, /aria-label="Horario semanal"/)
  assert.doesNotMatch(sheet + parts, /#[0-9a-fA-F]{6}\b/, 'SIPAD tokens only, no hex colours')
  assert.doesNotMatch(sheet + parts, /\b(?:bg|text|border)-(?:red|blue|green|amber|violet|emerald|orange|sky)-\d/, 'no raw palette colours')
})

test('S6 the course sheet keeps every behaviour and anchor it had', () => {
  const sheet = read('src/components/intensive/CourseSheet.tsx')
  for (const text of ['Editar curso', 'Confirmar curso', 'No abrir', 'El curso no se abrió', 'Todavía no hay inscripciones pagadas.',
    'Sin control de pagos', 'Por definir', 'Plantilla de pago', 'Pago docente', 'Precio por estudiante']) {
    assert.ok(sheet.includes(text), text)
  }
  assert.match(sheet, /aria-label="Inscripciones del curso"/)
  assert.match(sheet, /<TicketRow\b/)
  assert.match(sheet, /<TicketSheet\b/)
  assert.match(sheet, /<CloseCourseDialog\b/)
  assert.match(sheet, /openingView\(/)
  assert.match(sheet, /classesLabel\(/)
  assert.match(sheet, /useCourseTickets\(/)
})

test('S1 below lg the tickets region never traps the page scroll', () => {
  const viewport = read('src/components/reenrollment/TicketsViewport.tsx')
  assert.doesNotMatch(viewport, /(^|[\s"'])overscroll-contain/, 'overscroll-contain must be lg-scoped')
  assert.match(viewport, /lg:overscroll-contain/)
})

test('S6 the payment tally counts only live enrollments', async () => {
  const { coursePaymentCounts } = await import('../src/lib/intensiveCourses.ts')
  const rows = [
    { status: 'pendiente', payment: { status: 'pendiente' } },
    { status: 'realizada', payment: { status: 'pagado' } },
    { status: 'anulada', payment: { status: 'pendiente' } },
    { status: 'pendiente', payment: { status: 'sin_control' } },
  ]
  assert.deepEqual(coursePaymentCounts(rows), { pagado: 1, pendiente: 1, sin_control: 1 })
  assert.match(read('src/components/intensive/CourseSheet.tsx'), /coursePaymentCounts\(rows\)/)
})
