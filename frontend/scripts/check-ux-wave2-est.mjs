// UX wave 2, students and enrollment (S3, S5): pure logic of the inbox sort, bulk assignment, student list and portal copy.
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  BULK_MAX, ariaSort, bulkBlockReason, bulkSummary, effectiveSort, failedIds, nextSort, selectionLabel, toggleIds,
} from '../src/lib/reenrollmentBulk.ts'
import { exportPath, inboxQueryParams } from '../src/lib/reenrollmentState.ts'

const base = { status: '', semester: '', search: '', foreign: 'all', page: 1 }

// ── EST A-2 · sort ────────────────────────────────────────────────────────────────────────────

test('A-2 without a sort the inbox keeps the server default and sends no sort params', () => {
  const params = inboxQueryParams(base)
  assert.equal('sort' in params, false)
  assert.equal('dir' in params, false)
  assert.deepEqual(effectiveSort(base), { sort: 'submitted', dir: 'asc' })
})

test('A-2 a sort travels with its direction (ascending when none is given)', () => {
  assert.deepEqual(
    { sort: inboxQueryParams({ ...base, sort: 'payment', dir: 'desc' }).sort, dir: inboxQueryParams({ ...base, sort: 'payment', dir: 'desc' }).dir },
    { sort: 'payment', dir: 'desc' },
  )
  assert.equal(inboxQueryParams({ ...base, sort: 'semester' }).dir, 'asc')
})

test('A-2 the Excel export never carries the table sort', () => {
  const path = exportPath(3, { ...base, sort: 'semester', dir: 'desc', status: 'pendiente' })
  assert.match(path, /status=pendiente/)
  assert.doesNotMatch(path, /sort=|dir=/)
})

test('A-2 clicking a heading sorts ascending first and flips on the second click; the default is «Enviada» ascending', () => {
  assert.deepEqual(nextSort(base, 'semester'), { sort: 'semester', dir: 'asc' })
  assert.deepEqual(nextSort({ sort: 'semester', dir: 'asc' }, 'semester'), { sort: 'semester', dir: 'desc' })
  assert.deepEqual(nextSort({ sort: 'semester', dir: 'desc' }, 'semester'), { sort: 'semester', dir: 'asc' })
  assert.deepEqual(nextSort(base, 'submitted'), { sort: 'submitted', dir: 'desc' })
  assert.deepEqual(nextSort({ sort: 'payment', dir: 'desc' }, 'student'), { sort: 'student', dir: 'asc' })
})

test('A-2 aria-sort reports the column in force and none for the others', () => {
  assert.equal(ariaSort(base, 'submitted'), 'ascending')
  assert.equal(ariaSort(base, 'semester'), 'none')
  assert.equal(ariaSort({ sort: 'payment', dir: 'desc' }, 'payment'), 'descending')
  assert.equal(ariaSort({ sort: 'payment', dir: 'desc' }, 'submitted'), 'none')
})

// ── EST A-2 · bulk selection ──────────────────────────────────────────────────────────────────

test('A-2 the selection toggles ids without mutating the previous one', () => {
  const first = new Set([1, 2])
  const added = toggleIds(first, [2, 3], true)
  const removed = toggleIds(added, [1, 3], false)
  assert.deepEqual([...first], [1, 2])
  assert.deepEqual([...added].sort(), [1, 2, 3])
  assert.deepEqual([...removed], [2])
})

test('A-2 the selection label and the 100-request limit', () => {
  assert.equal(selectionLabel(1), '1 solicitud seleccionada')
  assert.equal(selectionLabel(3), '3 solicitudes seleccionadas')
  assert.equal(BULK_MAX, 100)
  assert.equal(bulkBlockReason(100), null)
  assert.equal(bulkBlockReason(103), 'Selecciona hasta 100 solicitudes por vez; quita 3 de la selección.')
})

const ana = { id: 7, full_name: 'Ana Pérez' }
const result = (over) => ({ assignee: ana, assigned: 0, unchanged: 0, failed: 0, results: [], ...over })

test('A-2 the bulk summary says what was taken, handed over, freed, left as it was and what failed', () => {
  assert.equal(bulkSummary(result({ assigned: 3 }), 1), 'Asignaste 3 solicitudes a Ana Pérez.')
  assert.equal(bulkSummary(result({ assigned: 1 }), 7), 'Tomaste 1 solicitud.')
  assert.equal(bulkSummary(result({ assignee: null, assigned: 2 }), 7), 'Quitaste el responsable de 2 solicitudes.')
  assert.equal(bulkSummary(result({ assigned: 2, unchanged: 1 }), 1), 'Asignaste 2 solicitudes a Ana Pérez. 1 ya estaba así.')
  assert.equal(bulkSummary(result({ unchanged: 2 }), 1), '2 ya estaban así.')
  const failing = result({ assigned: 1, failed: 1, results: [{ id: 41, status: 'assigned', detail: null }, { id: 9, status: 'not_found', detail: 'Solicitud de rematrícula no encontrada' }] })
  assert.equal(bulkSummary(failing, 1), 'Asignaste 1 solicitud a Ana Pérez. No se pudo: #9 (Solicitud de rematrícula no encontrada).')
  assert.deepEqual(failedIds(failing), [9])
  assert.equal(bulkSummary(result({}), 1), 'No hubo cambios.')
})

// ── EST M-4 · the observation «Otro» ──────────────────────────────────────────────────────────

import { enablementSteps, nextAction } from '../src/components/student/reenrollment/reenrollment-view.ts'
import { requestNotice } from '../src/components/student/home/home-state.ts'
import { homeHero } from '../src/lib/studentHomeState.ts'

const observedRequest = (over) => ({ id: 41, status: 'observada', handled_at: null, term_code: 'I/2027', observation_reason: 'otro', observation_label: 'Otro', observation_message: 'Falta tu firma.', ...over })

test('M-4 the reenrollment page leads with the message when the reason is «Otro» and keeps the old wording for the other reasons', () => {
  const open = { is_open: true }
  const other = nextAction({ window: open, request: observedRequest() })
  assert.deepEqual([other.title, other.lead], ['Registro tiene una observación para ti.', 'Falta tu firma.'])
  assert.doesNotMatch(`${other.title}${other.body}`, /Otro/)
  const closed = nextAction({ window: { is_open: false }, request: observedRequest() })
  assert.equal(closed.body, 'La rematrícula ya no está abierta: acércate a Registro para resolverlo.')
  // No message to lead with: the headline and the guidance still stand.
  assert.equal(nextAction({ window: open, request: observedRequest({ observation_message: null }) }).lead, undefined)
  const pay = nextAction({ window: open, request: observedRequest({ observation_reason: 'pago_pendiente', observation_label: 'Pago pendiente' }) })
  assert.equal(pay.title, 'Registro observó tu solicitud: Pago pendiente.')
  assert.equal('lead' in pay, false)
})

test('M-4 the home notice, the hero lead and the tracker do not repeat the word «Otro»', () => {
  assert.equal(requestNotice(observedRequest(), null).title, 'Registro tiene una observación para ti')
  assert.equal(requestNotice(observedRequest({ observation_reason: 'pago_pendiente', observation_label: 'Pago pendiente' }), null).title, 'Tu solicitud de rematrícula tiene una observación: Pago pendiente')
  const input = (request) => ({ window: { is_open: true, term_code: 'I/2027', ends_on: '2027-01-25' }, request, gates: { is_foreign: false, migration_regularizado: null }, payment: { status: 'al_dia', reasons: [] } })
  assert.doesNotMatch(homeHero(input(observedRequest())).lead, /Otro/)
  assert.match(homeHero(input(observedRequest({ observation_reason: 'pago_pendiente', observation_label: 'Pago pendiente' }))).lead, /Pago pendiente/)
  const step = (request) => enablementSteps({ window: { is_open: true }, request, gates: { is_foreign: false, migration_regularizado: null }, payment: { status: 'al_dia', reasons: [] } }).steps.at(-1).text
  assert.equal(step(observedRequest()), 'Falta tu firma.')
  assert.equal(step(observedRequest({ observation_reason: 'pago_pendiente', observation_label: 'Pago pendiente' })), 'Pago pendiente: Falta tu firma.')
})
