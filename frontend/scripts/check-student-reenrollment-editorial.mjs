import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import { expandMessages } from './check-student-i18n-source.mjs'

import {
  chosenSummary,
  confirmSubmitSummary,
  enablementSteps,
  nextAction,
  sentNotice,
  submitKind,
  firstChoiceClash,
  groupSeats,
  requestFlow,
  shiftIconName,
  shiftTurnoName,
} from '../src/components/student/reenrollment/reenrollment-view.ts'
import { loadStudentDictionary, makeTranslator } from '../src/i18n/student/core.ts'
import { paymentLineLabel, reenrollmentRefetchInterval, seatEndsOn, shownPayment, waitingPayment } from '../src/lib/studentSteps.ts'

// S1-S3 (T6): Rematrícula in the editorial style of artboard 03: turno cards with a seats meter, recursado switch +
// custom combobox, subject chips, summary sheet with the receipt and a sticky glass submit bar.

const root = resolve(import.meta.dirname, '..')
const read = (path) => expandMessages(readFileSync(resolve(root, path), 'utf8'))
const page = read('src/pages/student/StudentReenrollmentPage.tsx')
const css = existsSync(resolve(root, 'src/styles/student/reenrollment.css')) ? read('src/styles/student/reenrollment.css') : ''
const dir = resolve(root, 'src/components/student/reenrollment')
const parts = existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith('.tsx')) : []
const ui = [page, ...parts.map((name) => read(`src/components/student/reenrollment/${name}`))].join('\n')

const group = (over = {}) => ({ id: 1, code: 'M-01', shift: 'M', semester: 4, capacity: 40, taken: 1, free: 39, is_full: false, ...over })

test('the turno of a group picks the sun, sunset or moon icon', () => {
  assert.equal(shiftIconName('M'), 'sun')
  assert.equal(shiftIconName('T'), 'sunset')
  assert.equal(shiftIconName('N'), 'moon')
  assert.equal(shiftIconName('X'), 'sun')
  assert.equal(shiftTurnoName('M'), 'Turno mañana')
  assert.equal(shiftTurnoName('T'), 'Turno tarde')
  assert.equal(shiftTurnoName('N'), 'Turno noche')
  assert.equal(shiftTurnoName('X'), 'Turno X')
})

test('the seats meter reads "N de M libres" from the cupos data and tones by how full the group is', () => {
  assert.deepEqual(groupSeats(group()), { free: 39, capacity: 40, occupied: 1, text: '39 de 40 libres', tone: 'ok', full: false, segments: 40 })
  assert.deepEqual(groupSeats(group({ taken: 34, free: 6 })), { free: 6, capacity: 40, occupied: 34, text: '6 de 40 libres', tone: 'warn', full: false, segments: 40 })
  assert.deepEqual(groupSeats(group({ taken: 40, free: 0, is_full: true })), { free: 0, capacity: 40, occupied: 40, text: '0 de 40 libres', tone: 'bad', full: true, segments: 40 })
  // Large groups draw at most 40 segments.
  assert.equal(groupSeats(group({ capacity: 200, taken: 20, free: 180 })).segments, 40)
  // No capacity data, no meter.
  assert.equal(groupSeats(group({ capacity: null, free: null })), null)
})

test('the request flow marks the step of each status and keeps Registro\'s observation visible', () => {
  const pending = requestFlow('pendiente')
  assert.deepEqual(pending.steps.map((step) => step.label), ['Enviada', 'En revisión', 'Realizada'])
  assert.equal(pending.current, 1)
  assert.equal(pending.label, 'En revisión')
  assert.equal(pending.tone, 'warn')
  assert.equal(pending.hint, 'En revisión: Registro todavía no completó tu rematrícula.')
  const done = requestFlow('realizada')
  assert.equal(done.current, 3)
  assert.equal(done.label, 'Realizada')
  assert.equal(done.tone, 'ok')
  const observed = requestFlow('observada')
  assert.deepEqual(observed.steps.map((step) => step.label), ['Enviada', 'Observada', 'Realizada'])
  assert.equal(observed.current, 1)
  assert.equal(observed.label, 'Observada')
  assert.equal(observed.tone, 'bad')
})

test('the sticky bar summarises the chosen group and the recursado count', () => {
  assert.equal(chosenSummary(group(), 0), 'M-01 · Mañana · sin recursado')
  assert.equal(chosenSummary(group({ code: 'T-01', shift: 'T' }), 1), 'T-01 · Tarde · 1 recursado')
  assert.equal(chosenSummary(group({ code: 'N-01', shift: 'N' }), 3), 'N-01 · Noche · 3 recursados')
  assert.equal(chosenSummary(undefined, 2), 'Sin grupo elegido · 2 recursados')
})

test('S9 the reprobadas money comes from the API plans: no recursado fee or cap is computed in the browser', () => {
  for (const path of ['src/components/student/reenrollment/reenrollment-view.ts', 'src/lib/studentPortalState.ts', 'src/lib/studentReceipt.ts', 'src/lib/reenrollmentPlans.ts']) {
    const source = readFileSync(resolve(root, path), 'utf8')
    assert.doesNotMatch(source, /RECURSADO_CHARGED_MAX|per_subject|recursadoCharge|estimateAmounts/, `${path} computes no recursado fee`)
  }
})

test('Rematrícula leaves no native select or details: group cards and chips replace them and the extra subjects are informative', () => {
  assert.doesNotMatch(ui, /<select\b/)
  assert.doesNotMatch(ui, /<option\b/)
  assert.doesNotMatch(ui, /<details\b/)
  assert.doesNotMatch(ui, /<summary\b/)
  assert.doesNotMatch(ui, /list-disc/)
  assert.doesNotMatch(ui, /role="switch"|No la curso este período/, 'the student no longer opts in or out of recursado subjects')
  assert.match(ui, /rm-pick/)
})

test('S4/S12 the subjects are accessible checkboxes by group with counts; pendientes are included and blocked ones are apart', () => {
  assert.match(page, /<SubjectChoice\b/)
  const choice = read('src/components/student/reenrollment/SubjectChoice.tsx')
  assert.match(choice, /type="checkbox"/)
  assert.match(choice, /<fieldset\b/)
  assert.match(choice, /<legend\b/)
  assert.match(choice, /choiceCounts\(/)
  assert.match(choice, /disabled=\{disabled\}/)
  assert.match(choice, /aria-describedby=/)
  assert.ok(read('src/components/student/reenrollment/ExtraSubjects.tsx').includes('Incluida automáticamente'))
  assert.match(choice, /\{problem \?\? notice\}/, 'the inline message of an empty or over-limit choice, or of a refused check (their text is pinned with choiceProblem)')
  assert.match(choice, /role="alert"/)
  assert.match(page, /<BlockedSubjects\b/)
  assert.match(page, /choiceProblem\(/)
})

test('group cards are keyboard radios with a turno icon, a seats meter and the selected state', () => {
  assert.match(ui, /type="radio"/)
  assert.match(ui, /name="main-group"/)
  assert.match(ui, /sp-radio-card/)
  assert.match(ui, /data-selected=/)
  assert.match(ui, /<Meter\b[^>]*segments=/)
  assert.match(ui, /\b(?:Sun|Sunset|Moon)\b[^\n]*lucide-react|lucide-react[^\n]*\b(?:Sun|Sunset|Moon)\b/s)
  assert.match(ui, /unavailable = group\.is_full && !selected/, 'full groups are unavailable unless already selected')
  assert.match(ui, /disabled=\{disabled \|\| unavailable\}/)
})

test('the summary sheet shows the total as a display figure with tips on the cuota and recursado fee rules', () => {
  assert.match(ui, /<DisplayFigure\b/)
  assert.match(ui, /<InfoTip\b/)
  assert.ok(ui.includes('Costo estimado del semestre'))
  assert.match(ui, /<ReceiptTicket\b/)
  assert.doesNotMatch(ui, /<PrintReceipt\b/, 'the thermal printer animation is gone')
  assert.match(ui, /semesterEstimate\(/)
  assert.match(ui, /receipt\.limitNote/)
})

test('the submit bar is sticky glass above the mobile tab bar, safe-area aware, and keeps the sending state', () => {
  assert.match(ui, /<SubmitBar\b/)
  assert.match(ui, /role="region"/)
  assert.match(ui, /aria-label="Confirmar elección"/)
  assert.match(css, /\.rm-sbar \{[^}]*position: sticky/)
  assert.match(css, /\.rm-sbar \{[^}]*bottom: calc\([^;]*safe-area-inset-bottom/)
  assert.match(ui, /className="rm-sbar sp-glass-sheet"/, 'the bar is a glass sheet (opaque without backdrop-filter or with reduced transparency)')
  assert.match(css, /@media \(min-width: 48rem\)[\s\S]*\.rm-sbar/, 'above the notch bar only below md')
  assert.match(ui, /<ThermalLoader\b/)
  assert.match(ui, /Guardando tu elección…/)
  assert.match(ui, /submit\.isPending/)
  assert.match(ui, /loading=\{submit\.isPending\}/)
  assert.match(ui, /disabled=\{problem !== null\}/)
})

test('the page keeps its guards: one PageHeader h1, Skeleton, Alerts, key strings and the submit rules', () => {
  assert.equal((page.match(/<PageHeader as="h1"/g) ?? []).length, 1)
  assert.equal((ui.match(/<h1\b/g) ?? []).length, 0)
  assert.match(page, /import \{ Skeleton \} from '@\/components\/ui\/skeleton'/)
  assert.match(page, /<Skeleton\b/)
  assert.match(page, /import \{[^}]*\bAlert\b[^}]*\} from '@\/components\/ui\/alert'/)
  for (const text of ['No se pudo cargar la rematrícula.', 'No encontramos tu historial académico; acércate a Registro.',
    'No se pudo guardar tu elección.', 'Guardar cambios', 'Confirmar elección', 'Materias para recursar', 'Materias pendientes',
    'Elige las materias que vas a cursar',
    'Las materias reprobadas se cobran en cuotas, según el plan que ves en tu comprobante, y se pagan en pagos.upds.edu.bo.',
    'No tienen costo de recursado.']) {
    assert.ok(ui.includes(text), `keeps "${text}"`)
  }
  assert.match(page, /buildSubmission\(mainGroup, choice\)/)
  assert.match(page, /submissionProblem\(view, mainGroup, t\)/)
  assert.match(page, /buildReceipt\(/)
})

test('the editorial CSS is a stylesheet of its own, imported by the page, with tokens only in the TSX', () => {
  assert.match(page, /import '@\/styles\/student\/reenrollment\.css'/)
  for (const selector of ['.rm-sbar', '.rm-group', '.rm-chip', '.rm-flow']) assert.ok(css.includes(selector), `${selector} is styled`)
  assert.match(css, /prefers-reduced-motion: reduce/)
  assert.match(css, /prefers-reduced-transparency|sp-glass-solid/)
  assert.match(css, /min-height: 2\.75rem|min-height: 44px|min-height: 3[0-9.]*rem/, 'touch targets of 44px or more')
  const HEX = /#[0-9a-fA-F]{3,8}\b/g
  assert.deepEqual(ui.match(HEX) ?? [], [])
  assert.deepEqual(ui.match(/(?:linear|radial)-gradient|\brgba?\(/g) ?? [], [])
  assert.deepEqual(ui.match(/\b(?:bg|text|border|ring|from|to|via|fill|stroke)-(?:gray|slate|zinc|neutral|red|amber|green|emerald|violet|purple|blue)-\d{2,3}\b/g) ?? [], [])
})

// reenrollment-launch-readiness S1/S4: cancel a request, only ready groups for the admin.

test('a cancelled request reads as Anulada and can be sent again', () => {
  const cancelled = requestFlow('anulada')
  assert.deepEqual(cancelled.steps.map((step) => step.label), ['Enviada', 'Anulada'])
  assert.equal(cancelled.label, 'Anulada')
  assert.match(cancelled.hint, /^Anulada: cancelaste tu solicitud/)
})

test('the page asks for confirmation before cancelling and offers it only while the server says so', () => {
  assert.match(page, /<StudentConfirmDialog[\s\S]*cancelRequestSummary\(/)
  assert.match(page, /useCancelReenrollment\(\)/)
  assert.match(page, /gates\.can_cancel/)
  assert.match(read('src/api/hooks/useStudentPortal.ts'), /'\/reenrollment\/request\/cancel'/)
})

test('the admin page lists the groups of the selected window that are not ready, with their reasons', () => {
  const admin = read('src/pages/ReenrollmentPage.tsx')
  assert.match(admin, /useWindowReadiness\(windowId\)/)
  assert.match(admin, /<ReadinessCard windowId=\{activeId\} \/>/)
  assert.match(admin, /group\.reasons\.map/)
  assert.match(read('src/api/hooks/useReenrollment.ts'), /`\$\{root\}\/windows\/\$\{windowId\}\/readiness`/)
})

// reenrollment-launch-readiness S2: schedule clashes between the chosen groups block the submission.

const blk = (subject_code, weekday, start_time, end_time, subject_name = `Materia ${subject_code}`) => ({ subject_code, subject_name, weekday, start_time, end_time })
const withBlocks = (over) => group({ blocks: [], ...over })

test('the chosen groups clash when two blocks of the same weekday overlap, and the message names the overlap', () => {
  const main = withBlocks({ id: 1, code: 'N-01', blocks: [blk('FUN 0300', 'monday', '08:00', '10:00', 'Fisiología')] })
  const recursado = withBlocks({ id: 2, code: 'M-01', semester: 1, blocks: [blk('LIN 0130', 'monday', '09:00', '11:00', 'Inglés Técnico I')] })

  assert.equal(
    firstChoiceClash(main, { 'LIN 0130': 2 }, { 1: [recursado] }),
    'Choque de horario: Fisiología (N-01) y Inglés Técnico I (M-01) el lunes de 09:00 a 10:00',
  )
})

test('blocks that only touch, other weekdays, unchosen subjects and no main group never clash', () => {
  const main = withBlocks({ id: 1, code: 'N-01', blocks: [blk('FUN 0300', 'monday', '08:00', '10:00')] })
  const recursado = withBlocks({ id: 2, code: 'M-01', semester: 1, blocks: [
    blk('LIN 0130', 'monday', '10:00', '12:00'), blk('LIN 0130', 'tuesday', '08:00', '10:00'),
    blk('MRF 0110', 'monday', '08:00', '10:00'),
  ] })

  assert.equal(firstChoiceClash(main, { 'LIN 0130': 2, 'MRF 0110': '' }, { 1: [recursado] }), null)
  assert.equal(firstChoiceClash(undefined, { 'LIN 0130': 2 }, { 1: [recursado] }), null)
  assert.equal(firstChoiceClash(main, {}, {}), null)
  assert.equal(firstChoiceClash(main, { 'LIN 0130': 99 }, { 1: [recursado] }), null)
})

test('the first clash follows weekday, start and subject code, and the weekday is Spanish in lowercase', () => {
  const main = withBlocks({ id: 1, code: 'N-01', blocks: [
    blk('DDD 0100', 'friday', '08:00', '10:00'), blk('CCC 0100', 'wednesday', '14:00', '16:00'),
  ] })
  const other = withBlocks({ id: 2, code: 'M-01', semester: 1, blocks: [
    blk('EEE 0100', 'friday', '09:00', '11:00'), blk('AAA 0100', 'wednesday', '15:00', '17:00'),
  ] })

  assert.equal(
    firstChoiceClash(main, { 'AAA 0100': 2, 'EEE 0100': 2 }, { 1: [other] }),
    'Choque de horario: Materia CCC 0100 (N-01) y Materia AAA 0100 (M-01) el miércoles de 15:00 a 16:00',
  )
  const saturday = withBlocks({ id: 3, code: 'S-01', blocks: [blk('AAA 0100', 'saturday', '08:00', '09:00'), blk('BBB 0100', 'saturday', '08:30', '09:30')] })
  assert.match(firstChoiceClash(saturday, {}, {}), / el sábado de 08:30 a 09:00$/)
})

test('the page shows the clash as an alert and keeps the submit button disabled while it exists', () => {
  assert.match(page, /firstChoiceClash\(/)
  assert.match(page, /clash && <Alert variant="error" role="alert"[^>]*><AlertTitle>\{clash\}<\/AlertTitle><\/Alert>/)
  assert.match(page, /problem=\{problem \?\? clash\}/)
  assert.match(read('src/lib/reenrollmentState.ts'), /blocks: GroupBlock\[\]/)
})

// reenrollment-tickets S1/S2: the confirmation survives the refetch, the page says what to do next, and sending asks first.

test('the next-action panel says the situation and the one next step for every case', () => {
  const open = { is_open: true }
  const closed = { is_open: false }
  const base = { windowEnds: '05/12/2026', paymentStatus: 'al_dia', paymentReasons: [] }
  const none = nextAction({ ...base, window: null, request: null })
  assert.equal(none.title, 'Todavía no hay una rematrícula programada.')
  assert.equal(nextAction({ ...base, window: closed, request: null }).title, 'La rematrícula no está abierta en este momento.')
  const fresh = nextAction({ ...base, window: open, request: null })
  assert.equal(fresh.title, 'Todavía no elegiste tu grupo.')
  assert.match(fresh.body, /05\/12\/2026/)
  const sent = nextAction({ ...base, window: open, request: { status: 'pendiente' } })
  assert.deepEqual([sent.tone, sent.title], ['info', 'Solicitud enviada: Registro la está revisando.'])
  assert.match(sent.body, /No tienes que hacer nada/)
  const owing = nextAction({ ...base, window: open, request: { status: 'pendiente' }, paymentStatus: 'no_al_dia', paymentReasons: ['Cuota 5 sin pagar'] })
  assert.equal(owing.tone, 'warning')
  assert.deepEqual(owing.details, ['Cuota 5 sin pagar'])
  assert.match(owing.body, /pagos\.upds\.edu\.bo/)
  const done = nextAction({ ...base, window: open, request: { status: 'realizada' } })
  assert.equal(done.title, 'Tu rematrícula fue realizada por Registro.')
  const cancelled = nextAction({ ...base, window: open, request: { status: 'anulada' } })
  assert.equal(cancelled.title, 'Tu elección anterior quedó sin efecto.')
  assert.match(cancelled.body, /de nuevo/)
  assert.doesNotMatch(nextAction({ ...base, window: closed, request: { status: 'anulada' } }).body, /de nuevo cuando/)
  const unknown = nextAction({ ...base, window: open, request: { status: 'algo_nuevo' } })
  assert.equal(unknown.tone, 'info')
  assert.ok(unknown.title && unknown.body, 'an unknown status never breaks the page')
})

test('S16: a released seat is said plainly, with the server notice, and only while the window allows choosing again', () => {
  const released = 'Se liberó tu lugar en el grupo M-01 porque no registramos tu pago hasta el 15/01/2027.'
  const open = nextAction({ window: { is_open: true }, request: { status: 'anulada' }, released })
  assert.deepEqual([open.tone, open.title], ['warning', 'Se liberó tu lugar'])
  assert.equal(open.body, released, 'the server notice says the group, the date and that they can choose again')
})

test('S20: «Cambio de materias» asks to change the subjects while the window is open', () => {
  const request = { status: 'observada', observation_reason: 'cambio_materias', observation_label: 'Cambio de materias', observation_message: 'Te falta una materia.' }
  const open = nextAction({ window: { is_open: true }, request })
  assert.equal(open.title, 'Registro observó tu solicitud: Cambio de materias.')
  assert.equal(open.body, 'Te falta una materia. Cambia tu grupo o tus materias aquí abajo y guarda: Registro la revisa de nuevo.')
  assert.match(nextAction({ window: { is_open: false }, request }).body, /acércate a Registro/)
})

test('the notice after saving says the choice is kept or that the request was already sent', () => {
  assert.equal(submitKind(null), 'elegida')
  assert.equal(submitKind({ status: 'anulada' }), 'elegida')
  assert.equal(submitKind({ status: 'por_pagar' }), 'guardada')
  assert.equal(submitKind({ status: 'observada' }), 'guardada')
  assert.equal(sentNotice('elegida'), 'Guardamos tu elección')
  assert.equal(sentNotice('guardada'), 'Cambios guardados')
  assert.equal(sentNotice('enviada'), 'Solicitud enviada')
})

const firstPayment = { amount: 2140, source: 'computed', lines: [
  { label: 'Cuota 1 del plan Sin beca', amount: 1650 }, { label: 'Cuota 1 de materias reprobadas', amount: 240 }, { label: 'Carnet universitario', amount: 250 },
] }

test('S15: before confirming, the dialog shows the plan, every line of the first payment and until when the seat is kept', () => {
  const base = { kind: 'elegida', semester: 4, groupLabel: 'M-01 · Mañana', extras: ['Anatomía (recursado)'], plan: 'Plan sin beca: 5 cuotas × 1.650 Bs = 8.250 Bs', total: '9.450 Bs' }
  const summary = confirmSubmitSummary({ ...base, firstPayment, seatUntil: '15/01/2027' })
  assert.deepEqual([summary.title, summary.confirmLabel], ['Confirmar elección', 'Confirmar elección'])
  assert.deepEqual(summary.rows.map((row) => [row.label, row.value]), [
    ['Semestre', '4'], ['Grupo', 'M-01 · Mañana'], ['Materias extra', 'Anatomía (recursado)'],
    ['Plan de pagos', 'Plan sin beca: 5 cuotas × 1.650 Bs = 8.250 Bs'], ['Costo estimado del semestre', '9.450 Bs'],
    ['Cuota 1 del plan Sin beca', '1.650 Bs'], ['Cuota 1 de materias reprobadas', '240 Bs'], ['Carnet universitario', '250 Bs'],
    ['Primer pago', '2.140 Bs'],
  ])
  assert.match(summary.consequence, /hasta el 15\/01\/2027/)
  assert.match(summary.consequence, /se envía sola/)
  assert.match(confirmSubmitSummary({ ...base, firstPayment, seatUntil: null }).consequence, /cuando Registro apruebe tu documento/)
  assert.equal(confirmSubmitSummary({ ...base, kind: 'guardada' }).confirmLabel, 'Guardar cambios')
  assert.equal(confirmSubmitSummary({ ...base, plan: null, extras: [] }).rows.length, 4, 'no plan row without a plan, no payment rows without one')
})

test('S16: the seat is kept the days of the window, never beyond the payment deadline', () => {
  assert.equal(seatEndsOn('2027-01-12', 3, '2027-01-30'), '2027-01-15')
  assert.equal(seatEndsOn('2027-01-29', 3, '2027-01-30'), '2027-01-30')
  assert.equal(seatEndsOn('2026-12-30', 3, '2027-01-30'), '2027-01-02')
})

// The order of enrollment-order S14: document, choice, payment, request.

const gates = (over = {}) => ({ is_foreign: false, document_status: 'aprobado', step: 'eleccion', can_edit: true, can_cancel: false, ...over })
const states = (input, submissions) => enablementSteps(input, submissions).steps.map((step) => `${step.key}:${step.state}`)
const choiceRequest = (over = {}) => ({
  status: 'por_pagar', main_group: { code: 'M-01' }, observation_reason: null, observation_label: null, observation_message: null,
  seat: { term_ends_on: '2027-01-15', paused: false, payment_deadline: '2027-01-30', first_payment: firstPayment }, snapshot: {}, ...over,
})

test('S14: every student sees document, choice, payment and request, in that order, driven by gates.step', () => {
  const none = enablementSteps({ request: null, gates: gates({ step: 'documento', document_status: 'sin_documento' }) })
  assert.deepEqual(none.steps.map((step) => step.label), ['Documento', 'Elección', 'Pago', 'Solicitud'])
  assert.deepEqual(states({ request: null, gates: gates({ step: 'documento', document_status: 'sin_documento' }) }), ['documento:current', 'eleccion:locked', 'pago:locked', 'solicitud:locked'])
  assert.equal(none.current, 'documento')
  assert.deepEqual(states({ request: null, gates: gates() }), ['documento:done', 'eleccion:current', 'pago:locked', 'solicitud:locked'])
  assert.deepEqual(states({ request: null, gates: gates({ document_status: 'en_revision' }) }), ['documento:waiting', 'eleccion:current', 'pago:locked', 'solicitud:locked'])
  assert.deepEqual(states({ request: null, gates: gates({ step: 'cerrada' }) }), ['documento:done', 'eleccion:locked', 'pago:locked', 'solicitud:locked'])
  assert.deepEqual(states({ request: choiceRequest(), gates: gates({ step: 'pago' }) }), ['documento:done', 'eleccion:done', 'pago:current', 'solicitud:locked'])
  assert.deepEqual(states({ request: choiceRequest({ status: 'pendiente' }), gates: gates({ step: 'enviada' }) }), ['documento:done', 'eleccion:done', 'pago:done', 'solicitud:waiting'])
  assert.deepEqual(states({ request: choiceRequest({ status: 'realizada' }), gates: gates({ step: 'realizada' }) }), ['documento:done', 'eleccion:done', 'pago:done', 'solicitud:done'])
})

test('S14: the document step says missing, rejected with the reason, expired or in review, for both kinds of document', () => {
  const step = (status, over = {}, submissions = []) => enablementSteps({ request: null, gates: gates({ step: 'documento', document_status: status, ...over }) }, submissions).steps[0]
  assert.equal(step('sin_documento').status, 'Falta subir')
  assert.match(step('sin_documento').text, /anverso y el reverso de tu cédula de identidad/)
  assert.match(step('sin_documento', { is_foreign: true }).text, /documentos migratorios/)
  const rejected = step('rechazado', {}, [{ id: 1, status: 'rechazado', rejection_reason: 'vieja' }, { id: 2, status: 'rechazado', rejection_reason: 'Falta el reverso.' }])
  assert.deepEqual([rejected.status, rejected.tone], ['Rechazado', 'bad'])
  assert.match(rejected.text, /Falta el reverso\./)
  assert.equal(step('vencido').status, 'Vencido')
  const unknown = step('otro_estado')
  assert.ok(unknown.status && unknown.text, 'an unknown document status never breaks the tracker')
})

test('S14: an unknown step falls back to the request and never breaks', () => {
  for (const request of [null, choiceRequest(), choiceRequest({ status: 'algo_nuevo' })]) {
    const result = enablementSteps({ request, gates: gates({ step: 'algo_nuevo' }) })
    assert.equal(result.steps.length, 4)
    assert.ok(result.steps.every((step) => step.label && step.status && step.text))
  }
})

test('S16-S18: the payment step says until when, that the term is paused or that the student must not pay yet', () => {
  const pay = (input) => enablementSteps(input).steps[2]
  assert.equal(pay({ request: choiceRequest(), gates: gates({ step: 'pago' }) }).text, 'Paga 2.140 Bs hasta el 15/01/2027 inclusive.')
  const review = pay({ request: choiceRequest(), gates: gates({ step: 'revision_pago' }) })
  assert.deepEqual([review.status, review.tone], ['No pagues todavía', 'warn'])
  const foreignReview = pay({ request: choiceRequest(), gates: gates({ step: 'documento', is_foreign: true, document_status: 'en_revision' }) })
  assert.equal(foreignReview.state, 'locked')
  assert.match(foreignReview.text, /No pagues todavía/)
})

test('S16/S17: «Por pagar» shows the first payment of the choice, never the due of the report, and until when', () => {
  const view = (over = {}) => ({
    window: { is_open: true }, request: choiceRequest(), gates: gates({ step: 'pago', can_cancel: true }),
    financial_message: null, payment: { status: 'no_al_dia', reasons: ['Cuota 1 de MED sin pagar'], due: { amount: 999999, source: 'report', lines: [] } }, ...over,
  })
  const due = waitingPayment(view())
  assert.deepEqual([due.tone, due.title, due.amount, due.lastDay, due.showLink], ['due', 'Por pagar', '2.140 Bs', '15/01/2027', true])
  assert.deepEqual(due.lines.map((line) => line.amount), ['1.650 Bs', '240 Bs', '250 Bs'])
  assert.deepEqual([due.canEdit, due.canCancel], [true, true])

  const closed = waitingPayment(view({ window: { is_open: false }, gates: gates({ step: 'pago', can_edit: false, can_cancel: false }) }))
  assert.match(closed.notes.join(' '), /La rematrícula ya cerró, pero puedes pagar hasta el 15\/01\/2027/)

  const paid = waitingPayment(view({ gates: gates({ step: 'pago', can_edit: false, can_cancel: false, payment_registered: true }) }))
  assert.equal(paid.tone, 'paid')
  assert.match(paid.notes.join(' '), /no puedes cambiar ni anular/)

  const review = waitingPayment(view({ gates: gates({ step: 'revision_pago' }), financial_message: 'Registro está revisando tu situación. No pagues todavía.' }))
  assert.deepEqual([review.tone, review.title, review.showLink], ['hold', 'No pagues todavía', false])
  assert.match(review.notes.join(' '), /Registro está revisando tu situación/)

  const paused = { seat: { term_ends_on: null, paused: true, payment_deadline: '2027-01-30', first_payment: firstPayment } }
  const foreign = waitingPayment(view({ request: choiceRequest(paused), gates: gates({ step: 'documento', is_foreign: true, document_status: 'en_revision' }) }))
  assert.deepEqual([foreign.tone, foreign.title, foreign.showLink, foreign.lastDay], ['hold', 'No pagues todavía', false, null])
  assert.match(foreign.notes.join(' '), /revisando tu documento/)

  const rejected = waitingPayment(view({ gates: gates({ step: 'documento', document_status: 'rechazado' }) }))
  assert.match(rejected.notes.join(' '), /[Ss]ube tu documento de nuevo/)
  assert.equal(rejected.lastDay, '15/01/2027')

  assert.equal(waitingPayment(view({ request: choiceRequest({ status: 'pendiente' }) })), null)
  assert.equal(waitingPayment(view({ request: null })), null)
})

test('S22: the page refreshes each minute only while something external may change', () => {
  assert.equal(reenrollmentRefetchInterval(undefined), false)
  assert.equal(reenrollmentRefetchInterval({ request: null, gates: gates() }), false)
  assert.equal(reenrollmentRefetchInterval({ request: null, gates: gates({ document_status: 'en_revision' }) }), 60_000)
  assert.equal(reenrollmentRefetchInterval({ request: choiceRequest(), gates: gates({ step: 'pago' }) }), 60_000)
  assert.equal(reenrollmentRefetchInterval({ request: choiceRequest({ status: 'pendiente' }), gates: gates({ step: 'enviada' }) }), false)
  const hook = read('src/api/hooks/useStudentPortal.ts')
  assert.match(hook, /reenrollmentRefetchInterval\(/)
  assert.match(hook, /refetchIntervalInBackground: false/)
})

test('the tracker is the progress of the page: the upload lives in the document step and the payment has its own card', () => {
  assert.match(page, /enablementSteps\(/)
  assert.match(page, /<EnablementTracker\b/)
  assert.match(page, /<PaymentStatusCard\b/)
  assert.match(page, /submissionProblem\(view, mainGroup, t\)/)
  const tracker = read('src/components/student/reenrollment/EnablementTracker.tsx')
  assert.match(tracker, /<MigrationSubmissionCard\b/)
  assert.match(tracker, /aria-current/)
  assert.match(tracker, /<ol\b/)
  assert.match(read('src/styles/student/gates.css'), /\.gt-step\[data-state='locked'\]/)
  assert.match(read('src/styles/student/gates.css'), /\.gt-step\[data-state='waiting'\]/)
  const sheet = read('src/components/student/reenrollment/SummarySheet.tsx')
  assert.doesNotMatch(sheet, /paidView|Lo que ya pagaste/)
  assert.doesNotMatch(sheet, /Total a pagar en caja/)
})

test('the payment card shows the amount, the last day, the payments link in a new tab and what was already paid', () => {
  const card = read('src/components/student/reenrollment/PaymentStatusCard.tsx')
  assert.match(card, /waitingPayment\(/)
  assert.match(card, /href=\{PAYMENTS_URL\}[^>]*target="_blank"[^>]*rel="noopener noreferrer"/)
  assert.match(card, /Ir al portal de pagos/)
  assert.match(card, /<Meter\b/)
  assert.match(card, /role="status"|aria-live/)
  assert.doesNotMatch(card, /payment\.due|quoteDue/)
  assert.match(read('src/styles/student/gates.css'), /prefers-reduced-motion: reduce/)
})

// student-ux-pass T1 (S1, S2, S3, S5): money told once and right, the next action is never wrong, one status, clear group choice.

const view = await import('../src/components/student/reenrollment/reenrollment-view.ts')
const { requestStatusView } = await import('../src/components/student/status.ts')
const core = await import('../src/i18n/student/core.ts')
// pt-BR is a lazy dictionary in the app; the checks load it up front.
await core.loadStudentDictionary('pt-BR')
const pt = core.makeTranslator('pt-BR')
const esSource = readFileSync(resolve(root, 'src/i18n/student/es.ts'), 'utf8')
const ptSource = readFileSync(resolve(root, 'src/i18n/student/pt-BR.ts'), 'utf8')
const plans = {
  semester: { category: 'sin_beca', label: 'Sin beca', cuota: 1650, cuotas: 5, total: 8250, counted_subjects: 7 },
  reprobadas: { subjects: 5, charged: 3, cuota: 720, cuotas: 5, total: 3600 },
}
const report = {
  status: 'al_dia', reasons: [], manual_review: [], last_import_at: '2026-12-07T12:35:00',
  paid: { plantillas: [{ plantilla: 'MED SIN BECA', cuotas: 5, pagadas: 5, monto_total: 7500, monto_pagado: 7500 }], totals: { monto_total: 7500, monto_pagado: 7500, monto_pendiente: 0 } },
}

test('S8/S9 the semester estimate is the API plans: the plan, its cuota lines and the total, labelled as an estimate', () => {
  const estimate = view.semesterEstimate(plans)
  assert.equal(estimate.title, 'Costo estimado del semestre')
  assert.equal(estimate.plan, 'Tu plan: Plan sin beca')
  assert.deepEqual(estimate.lines.map((line) => [line.key, line.formula]), [
    ['semester', '5 cuotas × 1.650 Bs = 8.250 Bs'],
    ['reprobadas', '5 cuotas × 720 Bs = 3.600 Bs'],
  ])
  assert.equal(estimate.total, 11850)
  assert.equal(estimate.totalLabel, 'Total estimado')
  assert.equal(estimate.note, 'Estimación de UPDS Cobija según tu plan y tus materias; el cobro real lo define Registro.')
  assert.equal(view.semesterEstimate(null).plan, null)
  assert.equal(view.semesterEstimate(null).total, 0)
  assert.equal(view.semesterEstimate(plans, pt).title, 'Custo estimado do semestre')
})

test('S10 the payment report says what was paid per plantilla with its state', () => {
  const paid = view.paidBlock(report)
  assert.equal(paid.title, 'Ya pagaste')
  assert.equal(paid.amount, '7.500 Bs')
  assert.match(paid.source, /^Según el reporte de pagos · Último reporte importado el 07\/12\/2026/)
  assert.deepEqual(paid.plantillas, [{ name: 'MED SIN BECA', text: '5 de 5 cuotas · 7.500 Bs de 7.500 Bs', done: true, pagadas: 5, cuotas: 5, stateLabel: 'Pagada' }])
  assert.equal(view.paidBlock(report, pt).plantillas[0].stateLabel, 'Paga')
  assert.equal(view.paidBlock({ ...report, paid: { plantillas: [], totals: { monto_total: 0, monto_pagado: 0, monto_pendiente: 0 } } }), null)
  for (const key of ['sum.totalDue', 'sum.feesTipText']) {
    assert.doesNotMatch(esSource.match(new RegExp(`"${key.replace('.', '\\.')}": "([^"]*)"`))[1], /Total a pagar en caja|se paga en caja$/i, `${key} never sends cuotas to caja`)
  }
})

test('S1 the page shows the plan estimate and drops «Total a pagar en caja»', () => {
  const sheet = read('src/components/student/reenrollment/SummarySheet.tsx')
  assert.match(sheet, /semesterEstimate\(/)
  assert.doesNotMatch(ui, /Total a pagar en caja/)
})

test('S2 an observed request tells what to do by its reason', () => {
  const open = { is_open: true }
  const observed = (reason) => nextAction({ window: open, request: { status: 'observada', observation_reason: reason, observation_label: 'x', observation_message: 'Detalle.' } })
  assert.equal(observed('documentos_migracion').body, 'Detalle. Sube o corrige tu documento en el paso «Documento». Cuando Registro lo apruebe, completa tu rematrícula.')
  assert.equal(observed('pago_pendiente').body, 'Detalle. Paga lo pendiente en pagos.upds.edu.bo. Cuando el pago aparezca en el reporte, Registro completa tu rematrícula.')
  // ux-wave2 M-4: «Otro» says nothing, so Registro's message leads and the body only guides.
  const other = observed('otro')
  assert.equal(other.title, 'Registro tiene una observación para ti.')
  assert.equal(other.lead, 'Detalle.')
  assert.equal(other.body, 'Corrige lo indicado. Si necesitas cambiar el grupo o las materias, acércate a Registro.')
  // Without a reason the old wording stays: the label in the title, the message in front of the guidance.
  assert.equal(observed(null).title, 'Registro observó tu solicitud: x.')
  assert.equal(observed(null).body, 'Detalle. Corrige lo indicado. Si necesitas cambiar el grupo o las materias, acércate a Registro.')
  assert.match(nextAction({ window: { is_open: false }, request: { status: 'observada', observation_reason: 'pago_pendiente' } }).body, /acércate a Registro/)
})

const completedGroups = [{ id: 7, code: 'M-02', shift: 'M', blocks: [{ subject_code: 'FUN 0400', subject_name: 'Fisiología II', weekday: 'tuesday', start_time: '08:00', end_time: '10:00' }] }]
const completed = {
  term_code: 'I/2027', target_semester: 4, status: 'realizada', receipt_available: true, handled_at: '2027-01-14T10:00:00',
  main_group: { id: 7, code: 'M-02', shift: 'M' },
  items: [
    { id: 1, kind: 'recursado', subject_code: 'MRF 0101', subject_name: 'Materia 1', semester: 2, group: { id: 9, code: 'T-01', shift: 'T', blocks: [{ subject_code: 'MRF 0101', subject_name: 'Materia 1', weekday: 'monday', start_time: '14:00', end_time: '16:00' }] } },
    { id: 2, kind: 'pendiente', subject_code: 'MRF 0102', subject_name: 'Materia 2', semester: 2, group: null },
  ],
  snapshot: {
    regular: [{ code: 'FUN 0400', name: 'Fisiología II', semester: 4, is_elective: false }, { code: 'INF 0410', name: 'Informática II', semester: 4, is_elective: false }],
    plans: { semester: { category: 'desafio', label: 'Beca Desafío', cuota: 1320, cuotas: 5, total: 6600, counted_subjects: 3 }, reprobadas: { subjects: 1, charged: 1, cuota: 240, cuotas: 5, total: 1200 } },
  },
}

test('S2 a completed request offers no editing, no deadline and no payment; the page has a final view', () => {
  const done = nextAction({ window: { is_open: true }, windowEnds: '20/12/2026', request: { status: 'realizada' } })
  assert.doesNotMatch(`${done.title} ${done.body}`, /20\/12|editar|Guardar/)
  const final = view.completedView(completed, completedGroups)
  assert.equal(final.group, 'M-02 · Mañana')
  assert.deepEqual(final.subjects.map((s) => [s.name, s.kind, s.group, s.schedule.join(' · ')]), [
    ['Fisiología II', 'regular', 'M-02 · Mañana', 'martes 08:00–10:00'],
    ['Informática II', 'regular', 'M-02 · Mañana', 'Horario por asignar'],
    ['Materia 1', 'recursado', 'T-01 · Tarde', 'lunes 14:00–16:00'],
    ['Materia 2', 'pendiente', null, 'Horario por asignar'],
  ])
  const content = page.slice(page.indexOf('function ReenrollmentContent'))
  assert.match(content, /<CompletedView\b/)
  assert.match(content, /realizada/)
})

// qa-round S5: the completed view is a hero + subjects by kind + plans + payment + schedule + official receipt.

test('S5 the hero says «Rematrícula realizada» with the term, semester, main group, shift, completed date and who completed it', () => {
  const { hero } = view.completedView(completed, completedGroups)
  assert.equal(hero.title, 'Rematrícula realizada')
  assert.equal(hero.term, 'I/2027')
  assert.deepEqual(hero.facts.map((fact) => [fact.key, fact.label, fact.value]), [
    ['semester', 'Semestre', '4'],
    ['group', 'Grupo principal', 'M-02'],
    ['shift', 'Turno', 'Mañana'],
    ['completed', 'Fecha de realización', '14/01/2027'],
    ['by', 'Realizada por', 'Registro'],
  ])
  const noDate = view.completedView({ ...completed, handled_at: null }, completedGroups).hero.facts
  assert.deepEqual(noDate.map((fact) => fact.key), ['semester', 'group', 'shift', 'by'], 'no date to show, none invented')
  const heroPt = view.completedView(completed, completedGroups, pt).hero
  assert.equal(heroPt.title, 'Rematrícula realizada')
  assert.deepEqual(heroPt.facts.map((fact) => fact.label), ['Semestre', 'Turma principal', 'Turno', 'Data de realização', 'Realizada por'])
  assert.equal(heroPt.facts.at(-1).value, 'Registro')
})

test('S5 the subjects are grouped regulares, recursadas and pendientes, each with code, name, group and schedule or «Grupo por asignar»', () => {
  const { sections } = view.completedView(completed, completedGroups)
  assert.deepEqual(sections.map((section) => [section.kind, section.title, section.subjects.length]), [
    ['regular', 'Materias regulares', 2], ['recursado', 'Materias recursadas', 1], ['pendiente', 'Materias pendientes', 1],
  ])
  assert.deepEqual(sections[1].subjects[0], { name: 'Materia 1', code: 'MRF 0101', kind: 'recursado', group: 'T-01 · Tarde', schedule: ['lunes 14:00–16:00'] })
  assert.equal(sections[2].subjects[0].group, null, 'the page says «Grupo por asignar» for it')
  assert.deepEqual(view.completedView({ ...completed, items: [] }, completedGroups).sections.map((section) => section.kind), ['regular'], 'empty kinds are not shown')
  assert.equal(view.completedView(completed, completedGroups, pt).sections[0].title, 'Disciplinas regulares')
})

test('S5 the plans come with their cuotas and the total; the payment says where to pay', () => {
  const done = view.completedView(completed, completedGroups)
  assert.deepEqual(done.plans.map((line) => [line.label, line.formula]), [
    ['Beca Desafío (20%)', '5 cuotas × 1.320 Bs = 6.600 Bs'], ['Materias reprobadas (1)', '5 cuotas × 240 Bs = 1.200 Bs'],
  ])
  assert.equal(done.planTotal, '7.800 Bs')
  assert.equal(view.completedView({ ...completed, snapshot: { regular: [] } }, completedGroups).planTotal, null)
  const alDia = view.completedPayment({ status: 'al_dia', reasons: [], last_import_at: null })
  assert.deepEqual([alDia.tone, alDia.title, alDia.reasons], ['ok', 'Tus pagos están al día', []])
  assert.equal(alDia.url, 'https://pagos.upds.edu.bo/')
  const owing = view.completedPayment({ status: 'no_al_dia', reasons: ['Cuota 2 sin pagar'], last_import_at: null })
  assert.deepEqual([owing.tone, owing.title, owing.reasons], ['bad', 'Tienes pagos pendientes', ['Cuota 2 sin pagar']])
  assert.equal(view.completedPayment(undefined).tone, 'neutral')
})

test('S5 CompletedView renders the hero, the sections, the plans, the payment, «Mi horario» and the official receipt download', () => {
  const done = read('src/components/student/reenrollment/CompletedView.tsx')
  for (const part of [/completedView\(/, /completedPayment\(/, /rm-done-hero/, /view\.sections\.map/, /view\.plans\.map/, /href=\{pay\.url\}/, /to="\/estudiante\/horario"/, /<ReceiptDownload\b/]) {
    assert.match(done, part)
  }
  assert.match(done, /payment/, 'the payment status comes from the view of the page')
  assert.match(done, /rel="noopener noreferrer"/)
  assert.match(css, /\.rm-done-hero\b/)
  assert.match(css, /\.rm-done-hero[^{]*\{[^}]*(gradient|--sp-fill-ok)/, 'a clearly coloured hero')
  assert.match(css, /@media \((?:min|max)-width: [^)]+\)[^{]*\{[^}]*\.rm-done/s, 'mobile layout')
  for (const key of ['done.hero.title', 'done.hero.by', 'done.section.regular', 'done.section.recursado', 'done.section.pendiente', 'done.plans', 'done.payment', 'done.receipt.title']) {
    assert.ok(esSource.includes(`"${key}":`), key)
    assert.ok(ptSource.includes(`"${key}":`), key)
  }
  const content = page.slice(page.indexOf('function ReenrollmentContent'))
  assert.match(content, /<CompletedView request=\{request\} mainGroups=\{view\.main_groups\} payment=\{payment\}/)
})

test('S2 no open window says there is no re-enrollment open; «te avisamos aquí» is gone', () => {
  const es = esSource
  assert.match(es, /"rm\.windowNone": "No hay una rematrícula abierta ahora\."/)
  assert.doesNotMatch(es, /te avisamos aquí/)
  assert.match(es, /"mig\.status\.review": "En revisión: Registro lo revisa\. Revisa esta página: aquí verás el resultado\."/)
})

test('S3 Home and the page share one status name, tone and icon', () => {
  assert.deepEqual(requestStatusView('pendiente'), { status: 'pendiente', label: 'En revisión', tone: 'warn', icon: 'hourglass', hint: 'En revisión: Registro todavía no completó tu rematrícula.' })
  assert.deepEqual({ ...requestStatusView('observada'), hint: '' }, { status: 'observada', label: 'Observada', tone: 'bad', icon: 'alert', hint: '' })
  assert.equal(requestStatusView('realizada').tone, 'ok')
  assert.equal(requestStatusView('anulada').tone, 'neutral')
  assert.equal(requestStatusView('observada', pt).label, 'Com observação')
  assert.equal(requestStatusView('por_pagar').label, 'Por pagar')
  assert.deepEqual([requestStatusView('algo_nuevo').label, requestStatusView('algo_nuevo').tone], ['En Registro', 'neutral'])
  assert.equal(requestFlow('algo_nuevo').tone, 'neutral')
  for (const status of ['pendiente', 'observada', 'realizada', 'anulada']) {
    assert.equal(requestFlow(status).label, requestStatusView(status).label)
    assert.equal(requestFlow(status).tone, requestStatusView(status).tone)
  }
})

test('S3 the «Solicitud» step reflects the real status: Enviada, Observada in red with the reason, Realizada', () => {
  const step = (request) => enablementSteps({ request }).steps.at(-1)
  assert.deepEqual([step({ status: 'pendiente' }).state, step({ status: 'pendiente' }).status], ['waiting', 'Enviada'])
  const observed = step({ status: 'observada', observation_label: 'Pago pendiente', observation_message: 'Falta la cuota 5.' })
  assert.deepEqual([observed.state, observed.tone, observed.status, observed.text], ['current', 'bad', 'Observada', 'Pago pendiente: Falta la cuota 5.'])
  const done = step({ status: 'realizada' })
  assert.deepEqual([done.state, done.status, done.text], ['done', 'Realizada', 'Registro completó tu rematrícula.'])
})

test('S3 the status is shown once: no header pill, no separate success box, done steps collapse, observed notice first', () => {
  assert.doesNotMatch(page, /<StatusPill\b/)
  const content = page.slice(page.indexOf('function ReenrollmentContent'))
  assert.doesNotMatch(content, /<SentNotice\b/)
  assert.ok(content.indexOf('<NextActionPanel') < content.indexOf('<EnablementTracker'), 'the status block leads the page')
  assert.ok(content.indexOf('<PaymentStatusCard') < content.indexOf('<EnablementTracker'), '«Por pagar» leads the page')
  const tracker = read('src/components/student/reenrollment/EnablementTracker.tsx')
  assert.match(tracker, /aria-expanded/)
  assert.match(tracker, /data-tone=\{step\.tone\}/)
  assert.match(read('src/styles/student/gates.css'), /\.gt-step\[data-tone='bad'\]/)
})

test('S5 regular shifts come first and EXTRA groups are explained; sections are not numbered', () => {
  const groups = [group({ id: 1, code: 'EXTRA', shift: 'EXTRA' }), group({ id: 2, code: 'N-01', shift: 'N' }), group({ id: 3, code: 'M-02' }), group({ id: 4, code: 'M-01' }), group({ id: 5, code: 'T-01', shift: 'T' })]
  assert.deepEqual(view.orderGroups(groups).map((g) => g.code), ['M-01', 'M-02', 'T-01', 'N-01', 'EXTRA'])
  assert.equal(view.isExtraGroup(groups[0]), true)
  assert.equal(view.isExtraGroup(groups[1]), false)
  const es = esSource
  assert.match(es, /"groupCard\.extra": "Solo si Registro te lo indicó\."/)
  assert.match(read('src/components/student/reenrollment/GroupCards.tsx'), /orderGroups\(/)
  assert.doesNotMatch(read('src/components/student/reenrollment/RmSection.tsx'), /rm-sec-num/)
})

test('S5 the confirm dialog is the portal\'s own; the mobile bar is one compact line', () => {
  const form = page.slice(page.indexOf('function Form'), page.indexOf('export function StudentReenrollmentPage'))
  assert.match(form, /<StudentConfirmDialog\b/)
  assert.match(read('src/components/student/StudentConfirmDialog.tsx'), /student-scope/)
  assert.match(css, /@media \(max-width: 47\.99rem\)[\s\S]*\.rm-sbar \{[^}]*flex-wrap: nowrap/)
  assert.match(css, /scroll-padding-bottom/)
})

test('the choice step says the deadline itself and the page shows no second box while the window is open', () => {
  const steps = enablementSteps({ gates: gates(), request: null, windowEnds: '20/12/2026' }).steps
  assert.equal(steps[1].text, 'Elige tu grupo y tus materias, revisa tu plan y confirma. Tienes tiempo hasta el 20/12/2026 inclusive.')
  assert.match(page, /!request && !window\?\.is_open && <NextActionPanel/)
})

test('S15 the choice does not wait for the payment: the send problem never talks about payments or the migration document', () => {
  assert.doesNotMatch(read('src/lib/studentPortalState.ts'), /sendGateProblem/)
  assert.match(page, /problem=\{problem \?\? clash\}/)
  assert.match(page, /choiceProblem\(/)
  assert.match(page, /useReenrollmentChoice\(/)
  assert.match(page, /selection\.clearStored\(\)/, 'the stored choice goes away once it is saved')
  const hook = read('src/components/student/reenrollment/use-reenrollment-choice.ts')
  for (const part of [/useReenrollmentQuote\(/, /useDebouncedValue\(/, /readStoredChoice\(/, /writeStoredChoice\(/, /clearStoredChoice\(/, /choiceFromRequest\(/]) assert.match(hook, part)
})

// reenrollment-payment-plans S6: the request is read-only while Registro reviews it, and the page says so unmistakably.

test('S6 the lock notice says Registro is reviewing, the group cannot change and the way out is cancelling; the form is read-only', () => {
  assert.match(page, /requestLocked\(request\)/)
  assert.match(page, /<ReviewLockNotice\b/)
  assert.match(page, /<GroupCards[^>]*disabled=\{locked\}/)
  assert.match(page, /<SubjectChoice\b[^>]*disabled=\{locked\}/)
  const notice = read('src/components/student/reenrollment/ReviewLockNotice.tsx')
  assert.match(notice, /role="status"|role="alert"/)
  assert.ok(notice.includes('Tu solicitud está en revisión: no puedes cambiar el grupo ni las materias'))
  assert.ok(notice.includes('Registro está revisando tu solicitud, por eso el grupo y las materias que elegiste quedan bloqueados.'))
  assert.ok(notice.includes('Si necesitas cambiar algo, acércate a Registro.'))
  assert.match(css, /\.rm-lock\b/)
  assert.match(css, /\.rm-lock[^{]*\{[^}]*border/, 'the notice has a strong outline, not just a tint')
  assert.match(page, /gates\.can_cancel/, 'cancelling stays allowed')
})

// qa-round S3: «Descargar comprobante» exists only once Registro completed the request: on the completed view, never on the informative ticket.

test('S3 the informative comprobante has no download; the only «Descargar comprobante» is on the completed view and fetches the sent request', () => {
  const content = page.slice(page.indexOf('function ReenrollmentContent'))
  assert.doesNotMatch(content, /<ReceiptDownload\b/, 'nothing near the request flow')
  assert.ok(content.indexOf('<StatusFlow') > 0)
  const form = page.slice(page.indexOf('function Form'), page.indexOf('export function StudentReenrollmentPage'))
  assert.match(form, /<ReceiptTicket\b/)
  assert.doesNotMatch(form, /<ReceiptDownload\b/, 'the ticket of a request not completed yet is informative only')
  assert.doesNotMatch(read('src/components/student/reenrollment/ReceiptTicket.tsx'), /action/, 'the ticket takes no download action')
  assert.doesNotMatch(ui, /Descargar comprobante \(PDF\)/)
  const done = read('src/components/student/reenrollment/CompletedView.tsx')
  assert.match(done, /<ReceiptDownload\b/)
  assert.match(done, /canDownloadReceipt\(request\)/, 'only while the server says the receipt is available')
  const button = read('src/components/student/reenrollment/ReceiptDownload.tsx')
  assert.ok(button.includes('Descargar comprobante'))
  assert.match(button, /useDownloadReceipt\(\)/)
  assert.match(button, /receiptDownloadRequest\(lang\)/)
  assert.doesNotMatch(button, /quote|choice/i, 'no POST of a choice any more')
  assert.match(button, /loading=\{download\.isPending\}/)
  assert.match(button, /role="alert"/)
  assert.match(button, /aria-live="polite"/)
  assert.ok(button.includes('No se pudo descargar el comprobante. Inténtalo de nuevo en unos minutos.'))
  assert.match(css, /\.rm-ticket\b/)
  assert.match(css, /\.rm-ticket-sep \{[^}]*dashed/, 'dashed separators')
})

test('S3 the download hook only knows GET of the sent request', () => {
  const hook = read('src/api/hooks/useStudentPortal.ts')
  assert.doesNotMatch(hook, /quote\/receipt/)
  assert.match(hook, /studentApi\.request\(\{ method: request\.method/)
})

// reenrollment-payment-plans S8 (L6): the estimate and the plans block of the payment card highlight a diferenciado plan.

const flaggedPlans = {
  semester: { category: 'diferenciado_20', label: 'Diferenciado 20%', cuota: 1320, cuotas: 5, total: 6600, counted_subjects: 4, total_subjects: 6, review_required: true, review_reason: 'x' },
  reprobadas: null,
}

test('S8 the semester estimate and the payment card carry the Registro review highlight of a diferenciado plan', () => {
  const highlight = { title: 'Plan diferenciado: Registro lo revisará antes de realizar la matrícula', detail: '4 de 6 materias del semestre (67%)' }
  assert.deepEqual(view.semesterEstimate(flaggedPlans).review, highlight)
  assert.equal(view.semesterEstimate(flaggedPlans, pt).review.detail, '4 de 6 disciplinas do semestre (67%)')
  assert.equal(view.semesterEstimate(plans).review, null)
})

test('S8 the summary sheet renders the highlight', () => {
  const sheet = readFileSync(resolve(root, 'src/components/student/reenrollment/SummarySheet.tsx'), 'utf8')
  assert.match(sheet, /estimate\.review && \(/)
  assert.match(sheet, /className="rm-review" role="note"/)
})

test('S25: an annulment by Registro is said with the server words, and a blocked student is never asked to choose', () => {
  const notice = 'Registro anuló tu solicitud de rematrícula. Si tienes dudas, acércate a Registro.'
  const request = { status: 'anulada', annulled_notice: notice }
  const free = nextAction({ window: { is_open: true }, request, canChoose: true })
  assert.deepEqual([free.tone, free.title, free.body], ['warning', 'Tu solicitud quedó anulada', notice])
  assert.match(free.details.join(' '), /elegir de nuevo/)
  const blocked = nextAction({ window: { is_open: true }, request, canChoose: false })
  assert.deepEqual(blocked.details, [])
  const steps = enablementSteps({ request, gates: gates({ step: 'anulada', can_edit: false }) }).steps
  const choice = steps.find((step) => step.key === 'eleccion')
  assert.equal(choice.state, 'locked')
  assert.match(`${choice.status} ${choice.text}`, /acércate a Registro/)
})

// enrollment-order S26, S29: the shape of `to_pay` as the server sends it; `amount` is the sum of the pending lines.
const toPay = (lines, over = {}) => ({
  amount: lines.filter((line) => line.state === 'pending').reduce((sum, line) => sum + line.amount, 0),
  lines, complete: lines.every((line) => line.state === 'paid'), ...over,
})
const line = (label, amount, state = 'pending', source = 'choice') => ({ label, amount, state, source })
const owing = (lines, over = {}) => ({
  window: { is_open: true }, request: choiceRequest(), gates: gates({ step: 'pago', can_edit: true, can_cancel: false }),
  financial_status: 'en_orden', financial_message: null, payment: { status: 'no_al_dia', reasons: ['Cuota 1 de MEDICINAROT sin pagar'] },
  to_pay: toPay(lines), ...over,
})
const PARTLY = [
  line('Cuota 1 del plan Sin beca', 1650, 'paid'), line('Carnet universitario', 250, 'paid'), line('Cuota 1 de MEDICINAROT', 400, 'pending', 'report'),
]

test('S29 «Por pagar» shows what is missing, what is paid and what the report asks besides the choice', () => {
  const due = waitingPayment(owing(PARTLY))
  assert.deepEqual([due.tone, due.title, due.amountLabel, due.amount, due.lastDay, due.showLink], ['due', 'Te falta pagar', 'Te falta pagar', '400 Bs', '15/01/2027', true])
  assert.deepEqual(due.lines, [{ label: 'Cuota 1 de MEDICINAROT', amount: '400 Bs', fromReport: true }])
  assert.deepEqual(due.paidLines.map((item) => [item.label, item.amount, item.fromReport]), [['Cuota 1 del plan Sin beca', '1.650 Bs', false], ['Carnet universitario', '250 Bs', false]])
  assert.deepEqual(due.reasons, [], 'the lines already say what is missing')
  const notes = due.notes.join(' ')
  assert.match(notes, /Ya registramos 1\.900 Bs/)
  assert.doesNotMatch(notes, /validando/)
})

test('S29 «Registro lo está validando» only when nothing is missing', () => {
  const done = waitingPayment(owing(PARTLY.map((item) => ({ ...item, state: 'paid' })), { gates: gates({ step: 'pago', can_edit: false, can_cancel: false }) }))
  assert.deepEqual([done.tone, done.title, done.amount, done.showLink], ['paid', 'Registramos tu pago', null, false])
  assert.match(done.notes.join(' '), /Registro lo está validando/)
  const nothing = waitingPayment(owing([line('Cuota 1 del plan Sin beca', 1650)]))
  assert.deepEqual([nothing.tone, nothing.title, nothing.amount], ['due', 'Por pagar', '1.650 Bs'])
  assert.doesNotMatch(nothing.notes.join(' '), /validando|Ya registramos/)
  const closed = waitingPayment(owing(PARTLY, { window: { is_open: false } }))
  assert.match(closed.notes.join(' '), /puedes pagar hasta el 15\/01\/2027 inclusive/)
})

test('S26 money paid says why the choice cannot be cancelled and who to ask', () => {
  const editable = waitingPayment(owing(PARTLY)).notes.join(' ')
  assert.match(editable, /no puedes anular tu elección por tu cuenta: acércate a Registro/)
  assert.doesNotMatch(editable, /cambiar ni anular/)
  const frozen = waitingPayment(owing(PARTLY, { gates: gates({ step: 'pago', can_edit: false, can_cancel: false }) })).notes.join(' ')
  assert.match(frozen, /no puedes cambiar ni anular tu elección por tu cuenta: acércate a Registro/)
  const unlocked = waitingPayment(owing(PARTLY, { request: choiceRequest({ observation_reason: 'cambio_materias' }) })).notes.join(' ')
  assert.match(unlocked, /Registro habilitó el cambio de tu elección/)
  assert.doesNotMatch(waitingPayment(owing([line('A', 10)], { gates: gates({ step: 'pago', can_cancel: true }) })).notes.join(' '), /por tu cuenta/)
})

test('S5 while Finance reviews the payment the card names no plantilla, reason nor amount', () => {
  for (const over of [
    { gates: gates({ step: 'revision_pago' }) },
    { financial_status: 'en_revision' },
  ]) {
    const held = waitingPayment(owing(PARTLY, { ...over, financial_status: 'en_revision', to_pay: null }))
    assert.deepEqual([held.tone, held.amount, held.lines, held.paidLines, held.reasons, held.showLink], ['hold', null, [], [], [], false])
    assert.doesNotMatch(JSON.stringify(held), /MEDICINAROT|Sin beca|1\.650/)
  }
  const old = waitingPayment(owing([], { to_pay: undefined, gates: gates({ step: 'revision_pago' }) }))
  assert.deepEqual([old.amount, old.lines, old.reasons], [null, [], []])
})

test('S29 without to_pay the card keeps showing the first payment of the choice', () => {
  const due = waitingPayment(owing([], { to_pay: undefined }))
  assert.deepEqual([due.amountLabel, due.amount, due.paidLines], ['Primer pago', '2.140 Bs', []])
})

test('S29 the payment step follows to_pay, also for a choice Registro sent back', () => {
  const pay = (input) => enablementSteps(input).steps[2]
  const part = pay(owing(PARTLY))
  assert.deepEqual([part.state, part.status, part.text], ['current', 'Falta una parte', 'Te falta pagar 400 Bs: hasta el 15/01/2027 inclusive.'])
  const done = pay(owing(PARTLY.map((item) => ({ ...item, state: 'paid' }))))
  assert.deepEqual([done.state, done.status, done.text], ['waiting', 'Pago registrado', 'Registro lo está validando.'])
  const observed = pay(owing(PARTLY, { request: choiceRequest({ status: 'observada', observation_reason: 'cambio_materias' }) }))
  assert.equal(observed.status, 'Falta una parte')
  assert.doesNotMatch(pay(owing(PARTLY, { financial_status: 'en_revision', to_pay: null })).text, /400/)
})

test('S29 the summary of a choice shows what is pending, and the first payment only without to_pay', () => {
  const shown = shownPayment(toPay(PARTLY), firstPayment)
  assert.deepEqual(shown, { amount: 400, lines: [{ label: 'Cuota 1 de MEDICINAROT', amount: 400 }] })
  assert.equal(shownPayment(undefined, firstPayment).amount, 2140)
  assert.equal(shownPayment(undefined, null), null)
})

test('S22 the server lines of a plan read with one Portuguese name per scholarship', async () => {
  await loadStudentDictionary('pt-BR')
  const pt = makeTranslator('pt-BR')
  assert.equal(paymentLineLabel('Cuota 1 del plan Beca Fundador', pt), 'Parcela 1 do plano Bolsa Fundador')
  assert.equal(paymentLineLabel('Cuota 1 del plan Beca Desafío', pt), 'Parcela 1 do plano Bolsa Desafio')
  assert.equal(paymentLineLabel('Cuota 1 de materias reprobadas', pt), 'Parcela 1 das disciplinas reprovadas')
  assert.equal(paymentLineLabel('Cuota 1 de MEDICINAROT', pt), 'Cuota 1 de MEDICINAROT')
  assert.equal(paymentLineLabel('Cuota 1 del plan Beca Fundador'), 'Cuota 1 del plan Beca Fundador')
})

test('S22 a student who cannot choose is never told that they can', () => {
  for (const document_status of ['en_revision']) {
    for (const input of [
      { request: { status: 'anulada' }, gates: gates({ step: 'anulada', document_status, can_edit: false }) },
      { request: choiceRequest(), gates: gates({ step: 'revision_pago', document_status }) },
      { request: null, gates: gates({ step: 'cerrada', document_status, can_edit: false }) },
    ]) {
      for (const is_foreign of [false, true]) {
        assert.doesNotMatch(enablementSteps({ ...input, gates: { ...input.gates, is_foreign } }).steps[0].text, /Ya puedes|paga/i)
      }
    }
  }
  assert.match(enablementSteps({ request: null, gates: gates({ step: 'eleccion', document_status: 'en_revision' }) }).steps[0].text, /Ya puedes elegir/)
})

test('S29/S30 a student who paid everything is never told not to pay, whatever the document', async () => {
  const paid = PARTLY.map((item) => ({ ...item, state: 'paid' }))
  for (const [document_status, expected] of [['en_revision', /cuando Registro apruebe tu documento/], ['rechazado', /Sube tu documento de nuevo/]]) {
    const view = owing(paid, { gates: gates({ step: 'documento', is_foreign: true, document_status, can_edit: false }) })
    const due = waitingPayment(view)
    assert.deepEqual([due.tone, due.showLink], ['paid', false])
    assert.match(due.notes.join(' '), expected)
    assert.doesNotMatch(due.notes.join(' '), /No pagues|plazo para pagar/)
    const step = enablementSteps(view).steps[2]
    assert.deepEqual([step.status, step.state], ['Pago registrado', 'waiting'])
    assert.doesNotMatch(step.text, /No pagues/)
  }
})

test('S32 everything paid: the dialog asks for nothing and promises no term', () => {
  const base = { kind: 'elegida', semester: 4, groupLabel: 'M-01', extras: [], plan: null, total: '9.450 Bs', firstPayment: { amount: 0, lines: [] }, seatUntil: '15/01/2027' }
  const summary = confirmSubmitSummary(base)
  assert.deepEqual(summary.rows.at(-1), { label: 'Primer pago', value: 'Ya pagado' })
  assert.doesNotMatch(JSON.stringify(summary), /"0 Bs"|Paga |hasta el/)
  assert.match(summary.consequence, /no tienes que pagar de nuevo/)
  const pt = confirmSubmitSummary(base, makeTranslator('pt-BR'))
  assert.match(pt.consequence, /não precisa pagar de novo/)
})

test('S32 the card, the step and Home treat nothing owed as paid, never «0 Bs»', () => {
  const lines = [line('Cuota 1 del plan Sin beca', 1650, 'paid')]
  const view = owing(lines, { to_pay: { amount: 0, lines, complete: false }, gates: gates({ step: 'pago', can_edit: false, can_cancel: false }) })
  const due = waitingPayment(view)
  assert.deepEqual([due.tone, due.amount, due.showLink], ['paid', null, false])
  assert.equal(enablementSteps(view).steps[2].status, 'Pago registrado')
  assert.doesNotMatch(JSON.stringify([due, enablementSteps(view)]), /\b0 Bs/)
})

const MAPPING_REVIEW = 'Recibimos tu pago y Registro lo está revisando. No pagues todavía; te avisaremos.'
const reviewing = () => owing([], {
  request: choiceRequest({ seat: { term_ends_on: null, paused: true, payment_deadline: '2027-01-30', first_payment: firstPayment } }),
  to_pay: null, gates: gates({ step: 'revision_pago', can_edit: false, can_cancel: false }), financial_status: 'en_revision', financial_message: MAPPING_REVIEW,
})

test('S33 under review for the mapping the student reads the payment was received, with no amount nor running term', () => {
  const due = waitingPayment(reviewing())
  assert.deepEqual([due.tone, due.amount, due.lastDay, due.lines, due.showLink], ['hold', null, null, [], false])
  assert.equal(due.notes[0], MAPPING_REVIEW)
  const step = enablementSteps(reviewing()).steps[2]
  assert.deepEqual([step.status, step.text], ['No pagues todavía', MAPPING_REVIEW])
  assert.doesNotMatch(JSON.stringify([due, step]), /Bs|hasta el/)
})

test('S33 a change saved under review promises no amount nor term', () => {
  const summary = confirmSubmitSummary({ kind: 'guardada', semester: 4, groupLabel: 'M-01', extras: [], total: '9.450 Bs', seatUntil: null, underReview: true })
  assert.match(summary.consequence, /No pagues todavía/)
  assert.doesNotMatch(summary.consequence, /primer pago|plazo/)
})

// enrollment-order S40: a line charged at 0 Bs is «Sin costo», never «0 Bs» to pay and never money.
const freePlan = { label: 'Cuota 1 del plan Beca Fundador', amount: 0, state: 'paid', source: 'choice' }
const owedCarnet = { label: 'Carnet universitario', amount: 250, state: 'pending', source: 'choice' }
const freeCarnet = { label: 'Carnet universitario', amount: 0, state: 'paid', source: 'choice' }
const waitingView = (to_pay, over = {}) => ({
  window: { is_open: false }, request: choiceRequest(), gates: gates({ step: 'pago', can_edit: false, can_cancel: false }), to_pay, ...over,
})

test('S40 the card says «Sin costo» for a free line and counts no money for it', () => {
  const due = waitingPayment(waitingView({ amount: 250, lines: [freePlan, owedCarnet], complete: false }))
  assert.deepEqual(due.paidLines.map((line) => line.amount), ['Sin costo'])
  assert.equal(due.paidTitle, 'Sin costo para ti')
  assert.equal(due.title, 'Por pagar')
  assert.ok(!due.notes.some((note) => /Ya registramos|0 Bs/.test(note)), due.notes.join(' | '))
  const paid = waitingPayment(waitingView({ amount: 250, lines: [{ ...freePlan, amount: 825 }, owedCarnet], complete: false }))
  assert.equal(paid.paidTitle, 'Ya pagaste')
  assert.equal(paid.title, 'Te falta pagar')
})

test('S40 a choice that costs nothing is titled «Sin costo», on the card and the stepper', () => {
  const free = { amount: 0, lines: [freePlan, freeCarnet], complete: true }
  assert.equal(waitingPayment(waitingView(free)).title, 'Sin costo')
  const payment = enablementSteps(waitingView(free)).steps.find((step) => step.key === 'pago')
  assert.equal(payment.status, 'Sin costo')
  assert.ok(!payment.text.includes('0 Bs'))
})

test('S40 the stepper does not call a free line a part already paid', () => {
  const view = waitingView({ amount: 250, lines: [freePlan, owedCarnet], complete: false })
  const payment = enablementSteps(view).steps.find((step) => step.key === 'pago')
  assert.equal(payment.status, 'Por pagar')
  assert.equal(payment.text, 'Paga 250 Bs hasta el 15/01/2027 inclusive.')
})

test('S40 the quote and the dialog list the free line as «Sin costo»', () => {
  const quoted = shownPayment({ amount: 250, lines: [freePlan, owedCarnet], complete: false }, null)
  assert.deepEqual(quoted, { amount: 250, lines: [{ label: freePlan.label, amount: 0 }, { label: owedCarnet.label, amount: 250 }] })
  const rows = confirmSubmitSummary({ kind: 'elegida', semester: 4, groupLabel: 'M-01', extras: [], total: '8.250 Bs', firstPayment: quoted, seatUntil: '15/01/2027' }).rows
  assert.equal(rows.find((row) => row.label === freePlan.label).value, 'Sin costo')
  assert.ok(!rows.some((row) => row.value === '0 Bs'))
  const all = shownPayment({ amount: 0, lines: [freePlan, freeCarnet], complete: true }, null)
  assert.equal(all.lines.length, 2)
  const summary = confirmSubmitSummary({ kind: 'elegida', semester: 4, groupLabel: 'M-01', extras: [], total: '0', firstPayment: all, seatUntil: '15/01/2027' })
  assert.equal(summary.rows.find((row) => row.label === 'Primer pago').value, 'Sin costo')
  assert.equal(summary.consequence, 'Tu lugar queda reservado. Tu primer pago no tiene costo.')
  // A choice already paid with money still reads «Ya pagado», free lines apart.
  assert.deepEqual(shownPayment({ amount: 0, lines: [freePlan, { ...owedCarnet, state: 'paid' }], complete: true }, null), { amount: 0, lines: [] })
})

// The server's shape while the document of a foreign student is in review and something is still owed.
const DOCUMENT_REVIEW = 'No pagues todavía: Registro está revisando tu documento. Te avisaremos.'
const pausedSeat = { term_ends_on: null, paused: true, term_over: false, payment_deadline: '2027-01-30', first_payment: null }
const documentHeld = (over = {}) => waitingView(null, {
  window: { is_open: true }, request: choiceRequest({ seat: pausedSeat }), financial_status: 'en_revision', financial_message: DOCUMENT_REVIEW,
  gates: gates({ step: 'documento', is_foreign: true, document_status: 'en_revision', can_cancel: true }), ...over,
})
const paidReport = (monto_pagado) => ({ status: 'no_al_dia', reasons: [], paid: { plantillas: [], totals: { monto_total: 2140, monto_pagado, monto_pendiente: 0 } } })

test('S16 a foreign student with the document in review reads one thing, with no amount', () => {
  const due = waitingPayment(documentHeld())
  assert.deepEqual([due.tone, due.title, due.amount, due.lines, due.paidLines, due.showLink], ['hold', 'No pagues todavía', null, [], [], false])
  assert.equal(due.notes[0], DOCUMENT_REVIEW)
  assert.doesNotMatch(due.notes.join(' '), /situación de pagos|falta pagar|pago/i)
})

test('S16 money already in the report is said to be registered while the document is reviewed', () => {
  const partly = documentHeld({ payment: paidReport(1650), gates: gates({ step: 'documento', is_foreign: true, document_status: 'en_revision', can_cancel: false }) })
  const due = waitingPayment(partly)
  assert.ok(due.notes.includes('Ya registramos un pago tuyo.'), due.notes.join(' | '))
  assert.ok(due.notes.some((note) => /no puedes cambiar ni anular|no puedes anular/.test(note)), due.notes.join(' | '))
  assert.equal(due.amount, null)
  assert.ok(!waitingPayment(documentHeld({ payment: paidReport(0) })).notes.includes('Ya registramos un pago tuyo.'))
  // A review of the payments keeps saying only what the server says.
  const payments = documentHeld({ payment: paidReport(1650), gates: gates({ step: 'revision_pago', can_cancel: true }) })
  assert.ok(!waitingPayment(payments).notes.includes('Ya registramos un pago tuyo.'))
})

test('S16 the dialog of a change under review gives the server reason, never a fixed one', () => {
  const summary = confirmSubmitSummary({ kind: 'guardada', semester: 4, groupLabel: 'M-01', extras: [], total: '8.250 Bs', underReview: true, reviewText: DOCUMENT_REVIEW })
  assert.equal(summary.consequence, `Guardamos los cambios. ${DOCUMENT_REVIEW}`)
})

test('a student who cannot choose again is not told that paying opens after choosing', () => {
  const pay = enablementSteps({ request: { status: 'anulada' }, gates: gates({ step: 'anulada', can_edit: false }) }).steps[2]
  assert.equal(pay.state, 'locked')
  assert.equal(pay.text, 'No puedes volver a elegir: acércate a Registro.')
})
