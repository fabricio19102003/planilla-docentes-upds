import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import { expandMessages } from './check-student-i18n-source.mjs'

import {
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

test('the student can cancel a pending or observed request only while the window is open', () => {
  assert.equal(canCancelRequest('pendiente', true), true)
  assert.equal(canCancelRequest('observada', true), true)
  assert.equal(canCancelRequest('realizada', true), false)
  assert.equal(canCancelRequest('anulada', true), false)
  assert.equal(canCancelRequest('pendiente', false), false)
  assert.equal(canCancelRequest('observada', false), false)
})

test('the page asks for confirmation before cancelling and posts to the cancel endpoint', () => {
  assert.match(page, /<StudentConfirmDialog[\s\S]*cancelRequestSummary\(/)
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
  assert.match(observed.body, /Corrige lo indicado\. Si necesitas cambiar el grupo o las materias, anula tu solicitud y envía una nueva\./)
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
  // One short line inside the status block (S3): the block itself says what happens next.
  assert.equal(sentNotice('enviada'), 'Solicitud enviada')
  assert.equal(sentNotice('guardada'), 'Cambios guardados')
})

test('the confirm summary lists semester, group, extra subjects and the informative total', () => {
  const summary = confirmSubmitSummary({ kind: 'enviada', semester: 4, groupLabel: 'M-01 · Mañana', extras: ['Anatomía (recursado) · T-02'], total: '9.200 Bs' })
  assert.equal(summary.title, 'Enviar solicitud')
  assert.equal(summary.confirmLabel, 'Enviar solicitud')
  assert.deepEqual(summary.rows, [
    { label: 'Semestre', value: '4' },
    { label: 'Grupo', value: 'M-01 · Mañana' },
    { label: 'Materias extra', value: 'Anatomía (recursado) · T-02' },
    { label: 'Costo estimado del semestre', value: '9.200 Bs' },
  ])
  const none = confirmSubmitSummary({ kind: 'guardada', semester: 4, groupLabel: 'M-01 · Mañana', extras: [], total: '0 Bs' })
  assert.equal(none.confirmLabel, 'Guardar cambios')
  assert.equal(none.rows[2].value, 'Ninguna')
  assert.equal(none.rows.length, 4, 'no plan row without a plan')
})

test('the confirmation lives at page level, outside the keyed form, and sending asks first', () => {
  const content = page.slice(page.indexOf('function ReenrollmentContent'))
  assert.match(content, /useSubmitReenrollment\(\)/, 'the mutation is lifted above the keyed Form')
  assert.match(content, /justSent=\{sent\}/, 'the status block says it was just sent')
  assert.ok(content.indexOf('<NextActionPanel') < content.indexOf('<Form key='), 'the status block renders above, not inside, the keyed form')
  const form = page.slice(page.indexOf('function Form'), page.indexOf('export function StudentReenrollmentPage'))
  assert.doesNotMatch(form, /isSuccess/)
  assert.doesNotMatch(form, /useSubmitReenrollment\(\)/)
  assert.match(form, /<StudentConfirmDialog/)
  assert.match(form, /confirmSubmitSummary\(/)
  assert.doesNotMatch(form, /onSubmit=\{[^}]*submit\.mutate/, 'the form submit only opens the dialog')
  assert.match(read('src/components/student/reenrollment/NextActionPanel.tsx'), /role=\{critical \? 'alert' : 'status'\}/)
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
  assert.doesNotMatch(sheet, /Total a pagar en caja/)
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

test('S7/S10/S11 the payment report says what was paid per plantilla with its state, what is left and where to pay', () => {
  const blocks = view.paymentBlocks(report)
  assert.equal(blocks.paid.title, 'Ya pagaste')
  assert.equal(blocks.paid.amount, '7.500 Bs')
  assert.match(blocks.paid.source, /^Según el reporte de pagos · Último reporte importado el 07\/12\/2026/)
  assert.deepEqual(blocks.paid.plantillas, [{ name: 'MED SIN BECA', text: '5 de 5 cuotas · 7.500 Bs de 7.500 Bs', done: true, pagadas: 5, cuotas: 5, stateLabel: 'Pagada' }])
  assert.equal(blocks.paid.planLabel, 'Plan en el reporte de pagos')
  assert.equal(blocks.due.title, 'Te falta pagar')
  assert.equal(blocks.due.amount, '0 Bs')
  assert.equal(blocks.due.text, 'Nada pendiente según el último reporte.')
  assert.equal(blocks.due.channel, 'Todas las cuotas (mensualidad, materias reprobadas, rotación, carnet, uniforme…) se pagan en pagos.upds.edu.bo.')
  assert.equal(blocks.plans, null, 'no plans, no plan block')
  // Extras of the report (carnet, uniforme, rotación) list like any plantilla, paid or pending.
  const extras = view.paymentBlocks({ ...report, status: 'no_al_dia', paid: { plantillas: [
    ...report.paid.plantillas, { plantilla: 'CARNET', cuotas: 1, pagadas: 0, monto_total: 250, monto_pagado: 0 },
  ], totals: { monto_total: 7750, monto_pagado: 7500, monto_pendiente: 250 } } })
  assert.deepEqual(extras.paid.plantillas.map((item) => [item.name, item.done, item.stateLabel]), [['MED SIN BECA', true, 'Pagada'], ['CARNET', false, 'Pendiente']])
  assert.equal(view.paymentBlocks(report, {}, pt).paid.plantillas[0].stateLabel, 'Paga')
  assert.equal(view.paymentBlocks({ ...report, paid: { plantillas: [], totals: { monto_total: 0, monto_pagado: 0, monto_pendiente: 0 } } }).paid, null)
  for (const key of ['sum.totalDue', 'sum.feesTipText', 'paycard.note', 'money.due.channel']) {
    assert.doesNotMatch(esSource.match(new RegExp(`"${key.replace('.', '\\.')}": "([^"]*)"`))[1], /Total a pagar en caja|cuotas?[^.]*en caja|se paga en caja$/i, `${key} never sends cuotas to caja`)
  }
})

test('S7 «te falta pagar» shows the exact amount with its lines and source, and never 0 Bs while the student is not al día', () => {
  const lines = [{ label: 'MED SIN BECA · Cuota 1', amount: 1650 }, { label: 'Reprobadas · Cuota 1', amount: 720 }]
  const owing = { ...report, status: 'no_al_dia', reasons: ['Cuota 1 de MED sin pagar'], due: { amount: 2370, source: 'report', lines } }
  const due = view.paymentBlocks(owing).due
  assert.equal(due.amount, '2.370 Bs')
  assert.deepEqual(due.lines, [{ label: 'MED SIN BECA · Cuota 1', amount: '1.650 Bs' }, { label: 'Reprobadas · Cuota 1', amount: '720 Bs' }])
  assert.deepEqual(due.reasons, ['Cuota 1 de MED sin pagar'])
  assert.equal(due.text, null)
  assert.equal(due.source, 'Según el reporte de pagos: la cuota 1 de cada plan del período y las cuotas vencidas de períodos anteriores.')
  // The quote follows the subject choice and says it is the UPDS Cobija computation.
  const quoted = view.paymentBlocks({ ...owing, due: { amount: 0, source: 'computed', lines: [] }, paid: undefined }, { plans, quoteDue: { amount: 1650, source: 'computed', lines: [{ label: 'Plan sin beca', amount: 1650 }] } })
  assert.equal(quoted.due.amount, '1.650 Bs')
  assert.match(quoted.due.source, /^Calculado por UPDS Cobija con tu plan y tus materias/)
  // Without any server amount the cuota 1 of the plans is shown, never 0.
  const fallback = view.paymentBlocks({ status: 'no_al_dia', reasons: [], manual_review: [], last_import_at: null }, { plans })
  assert.equal(fallback.due.amount, '2.370 Bs')
  assert.equal(fallback.due.text, null)
  assert.equal(view.paymentBlocks({ ...report, status: 'al_dia' }, { plans }).due.amount, '0 Bs')
})

test('S11 the plans block shows cuota, cuotas and total of each plan and says they can pay everything at once or cuota by cuota', () => {
  const block = view.paymentBlocks(report, { plans }).plans
  assert.equal(block.title, 'Tu plan de pagos')
  assert.deepEqual(block.lines.map((line) => [line.label, line.formula]), [
    ['Plan sin beca', '5 cuotas × 1.650 Bs = 8.250 Bs'],
    ['Materias reprobadas (5)', '5 cuotas × 720 Bs = 3.600 Bs'],
  ])
  assert.equal(block.total, '11.850 Bs')
  assert.equal(block.note, 'Puedes pagar todas tus cuotas de una vez o ir pagando cuota por cuota, mes a mes.')
  assert.equal(block.limitNote, 'Se cobran como máximo 3 materias.')
  assert.equal(view.paymentBlocks(report, { plans }, pt).plans.note, 'Você pode pagar todas as suas parcelas de uma vez ou ir pagando parcela por parcela, mês a mês.')
})

test('S1 the page shows the plan estimate and drops «Total a pagar en caja»', () => {
  const sheet = read('src/components/student/reenrollment/SummarySheet.tsx')
  assert.match(sheet, /semesterEstimate\(/)
  assert.doesNotMatch(ui, /Total a pagar en caja/)
  const card = read('src/components/student/reenrollment/PaymentStatusCard.tsx')
  assert.match(card, /paymentBlocks\(/)
  assert.match(card, /href=\{PAYMENTS_URL\}/)
})

test('S2 a pending request says Registro is reviewing it, with the payment reasons when it is not al día; nothing is paid en caja', () => {
  const open = { is_open: true }
  const pending = nextAction({ window: open, request: { status: 'pendiente' }, paymentStatus: 'al_dia' })
  assert.equal(pending.tone, 'info')
  assert.doesNotMatch(pending.body, /caja/)
  const owing = nextAction({ window: open, request: { status: 'pendiente' }, paymentStatus: 'no_al_dia', paymentReasons: ['Cuota 5 sin pagar'] })
  assert.deepEqual(owing.details, ['Cuota 5 sin pagar'])
  assert.match(owing.body, /pagos\.upds\.edu\.bo/)
})

test('S2 an observed request tells what to do by its reason', () => {
  const open = { is_open: true }
  const observed = (reason) => nextAction({ window: open, request: { status: 'observada', observation_reason: reason, observation_label: 'x', observation_message: 'Detalle.' } })
  assert.equal(observed('documentos_migracion').body, 'Detalle. Sube o corrige tu documento migratorio en el paso «Documento migratorio». Cuando Registro lo apruebe, completa tu rematrícula.')
  assert.equal(observed('pago_pendiente').body, 'Detalle. Paga lo pendiente en pagos.upds.edu.bo. Cuando el pago aparezca en el reporte, Registro completa tu rematrícula.')
  // ux-wave2 M-4: «Otro» says nothing, so Registro's message leads and the body only guides.
  const other = observed('otro')
  assert.equal(other.title, 'Registro tiene una observación para ti.')
  assert.equal(other.lead, 'Detalle.')
  assert.equal(other.body, 'Corrige lo indicado. Si necesitas cambiar el grupo o las materias, anula tu solicitud y envía una nueva.')
  // Without a reason the old wording stays: the label in the title, the message in front of the guidance.
  assert.equal(observed(null).title, 'Registro observó tu solicitud: x.')
  assert.equal(observed(null).body, 'Detalle. Corrige lo indicado. Si necesitas cambiar el grupo o las materias, anula tu solicitud y envía una nueva.')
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
  for (const status of ['pendiente', 'observada', 'realizada', 'anulada']) {
    assert.equal(requestFlow(status).label, requestStatusView(status).label)
    assert.equal(requestFlow(status).tone, requestStatusView(status).tone)
  }
})

test('S3 the «Solicitud» step reflects the real status: Enviada, Observada in red with the reason, Realizada', () => {
  const step = (request) => enablementSteps({ payment: alDia, gates: local, request }).steps.at(-1)
  assert.deepEqual([step({ status: 'pendiente' }).state, step({ status: 'pendiente' }).status], ['done', 'Enviada'])
  const observed = step({ status: 'observada', observation_label: 'Pago pendiente', observation_message: 'Falta la cuota 5.' })
  assert.equal(observed.state, 'current')
  assert.equal(observed.tone, 'bad')
  assert.equal(observed.status, 'Observada')
  assert.equal(observed.text, 'Pago pendiente: Falta la cuota 5.')
  const done = step({ status: 'realizada' })
  assert.deepEqual([done.state, done.status, done.text], ['done', 'Realizada', 'Registro completó tu rematrícula.'])
})

test('S3 the status is shown once: no header pill, no separate success box, done steps collapse, observed notice first', () => {
  assert.doesNotMatch(page, /<StatusPill\b/)
  const content = page.slice(page.indexOf('function ReenrollmentContent'))
  assert.doesNotMatch(content, /<SentNotice\b/)
  assert.ok(content.indexOf('<NextActionPanel') < content.indexOf('<EnablementTracker'), 'the status block leads the page')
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

test('S5 the confirm dialog is the portal\'s own and lists the recursado line; the mobile bar is one compact line', () => {
  const summary = confirmSubmitSummary({ kind: 'enviada', semester: 4, groupLabel: 'M-01 · Mañana', extras: [], plan: 'Plan sin beca: 5 cuotas × 1.650 Bs = 8.250 Bs', total: '11.850 Bs' })
  assert.deepEqual(summary.rows.map((row) => row.label), ['Semestre', 'Grupo', 'Materias extra', 'Plan de pagos', 'Costo estimado del semestre'])
  assert.equal(summary.rows[3].value, 'Plan sin beca: 5 cuotas × 1.650 Bs = 8.250 Bs')
  assert.match(summary.consequence, /todas las cuotas se pagan en pagos\.upds\.edu\.bo/)
  assert.equal(confirmSubmitSummary({ kind: 'enviada', semester: 4, groupLabel: 'x', extras: [], total: '1 Bs' }).rows.length, 4)
  const form = page.slice(page.indexOf('function Form'), page.indexOf('export function StudentReenrollmentPage'))
  assert.match(form, /<StudentConfirmDialog\b/)
  assert.match(read('src/components/student/StudentConfirmDialog.tsx'), /student-scope/)
  assert.match(css, /@media \(max-width: 47\.99rem\)[\s\S]*\.rm-sbar \{[^}]*flex-wrap: nowrap/)
  assert.match(css, /scroll-padding-bottom/)
})

test('the open request step says the deadline itself and the page shows no second «not sent» box', () => {
  const steps = enablementSteps({ payment: { status: 'al_dia', reasons: [] }, gates: { is_foreign: false, migration_regularizado: null }, request: null, windowEnds: '20/12/2026' }).steps
  const request = steps.find((step) => step.key === 'request')
  assert.equal(request.text, 'Elige tu grupo y tus materias, revisa tu plan y envía tu solicitud. Tienes tiempo hasta el 20/12/2026.')
  const page = readFileSync(new URL('../src/pages/student/StudentReenrollmentPage.tsx', import.meta.url), 'utf8')
  assert.match(page, /!request && !gateLocked && !window\?\.is_open && <NextActionPanel/)
})

// reenrollment-payment-plans S12: choose, see the plan, pay, then send.

test('S12 the form opens after the migration step even when the payment is pending; only the migration document keeps it locked', () => {
  const open = { is_open: true }
  const localDebt = enablementSteps({ payment: debt, gates: local, request: null })
  assert.equal(localDebt.formOpen, true)
  assert.equal(localDebt.unlocked, false, 'sending still needs the payment')
  assert.equal(gatesLockRequest(localDebt, { window: open, request: null }), false)
  const foreignApprovedDebt = enablementSteps({ payment: debt, gates: foreign(true), request: null }, [{ status: 'aprobado' }])
  assert.equal(foreignApprovedDebt.formOpen, true)
  assert.equal(gatesLockRequest(foreignApprovedDebt, { window: open, request: null }), false)
  const foreignMissing = enablementSteps({ payment: debt, gates: foreign(false), request: null }, [])
  assert.equal(foreignMissing.formOpen, false)
  assert.equal(gatesLockRequest(foreignMissing, { window: open, request: null }), true)
  assert.equal(enablementSteps({ payment: alDia, gates: local, request: null }).formOpen, true)
  assert.equal(localDebt.steps.at(-1).text, 'Elige tus materias y revisa tu plan; podrás enviar la solicitud cuando tus pagos estén al día.')
})

test('S12 the send button says why it is disabled while the payment is pending, and the request carries the chosen lists', () => {
  assert.match(sendGateProblem({ payment: debt, gates: local }), /Para enviar tu rematrícula debes estar al día en el portal de pagos: Cuota 1 de MED sin pagar/)
  assert.match(page, /problem=\{problem \?\? clash\}/)
  assert.match(page, /submissionProblem\(view, mainGroup, t\)/)
  assert.match(page, /choiceProblem\(/)
  assert.match(page, /useReenrollmentChoice\(/)
  assert.match(page, /selection\.clearStored\(\)/, 'the stored choice goes away once the request is sent')
  const hook = read('src/components/student/reenrollment/use-reenrollment-choice.ts')
  assert.match(hook, /useReenrollmentQuote\(/)
  assert.match(hook, /useDebouncedValue\(/)
  assert.match(hook, /readStoredChoice\(/)
  assert.match(hook, /writeStoredChoice\(/)
  assert.match(hook, /clearStoredChoice\(/)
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
  assert.ok(notice.includes('Si necesitas cambiar algo, anula tu solicitud y envía una nueva con el grupo y las materias que quieras.'))
  assert.match(css, /\.rm-lock\b/)
  assert.match(css, /\.rm-lock[^{]*\{[^}]*border/, 'the notice has a strong outline, not just a tint')
  assert.match(page, /canCancelRequest\(request\.status, window\?\.is_open \?\? false\)/, 'cancelling stays allowed')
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

test('S8 the semester estimate and the payment plans block carry the Registro review highlight of a diferenciado plan', () => {
  const highlight = { title: 'Plan diferenciado: Registro lo revisará antes de realizar la matrícula', detail: '4 de 6 materias del semestre (67%)' }
  assert.deepEqual(view.semesterEstimate(flaggedPlans).review, highlight)
  assert.deepEqual(view.paymentBlocks(report, { plans: flaggedPlans }).plans.review, highlight)
  assert.equal(view.semesterEstimate(flaggedPlans, pt).review.detail, '4 de 6 disciplinas do semestre (67%)')
  assert.equal(view.semesterEstimate(plans).review, null)
  assert.equal(view.paymentBlocks(report, { plans }).plans.review, null)
  assert.equal(view.paymentBlocks(report).plans, null)
})

test('S8 the summary sheet and the payment card render the highlight', () => {
  const sheet = readFileSync(resolve(root, 'src/components/student/reenrollment/SummarySheet.tsx'), 'utf8')
  const card = readFileSync(resolve(root, 'src/components/student/reenrollment/PaymentStatusCard.tsx'), 'utf8')
  assert.match(sheet, /estimate\.review && \(/)
  assert.match(sheet, /className="rm-review" role="note"/)
  assert.match(card, /plansBlock\.review && \(/)
  assert.match(card, /className="gt-plan-review" role="note"/)
  assert.match(readFileSync(resolve(root, 'src/styles/student/gates.css'), 'utf8'), /\.gt-plan-review/)
})
