// reenrollment-qa-round S1, S6, S7 (staff UI): group filter, livelier request sheet and groups with capacity.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import {
  capacityView,
  groupFilterItems,
  observationBlockReason,
  observationReady,
  inboxQueryParams,
  orderRequestGroups,
  paymentTone,
  requestGroupsSummary,
  statusTone,
  windowGroupLabel,
} from '../src/lib/reenrollmentState.ts'
import { annulmentSummary, canAnnul, canReopen } from '../src/lib/reenrollmentAnnulment.ts'
import { eventTitle } from '../src/lib/reenrollmentBoard.ts'

const root = resolve(import.meta.dirname, '..')
const read = (path) => readFileSync(resolve(root, path), 'utf8')
const page = read('src/pages/ReenrollmentPage.tsx')
const sheet = read('src/components/reenrollment/RequestSheet.tsx')
const parts = read('src/components/reenrollment/TicketParts.tsx')
const scheduling = read('src/components/reenrollment/RecursadoScheduling.tsx')
const groupsPanel = read('src/components/reenrollment/RequestGroups.tsx')
const hooks = read('src/api/hooks/useReenrollment.ts')

const group = (over = {}) => ({ id: 1, code: 'M-01', shift: 'M', semester: 3, capacity: 40, taken: 10, free: 30, is_full: false, ...over })

// ── S1 · group filter ───────────────────────────────────────────────────────────────────────────

test('S1 the group filter travels as group_id and is dropped when empty', () => {
  const base = { status: '', semester: '', search: '', foreign: 'all', page: 1 }
  assert.equal('group_id' in inboxQueryParams(base), false)
  assert.equal('group_id' in inboxQueryParams({ ...base, group: '' }), false)
  assert.equal(inboxQueryParams({ ...base, group: '7' }).group_id, 7)
})

test('S1 window groups read «Sem. N · CODE · turno» and the list starts with «Todos los grupos»', () => {
  assert.equal(windowGroupLabel({ id: 1, code: 'M-01', semester: 3, shift: 'M' }), 'Sem. 3 · M-01 · Mañana')
  assert.equal(windowGroupLabel({ id: 2, code: 'N-02', semester: 10, shift: 'N' }), 'Sem. 10 · N-02 · Noche')
  assert.equal(windowGroupLabel({ id: 3, code: 'X-1', semester: 1, shift: 'Z' }), 'Sem. 1 · X-1 · Z')
  assert.deepEqual(groupFilterItems([{ id: 5, code: 'T-01', semester: 2, shift: 'T' }]), [
    { value: 'all', label: 'Todos los grupos' },
    { value: '5', label: 'Sem. 2 · T-01 · Tarde' },
  ])
  assert.deepEqual(groupFilterItems(undefined), [{ value: 'all', label: 'Todos los grupos' }])
})

test('S1 the page has a «Grupo» select fed by the window groups, reset when the window changes, shared by table, board and export', () => {
  assert.match(hooks, /export function useWindowGroups\(/)
  assert.match(hooks, /`\$\{root\}\/windows\/\$\{windowId\}\/groups`/)
  assert.match(page, /useWindowGroups\(activeId\)/)
  assert.match(page, /<Label htmlFor="inbox-group"[^>]*>Grupo<\/Label>/)
  assert.match(page, /<SelectTrigger id="inbox-group">/)
  assert.match(page, /groupFilterItems\(/)
  assert.match(page, /update\(\{ group: /)
  // changing the window clears the group: a group id of another window would match nothing
  assert.match(page, /const selectWindow = \(id: number\) => \{[^}]*group: ''/s)
  assert.match(page, /<WindowsCard windows=\{list\} selectedId=\{activeId\} onSelect=\{selectWindow\} \/>/)
  // the board and the export read the same filters object
  assert.match(page, /<RequestBoard windowId=\{activeId\} filters=\{filters\}/)
  assert.match(page, /exportRequests\.mutate\(\{ windowId: activeId, filters: view === 'board'/)
  // the filters grid stays tidy: one column on mobile, two on small, then fills by width
  assert.match(page, /role="search"/)
  assert.doesNotMatch(page, /sm:grid-cols-2 lg:grid-cols-5/)
})

// ── S7 · capacity helpers ───────────────────────────────────────────────────────────────────────

test('S7 a group with room shows its bar, «taken / capacity» and the free places', () => {
  assert.deepEqual(capacityView(group()), {
    percent: 25, tone: 'success', full: false, defined: true, numbers: '10 / 40', status: '30 cupos libres',
  })
  assert.equal(capacityView(group({ capacity: 40, taken: 39, free: 1 })).status, '1 cupo libre')
})

test('S7 a nearly full group warns and a full one says «Lleno» with a closed bar', () => {
  const almost = capacityView(group({ capacity: 40, taken: 35, free: 5 }))
  assert.equal(almost.tone, 'warning')
  assert.equal(almost.percent, 88)
  assert.equal(almost.full, false)
  const full = capacityView(group({ capacity: 40, taken: 40, free: 0, is_full: true }))
  assert.deepEqual(full, { percent: 100, tone: 'destructive', full: true, defined: true, numbers: '40 / 40', status: 'Lleno' })
  // an over-booked group (taken beyond capacity) never draws past the bar and is full
  const over = capacityView(group({ capacity: 30, taken: 33, free: 0, is_full: true }))
  assert.equal(over.percent, 100)
  assert.equal(over.full, true)
  assert.equal(over.numbers, '33 / 30')
})

test('S7 a group without a defined capacity is neutral, never full', () => {
  assert.deepEqual(capacityView(group({ capacity: null, free: null, taken: 4 })), {
    percent: 0, tone: 'neutral', full: false, defined: false, numbers: '4 / —', status: 'Sin cupo definido',
  })
})

test('S7 the groups of the request list the main group first and summarise places', () => {
  const groups = [group({ id: 1, code: 'M-01' }), group({ id: 2, code: 'M-02', taken: 40, free: 0, is_full: true }), group({ id: 3, code: 'N-01' })]
  const ordered = orderRequestGroups(groups, 3)
  assert.deepEqual(ordered.map((entry) => [entry.group.code, entry.isMain]), [['N-01', true], ['M-01', false], ['M-02', false]])
  assert.equal(requestGroupsSummary(groups), '3 grupos · 2 con cupos libres · 1 lleno')
  assert.equal(requestGroupsSummary([groups[1]]), '1 grupo · 0 con cupos libres · 1 lleno')
  assert.equal(requestGroupsSummary([]), 'Sin grupos listos en este semestre')
})

// ── S6 · tones ──────────────────────────────────────────────────────────────────────────────────

test('S6 each request status has its own tone and the payment states map to green, amber or neutral', () => {
  assert.equal(statusTone('pendiente'), 'warning')
  assert.equal(statusTone('observada'), 'destructive')
  assert.equal(statusTone('realizada'), 'success')
  assert.equal(statusTone('anulada'), 'neutral')
  assert.equal(paymentTone('al_dia'), 'success')
  assert.equal(paymentTone('no_al_dia'), 'warning')
  assert.equal(paymentTone('sin_configurar'), 'neutral')
})

// ── S6 · structure of the sheet ─────────────────────────────────────────────────────────────────

test('S6 the header is a coloured band by status with the student name as a bold title', () => {
  assert.match(parts, /export const STATUS_BAND\b/)
  for (const status of ['pendiente', 'observada', 'realizada', 'anulada']) assert.match(parts, new RegExp(`${status}:`), status)
  assert.match(sheet, /STATUS_BAND\[/)
  assert.match(sheet, /data-status=\{data\?\.status\}/)
  assert.match(sheet, /<SheetTitle className="[^"]*font-extrabold[^"]*"/)
  assert.ok(sheet.includes("data ? data.student.full_name : 'Solicitud de rematrícula'"))
  assert.doesNotMatch(parts + sheet, /#[0-9a-fA-F]{6}\b/, 'SIPAD tokens only, no hex colours')
})

test('S6 key facts are one line of text (semester, main group, plan); payment and migration are one badge each (ux-wave2 A-3)', () => {
  assert.match(sheet, /aria-label="Datos clave"/)
  for (const label of ['Semestre', 'Grupo principal', 'Plan']) assert.ok(sheet.includes(`>${label} </span>`), label)
  assert.doesNotMatch(sheet, /<StatChip\b/, 'no chip repeats Pago or Migración')
  assert.match(sheet, /paymentBadge\(data\.payment\.status\)\.label/)
  assert.match(sheet, /paymentTone\(data\.payment\.status\)/)
})

test('S6 sections are cards with a tinted header and an icon per topic, in light and dark tokens', () => {
  assert.match(parts, /export const TONES\b/)
  for (const token of ['info', 'success', 'warning', 'destructive', 'tone-violet', 'tone-cyan']) assert.ok(parts.includes(`bg-${token}/`), token)
  assert.match(sheet, /<Section id="request-payment" title="Pago" icon=\{CreditCard\} tone=\{/)
  assert.match(sheet, /<Section id="request-migration" title="Documentos migratorios" icon=\{IdCard\} tone="violet"/)
  assert.match(sheet, /<Section id="request-groups" title="Materias y grupos" icon=\{BookOpen\} tone="info"/)
  assert.match(sheet, /<Section title="Beca y montos \(informativo\)" icon=\{Wallet\}/)
  assert.match(sheet, /<Section title="Contacto" icon=\{Phone\}/)
  assert.match(sheet, /<Section title="Historial y notas internas" icon=\{History\}/)
  assert.doesNotMatch(parts + sheet, /\b(?:bg|text|border)-(?:red|blue|green|amber|violet|emerald)-\d/, 'no raw palette colours')
})

test('S6 the actions, labels and ids the staff relies on stay in the sheet', () => {
  for (const text of ['Marcar como realizada', 'Observar', 'Reabrir como pendiente', 'Tomar', 'Quitar', 'Asignar a', 'Descargar comprobante (PDF)', 'Enviar observación']) {
    assert.ok(`${sheet}${parts}`.includes(text), text)
  }
  for (const id of ['complete-block-reason', 'assignee-select', 'observation-reason', 'observation-message', 'request-note']) assert.ok(sheet.includes(`"${id}"`), id)
  assert.match(sheet, /<SubmissionReview studentId=\{data\.student\.id\} \/>/)
  assert.match(sheet, /<RecursadoScheduling request=\{data\} \/>/)
})

// ── S7 · groups of the semester in the sheet and in the pickers ─────────────────────────────────

test('S7 the sheet has a «Grupos del semestre» section fed by the request groups endpoint', () => {
  assert.match(hooks, /export function useRequestGroups\(/)
  assert.match(hooks, /`\$\{root\}\/requests\/\$\{requestId\}\/groups`/)
  assert.match(sheet, /<SemesterGroups request=\{data\} \/>/)
  assert.match(groupsPanel, /export function SemesterGroups\(/)
  assert.match(sheet, /<Section title="Grupos del semestre" icon=\{Users\} tone="cyan">/)
  assert.ok(groupsPanel.includes('aria-label="Grupos del semestre"'))
  assert.match(groupsPanel, /useRequestGroups\(/)
  assert.match(groupsPanel, /orderRequestGroups\(/)
  assert.ok(groupsPanel.includes('Grupo principal'))
  assert.match(groupsPanel, /<CapacityBar\b/)
  assert.match(groupsPanel, /aria-current=\{isMain \? 'true' : undefined\}/)
})

test('S7 the capacity bar is an accessible meter built on the capacity helper, with tokens only', () => {
  assert.match(parts, /export function CapacityBar\b/)
  assert.match(parts, /capacityView\(/)
  assert.match(parts, /role=\{decorative \? undefined : 'meter'\}/)
  assert.match(parts, /aria-valuenow=\{/)
  assert.match(parts, /aria-valuemax=\{/)
})

test('S7 every option of the item group pickers and the selected row show capacity and free places', () => {
  assert.match(scheduling, /<CapacityBar\b/)
  assert.match(scheduling, /<CapacityBadge\b/)
  assert.match(parts, /export function CapacityBadge\b/)
  // each option of the select carries its capacity, and the picked group repeats it under the select
  const options = scheduling.slice(scheduling.indexOf('<SelectPopup>'), scheduling.indexOf('</SelectPopup>'))
  assert.match(options, /<CapacityBadge\b/)
  assert.match(scheduling, /selected && <CapacityBar\b/)
  // the trigger text and the disabled rule are unchanged
  assert.match(scheduling, /candidateDisabled\(group\)/)
  assert.match(scheduling, /aria-label=\{`Grupo de \$\{item\.subject_name\}`\}/)
})

// ux-wave1-safety S9 (EST M-10): the reason a footer button is off is visible text, never only a `title`.
test('S9 M-10 observing a request says what is missing, with the same rule as the button', () => {
  assert.equal(observationBlockReason('', ''), 'Elige el motivo para enviar la observación.')
  assert.equal(observationBlockReason('', 'Falta el carnet vigente'), 'Elige el motivo para enviar la observación.')
  assert.equal(observationBlockReason('documentos', ' ab '), 'Escribe el mensaje para el estudiante (al menos 5 caracteres).')
  assert.equal(observationBlockReason('documentos', 'Falta el carnet vigente'), null)
  for (const reason of ['', 'documentos']) for (const message of ['', 'abcd', 'abcde']) {
    assert.equal(observationBlockReason(reason, message) === null, observationReady(reason, message))
  }
})

test('S9 M-10 the request sheet footer shows the observe reason and no longer hides the block reason in `title`', () => {
  assert.match(sheet, /observationBlockReason\(reason, message\)/)
  assert.match(sheet, /<DisabledReason id="observe-block-reason"/)
  assert.match(sheet, /aria-describedby=\{observing \? 'observe-block-reason'/)
  assert.doesNotMatch(sheet, /title=\{blockReason \?\? paymentReason/)
  // every reason that blocks completing disables the button: the previous three plus the cédula and the open ticket
  assert.match(sheet, /const completeReason = blockReason \?\? identityReason \?\? ticketReason \?\? paymentReason \?\? scheduleReason/)
  assert.match(sheet, /disabled=\{handle\.isPending \|\| completeReason !== null\}/)
  assert.match(sheet, /id="complete-block-reason" role="status"/)
})

test('S25 only a waiting, pending or observed request is annulled', () => {
  assert.deepEqual(['por_pagar', 'pendiente', 'observada', 'realizada', 'anulada'].filter(canAnnul),
    ['por_pagar', 'pendiente', 'observada'])
})

test('S25/S35 any request without a seat offers reopening; a live one never', () => {
  assert.equal(canReopen({ status: 'anulada', annulled_at: '2026-12-11T10:00:00' }), true)
  assert.equal(canReopen({ status: 'anulada' }), true)
  assert.equal(canReopen({ status: 'pendiente', annulled_at: null }), false)
})

test('S25 the confirmation says who, the reason and what happens to the seat, the notice and a payment', () => {
  const summary = annulmentSummary({ name: 'Ana Pérez', group: 'M-01' }, '  Duplicada  ')
  assert.equal(summary.tone, 'destructive')
  assert.deepEqual(summary.rows, [{ label: 'Estudiante', value: 'Ana Pérez' }, { label: 'Grupo', value: 'M-01' }, { label: 'Motivo', value: 'Duplicada' }])
  assert.match(summary.consequence, /libera el cupo/)
  assert.match(summary.consequence, /aviso, sin el motivo/)
  assert.match(summary.consequence, /ticket financiero «Pago sin inscripción»/)
})

test('S25 the history names the annulment', () => {
  assert.equal(eventTitle({ kind: 'annulled', actor_name: 'Rosa', details: null }), 'Rosa · Anuló la solicitud')
})
