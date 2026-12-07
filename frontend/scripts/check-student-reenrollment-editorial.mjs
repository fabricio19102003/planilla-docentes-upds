import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import { expandMessages } from './check-student-i18n-source.mjs'

import {
  RECURSADO_CHARGED_MAX,
  canCancelRequest,
  chosenSummary,
  confirmSubmitSummary,
  enablementSteps,
  gatesLockRequest,
  nextAction,
  sentNotice,
  submitKind,
  firstChoiceClash,
  groupSeats,
  requestFlow,
  shiftIconName,
  shiftTurnoName,
} from '../src/components/student/reenrollment/reenrollment-view.ts'
import { sendGateProblem } from '../src/lib/studentPortalState.ts'
import { buildReceipt } from '../src/lib/studentReceipt.ts'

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
  assert.equal(pending.label, 'Pendiente')
  assert.equal(pending.tone, 'warn')
  assert.equal(pending.hint, 'Pendiente: Registro todavía no completó tu rematrícula.')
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

test('the recursado cap shown in the tip is the one the receipt charges', () => {
  const subject = (n) => ({ code: `MRF 010${n}`, name: `Materia ${n}`, semester: 2 })
  const recursado = [1, 2, 3, 4, 5].map(subject)
  const choices = Object.fromEntries(recursado.map((item) => [item.code, 1]))
  const receipt = buildReceipt({
    eligibility: { target_semester: 4, recursado, pending: [], scholarship: { label: 'Sin beca', cuota: 1000, cuotas: 1, total: 1000 }, recursado_fee: { per_subject: 100 } },
    choices,
  })
  assert.equal(receipt.limitNote, `Se cobran como máximo ${RECURSADO_CHARGED_MAX} materias.`)
})

test('Rematrícula leaves no native select or details: group cards and chips replace them and the extra subjects are informative', () => {
  assert.doesNotMatch(ui, /<select\b/)
  assert.doesNotMatch(ui, /<option\b/)
  assert.doesNotMatch(ui, /<details\b/)
  assert.doesNotMatch(ui, /<summary\b/)
  assert.doesNotMatch(ui, /list-disc/)
  assert.doesNotMatch(ui, /role="switch"|No la curso este período/, 'the student no longer opts in or out of recursado subjects')
  assert.match(ui, /sp-chip|rm-chip/)
})

test('the extra subjects section says Registro enrolls and schedules them and shows the assigned group and schedule', () => {
  assert.match(page, /<ExtraSubjects\b/)
  assert.ok(page.includes('Materias que vas a cursar además de tu semestre'))
  const extra = read('src/components/student/reenrollment/ExtraSubjects.tsx')
  assert.match(extra, /Registro las inscribe y te asigna el grupo y el horario/)
  assert.match(extra, /Cuando estén asignadas verás el detalle aquí/)
  assert.ok(extra.includes('Horario por asignar'))
  assert.match(extra, /itemScheduleText\(/)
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
  assert.ok(ui.includes('Resumen de montos (informativo)'))
  assert.match(ui, /<PrintReceipt\b/)
  assert.match(ui, /Se cobran como máximo/)
  assert.match(ui, /receipt\.limitNote/)
})

test('the submit bar is sticky glass above the mobile tab bar, safe-area aware, and keeps the sending state', () => {
  assert.match(ui, /<SubmitBar\b/)
  assert.match(ui, /role="region"/)
  assert.match(ui, /aria-label="Enviar solicitud"/)
  assert.match(css, /\.rm-sbar \{[^}]*position: sticky/)
  assert.match(css, /\.rm-sbar \{[^}]*bottom: calc\([^;]*safe-area-inset-bottom/)
  assert.match(ui, /className="rm-sbar sp-glass-sheet"/, 'the bar is a glass sheet (opaque without backdrop-filter or with reduced transparency)')
  assert.match(css, /@media \(min-width: 48rem\)[\s\S]*\.rm-sbar/, 'above the notch bar only below md')
  assert.match(ui, /<ThermalLoader\b/)
  assert.match(ui, /Enviando tu solicitud a Registro…/)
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
    'No se pudo enviar tu solicitud.', 'Guardar cambios', 'Enviar solicitud', 'Materias para recursar', 'Materias pendientes',
    'Materias que vas a cursar además de tu semestre',
    'Antes de que Registro complete tu rematrícula debes haber pagado el recursado en caja.',
    'No tienen costo de recursado.']) {
    assert.ok(ui.includes(text), `keeps "${text}"`)
  }
  assert.match(page, /buildSubmission\(mainGroup\)/)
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

test('the student can cancel a pending or observed request only while the window is open', () => {
  assert.equal(canCancelRequest('pendiente', true), true)
  assert.equal(canCancelRequest('observada', true), true)
  assert.equal(canCancelRequest('realizada', true), false)
  assert.equal(canCancelRequest('anulada', true), false)
  assert.equal(canCancelRequest('pendiente', false), false)
  assert.equal(canCancelRequest('observada', false), false)
})

test('the page asks for confirmation before cancelling and posts to the cancel endpoint', () => {
  assert.match(page, /<ConfirmAlertDialog/)
  assert.match(page, /useCancelReenrollment\(\)/)
  assert.match(page, /canCancelRequest\(request\.status, window\?\.is_open \?\? false\)/)
  assert.match(read('src/api/hooks/useStudentPortal.ts'), /post<ReenrollmentRequest>\('\/reenrollment\/request\/cancel'\)/)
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
  assert.equal(none.tone, 'info')
  assert.match(none.body, /Registro/)
  const shut = nextAction({ ...base, window: closed, request: null })
  assert.equal(shut.title, 'La rematrícula no está abierta en este momento.')
  const fresh = nextAction({ ...base, window: open, request: null })
  assert.equal(fresh.title, 'Todavía no enviaste tu solicitud.')
  assert.match(fresh.body, /05\/12\/2026/)
  assert.match(fresh.body, /Enviar solicitud/)
  const pendingOk = nextAction({ ...base, window: open, request: { status: 'pendiente' } })
  assert.equal(pendingOk.title, 'Registro está revisando tu solicitud.')
  assert.match(pendingOk.body, /al día/)
  const pendingBlocked = nextAction({ ...base, window: open, request: { status: 'pendiente' }, paymentStatus: 'no_al_dia', paymentReasons: ['Cuota 1 sin pagar'] })
  assert.equal(pendingBlocked.tone, 'warning')
  assert.match(pendingBlocked.body, /pag/)
  assert.deepEqual(pendingBlocked.details, ['Cuota 1 sin pagar'])
  // The send gates (migration, payment) live in the enablement tracker, never in this panel.
  assert.equal(nextAction({ ...base, window: open, request: null, paymentStatus: 'no_al_dia' }).title, 'Todavía no enviaste tu solicitud.')
  assert.equal(nextAction({ ...base, window: closed, request: null, paymentStatus: 'no_al_dia' }).title, 'La rematrícula no está abierta en este momento.')
  const pendingUnknown = nextAction({ ...base, window: open, request: { status: 'pendiente' }, paymentStatus: 'sin_configurar' })
  assert.equal(pendingUnknown.tone, 'info')
  const observed = nextAction({ ...base, window: open, request: { status: 'observada', observation_label: 'Pago pendiente', observation_message: 'Falta la cuota 2.' } })
  assert.equal(observed.tone, 'error')
  assert.equal(observed.title, 'Registro observó tu solicitud: Pago pendiente.')
  assert.match(observed.body, /Falta la cuota 2\./)
  assert.match(observed.body, /corrige lo indicado y reenvía/i)
  assert.match(nextAction({ ...base, window: closed, request: { status: 'observada', observation_label: 'Otro', observation_message: 'x' } }).body, /Registro/)
  const done = nextAction({ ...base, window: open, request: { status: 'realizada' } })
  assert.equal(done.title, 'Tu rematrícula fue realizada por Registro.')
  assert.equal(done.tone, 'success')
  const cancelled = nextAction({ ...base, window: open, request: { status: 'anulada' } })
  assert.equal(cancelled.title, 'Anulaste tu solicitud.')
  assert.match(cancelled.body, /de nuevo/)
  assert.doesNotMatch(nextAction({ ...base, window: closed, request: { status: 'anulada' } }).body, /de nuevo cuando/)
})

test('the sent notice says it reached Registro and what happens next, for a new request and for saved changes', () => {
  assert.equal(submitKind(null), 'enviada')
  assert.equal(submitKind({ status: 'anulada' }), 'enviada')
  assert.equal(submitKind({ status: 'pendiente' }), 'guardada')
  assert.equal(submitKind({ status: 'observada' }), 'guardada')
  const sent = sentNotice('enviada')
  assert.equal(sent.title, 'Solicitud enviada. Registro la va a revisar y verás el estado aquí.')
  assert.match(sent.body, /Registro/)
  assert.match(sent.body, /esta página/)
  const saved = sentNotice('guardada')
  assert.match(saved.title, /^Cambios guardados/)
  assert.match(saved.body, /esta página/)
})

test('the confirm summary lists semester, group, extra subjects and the informative total', () => {
  const summary = confirmSubmitSummary({ kind: 'enviada', semester: 4, groupLabel: 'M-01 · Mañana', extras: ['Anatomía (recursado) · T-02'], total: '9.200 Bs' })
  assert.equal(summary.title, 'Enviar solicitud')
  assert.equal(summary.confirmLabel, 'Enviar solicitud')
  assert.deepEqual(summary.rows, [
    { label: 'Semestre', value: '4' },
    { label: 'Grupo', value: 'M-01 · Mañana' },
    { label: 'Materias extra', value: 'Anatomía (recursado) · T-02' },
    { label: 'Total informativo', value: '9.200 Bs' },
  ])
  const none = confirmSubmitSummary({ kind: 'guardada', semester: 4, groupLabel: 'M-01 · Mañana', extras: [], total: '0 Bs' })
  assert.equal(none.confirmLabel, 'Guardar cambios')
  assert.equal(none.rows[2].value, 'Ninguna')
})

test('the confirmation lives at page level, outside the keyed form, and sending asks first', () => {
  const content = page.slice(page.indexOf('function ReenrollmentContent'))
  assert.match(content, /useSubmitReenrollment\(\)/, 'the mutation is lifted above the keyed Form')
  assert.match(content, /<SentNotice\b/)
  assert.ok(content.indexOf('<SentNotice') < content.indexOf('<Form key='), 'the notice renders above, not inside, the keyed form')
  const form = page.slice(page.indexOf('function Form'), page.indexOf('export function StudentReenrollmentPage'))
  assert.doesNotMatch(form, /isSuccess/)
  assert.doesNotMatch(form, /useSubmitReenrollment\(\)/)
  assert.match(form, /<ConfirmAlertDialog/)
  assert.match(form, /confirmSubmitSummary\(/)
  assert.doesNotMatch(form, /onSubmit=\{[^}]*submit\.mutate/, 'the form submit only opens the dialog')
  assert.match(read('src/components/student/reenrollment/SentNotice.tsx'), /role="status"/)
  assert.match(content, /<NextActionPanel\b/)
})

// reenrollment-student-gates S5: what the student already paid and how to pay.

test('the payment card links to the payment portal in a new tab and says the status updates with the next report', () => {
  const card = read('src/components/student/reenrollment/PaymentStatusCard.tsx')
  assert.match(card, /href=\{PAYMENTS_URL\}[^>]*target="_blank"[^>]*rel="noopener noreferrer"/)
  assert.match(card, /Ir al portal de pagos/)
  assert.match(card, /cuando Registro importa el próximo reporte/)
})

test('what was paid per plantilla lives in the payment card only; the amounts summary keeps the estimate', () => {
  const sheet = read('src/components/student/reenrollment/SummarySheet.tsx')
  assert.doesNotMatch(sheet, /paidView|Lo que ya pagaste/)
  assert.doesNotMatch(page, /paid=\{view\.payment\?\.paid\}/)
  assert.match(sheet, /Total a pagar en caja/)
})

test('the page mounts the migration document card for foreign students and tells the submit bar why it is disabled', () => {
  assert.match(read('src/components/student/reenrollment/EnablementTracker.tsx'), /<MigrationSubmissionCard\b/)
  assert.match(page, /submissionProblem\(view, mainGroup, t\)/)
})

// student-portal-polish S3: the enablement tracker (migration document, payment, request) in order.

const alDia = { status: 'al_dia', reasons: [] }
const debt = { status: 'no_al_dia', reasons: ['Cuota 1 de MED sin pagar', 'otra'] }
const foreign = (migration) => ({ is_foreign: true, migration_regularizado: migration })
const local = { is_foreign: false, migration_regularizado: null }
const states = (view, submissions) => enablementSteps(view, submissions).steps.map((step) => `${step.key}:${step.state}`)

test('a foreign student sees three steps and each one waits for the previous', () => {
  const none = enablementSteps({ payment: debt, gates: foreign(false), request: null }, [])
  assert.deepEqual(none.steps.map((step) => step.label), ['Documento migratorio', 'Pago', 'Solicitud'])
  assert.deepEqual(states({ payment: debt, gates: foreign(false), request: null }, []), ['migration:current', 'payment:locked', 'request:locked'])
  assert.equal(none.unlocked, false)
  assert.deepEqual(states({ payment: debt, gates: foreign(true), request: null }, [{ status: 'aprobado' }]), ['migration:done', 'payment:current', 'request:locked'])
  const ready = enablementSteps({ payment: alDia, gates: foreign(true), request: null }, [{ status: 'aprobado' }])
  assert.deepEqual(ready.steps.map((step) => step.state), ['done', 'done', 'current'])
  assert.equal(ready.unlocked, true)
})

test('a local student skips the migration step and starts at the payment', () => {
  const view = { payment: debt, gates: local, request: null }
  assert.deepEqual(states(view), ['payment:current', 'request:locked'])
  assert.deepEqual(states({ ...view, payment: alDia }), ['payment:done', 'request:current'])
  assert.equal(enablementSteps({ ...view, payment: alDia }).unlocked, true)
  assert.deepEqual(states({ payment: alDia, request: null }), ['payment:done', 'request:current'], 'no gates payload counts as not foreign')
})

test('the migration step says missing, in review, rejected with the reason, or approved', () => {
  const step = (migration, submissions) => enablementSteps({ payment: debt, gates: foreign(migration), request: null }, submissions).steps[0]
  assert.equal(step(false, []).status, 'Falta subir')
  assert.equal(step(false, undefined).status, 'Falta subir')
  assert.equal(step(false, [{ id: 1, status: 'en_revision' }]).status, 'En revisión')
  const rejected = step(false, [{ id: 1, status: 'rechazado', rejection_reason: 'Foto borrosa' }, { id: 2, status: 'rechazado', rejection_reason: 'Falta el reverso' }])
  assert.equal(rejected.status, 'Rechazado')
  assert.match(rejected.text, /Falta el reverso/, 'the latest rejection speaks')
  assert.equal(step(false, [{ id: 1, status: 'rechazado', rejection_reason: 'x' }, { id: 2, status: 'en_revision' }]).status, 'En revisión', 'a new upload in review wins over an old rejection')
  assert.equal(step(true, [{ id: 1, status: 'aprobado' }]).status, 'Aprobado')
})

test('the payment step says what is pending, that the control is missing, or confirmed; locked steps say why', () => {
  const pay = (payment, gates = local) => enablementSteps({ payment, gates, request: null }, []).steps.find((item) => item.key === 'payment')
  assert.equal(pay(alDia).status, 'Confirmado')
  const pending = pay(debt)
  assert.equal(pending.status, 'Pendiente')
  assert.deepEqual(pending.details, ['Cuota 1 de MED sin pagar', 'otra'])
  assert.match(pending.text, /próximo reporte/)
  assert.equal(pay({ status: 'sin_configurar', reasons: [] }).status, 'Sin controlar')
  assert.equal(pay(undefined).status, 'Sin controlar')
  const locked = pay(alDia, foreign(false))
  assert.equal(locked.state, 'locked', 'payment waits for the document even when the student is al día')
  assert.match(locked.text, /documento migratorio/)
  const request = (view) => enablementSteps(view, []).steps.at(-1)
  assert.match(request({ payment: debt, gates: foreign(false), request: null }).text, /documento migratorio.*pagos/)
  assert.match(request({ payment: debt, gates: local, request: null }).text, /pagos estén al día/)
})

test('an existing request keeps the request step done, a cancelled one asks again, and the form locks only while sending is blocked', () => {
  assert.equal(enablementSteps({ payment: alDia, gates: local, request: { status: 'pendiente' } }).steps.at(-1).state, 'done')
  assert.equal(enablementSteps({ payment: alDia, gates: local, request: { status: 'anulada' } }).steps.at(-1).state, 'current')
  const blocked = enablementSteps({ payment: debt, gates: foreign(false), request: null }, [])
  const open = { is_open: true }
  assert.equal(gatesLockRequest(blocked, { window: open, request: null }), true)
  assert.equal(gatesLockRequest(blocked, { window: open, request: { status: 'anulada' } }), true)
  assert.equal(gatesLockRequest(blocked, { window: open, request: { status: 'pendiente' } }), false, 'a live request keeps showing as today')
  assert.equal(gatesLockRequest(blocked, { window: { is_open: false }, request: null }), false, 'a closed window has its own message')
  assert.equal(gatesLockRequest(blocked, { window: null, request: null }), false)
  const ready = enablementSteps({ payment: alDia, gates: local, request: null })
  assert.equal(gatesLockRequest(ready, { window: open, request: null }), false)
})

test('the send gate words the migration document before the payment', () => {
  assert.match(sendGateProblem({ payment: debt, gates: foreign(false) }), /documento migratorio/)
})

test('the tracker is the page top: gated form, tracker component, no duplicated next-action message', () => {
  assert.match(page, /enablementSteps\(/)
  assert.match(page, /<EnablementTracker\b/)
  assert.match(page, /gatesLockRequest\(/)
  assert.doesNotMatch(page, /migrationPending=/)
  const tracker = read('src/components/student/reenrollment/EnablementTracker.tsx')
  assert.match(tracker, /<MigrationSubmissionCard\b/)
  assert.match(tracker, /<PaymentStatusCard\b/)
  assert.match(tracker, /aria-current/)
  assert.match(tracker, /<ol\b/)
  assert.match(read('src/styles/student/gates.css'), /\.gt-step\[data-state='locked'\]/)
})

test('the payment card shows per-plantilla progress, a state badge, totals and a prominent payments link', () => {
  const card = read('src/components/student/reenrollment/PaymentStatusCard.tsx')
  assert.match(card, /payment\.paid/)
  assert.match(card, /<Meter\b/)
  assert.match(card, /role="status"|aria-live/)
  assert.match(card, /Ir al portal de pagos/)
  assert.match(card, /href=\{PAYMENTS_URL\}[^>]*target="_blank"[^>]*rel="noopener noreferrer"/)
  assert.match(card, /copy\.updated/, 'only the real import date is shown')
  assert.match(read('src/styles/student/gates.css'), /prefers-reduced-motion: reduce/)
})
