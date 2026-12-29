// enrollment-order S15-S17, S20 (staff): «Esperando pago», the days of a window and the change of subjects.
import assert from 'node:assert/strict'
import test from 'node:test'

import { eventTitle, metricTiles } from '../src/lib/reenrollmentBoard.ts'
import {
  addDays, firstPaymentText, observationHint, seatTermView, waitingQueryParams, windowDaysProblem, windowDaysText,
  owedView, subjectChangeBlock, mappingWaitText,
} from '../src/lib/reenrollmentWaiting.ts'
import { canReopen, reopenNotice } from '../src/lib/reenrollmentAnnulment.ts'
import { OBSERVATION_REASONS } from '../src/lib/reenrollmentState.ts'

test('S15 the waiting list sends the window, the search and the page', () => {
  assert.deepEqual(waitingQueryParams(4, '  ', 1), { window_id: 4, page: 1, page_size: 25 })
  assert.deepEqual(waitingQueryParams(4, ' ana ', 2), { window_id: 4, page: 2, page_size: 25, search: 'ana' })
})

test('S16 the term says until when the seat is held, or why it is stopped', () => {
  const today = '2026-12-24'
  assert.deepEqual(seatTermView({ term_ends_on: '2026-12-27', paused_reason: null }, today), { label: 'Reserva hasta el 27/12/2026', variant: 'info' })
  assert.deepEqual(seatTermView({ term_ends_on: today, paused_reason: null }, today), { label: 'Reserva hasta hoy', variant: 'warning' })
  assert.deepEqual(seatTermView({ term_ends_on: '2026-12-23', paused_reason: null }, today),
    { label: 'Plazo vencido el 23/12/2026: espera un corte completo', variant: 'warning' })
  assert.deepEqual(seatTermView({ term_ends_on: null, paused_reason: 'ticket' }, today), { label: 'Plazo detenido: ticket financiero abierto', variant: 'error' })
  assert.deepEqual(seatTermView({ term_ends_on: null, paused_reason: 'documento' }, today), { label: 'Plazo detenido: documento en revisión', variant: 'outline' })
})

test('S15 the first payment shows the amount of the choice', () => {
  assert.equal(firstPaymentText({ amount: 1900, source: 'computed', lines: [] }), '1.900 Bs')
  assert.equal(firstPaymentText(null), '—')
})

test('S16-S17 seat days go from 1 to 30 and payment days from 0 to 60', () => {
  assert.equal(windowDaysProblem('3', '5'), null)
  assert.equal(windowDaysProblem('30', '0'), null)
  for (const seat of ['', '0', '31', '2.5']) assert.equal(windowDaysProblem(seat, '5'), 'Los días de reserva van de 1 a 30.', seat)
  for (const payment of ['', '-1', '61', 'x']) assert.equal(windowDaysProblem('3', payment), 'Los días para pagar van de 0 a 60.', payment)
  assert.equal(addDays('2026-12-30', 5), '2027-01-04')
  assert.equal(windowDaysText('3', '5', '2027-01-20'), 'Cada elección reserva el cupo 3 días. Se puede pagar hasta el 25/01/2027, 5 días después del cierre.')
  assert.equal(windowDaysText('1', '0', ''), 'Cada elección reserva el cupo 1 día. Se puede pagar 0 días después del cierre.')
  assert.equal(windowDaysText('', '5', ''), null)
})

test('S20 «Cambio de materias» is a reason and says it unlocks the choice', () => {
  assert.deepEqual(OBSERVATION_REASONS.filter((r) => r.value === 'cambio_materias').map((r) => r.label), ['Cambio de materias'])
  assert.match(observationHint('cambio_materias'), /desbloquea la elección/)
  assert.equal(observationHint('otro'), null)
})

test('S15-S19 the history names the new events', () => {
  const title = (kind, details = null) => eventTitle({ kind, actor_name: 'X', details })
  assert.equal(title('chosen'), 'X · Eligió grupo y materias')
  assert.equal(title('payment_validated'), 'X · Pago validado: se envió a Registro')
  assert.equal(title('expired', { last_payment_day: '2027-01-08' }), 'X · Se liberó el cupo: no pagó hasta el 08/01/2027')
  assert.equal(title('plan_ticket_opened', { kind: 'cobro_faltante' }), 'X · Abrió un ticket financiero (Falta un cobro)')
  assert.equal(title('plan_ticket_resolved', { kind: 'plan_distinto', via: 'reporte' }), 'X · Cerró un ticket financiero (Plan distinto al elegido)')
})

test('S15 the metrics of the board never add the waiting ones', () => {
  const metrics = { by_status: { pendiente: 1, observada: 0, realizada: 0, anulada: 0 }, pending_unassigned: 1, median_hours_to_handle: null, waiting_payment: 7 }
  assert.ok(!metricTiles(metrics).some((tile) => tile.value === '7'))
})

test('S29 the waiting list says what each student still owes', () => {
  const lines = [{ label: 'Cuota 1 del plan Sin beca', amount: 1650, state: 'paid', source: 'choice' }, { label: 'Cuota 1 de MEDICINAROT', amount: 400, state: 'pending', source: 'report' }]
  assert.deepEqual(owedView({ to_pay: { amount: 400, lines, complete: false }, first_payment: null }),
    { amount: '400 Bs', detail: ['Cuota 1 de MEDICINAROT', 'Ya pagó 1.650 Bs'] })
  assert.deepEqual(owedView({ to_pay: { amount: 0, lines: [], complete: true }, first_payment: null }), { amount: 'Nada', detail: ['Todo pagado, en validación'] })
  assert.deepEqual(owedView({ first_payment: { amount: 1900, source: 'computed', lines: [] } }), { amount: '1.900 Bs', detail: [] })
})

test('S26 «Cambio de materias» is refused, with the reason, when the window is closed', () => {
  assert.equal(subjectChangeBlock('cambio_materias', false), 'La rematrícula está cerrada: el estudiante ya no podría cambiar su elección.')
  assert.equal(subjectChangeBlock('cambio_materias', true), null)
  assert.equal(subjectChangeBlock('cambio_materias', undefined), null)
  assert.equal(subjectChangeBlock('otro', false), null)
})

test('S25/S35 «Reabrir» is offered for every cancelled, annulled or released request; the server decides', () => {
  assert.equal(canReopen({ status: 'anulada', annulled_at: '2027-01-08T10:00:00', released_at: null }), true)
  assert.equal(canReopen({ status: 'anulada', released_at: '2027-01-16T10:00:00' }), true)
  assert.equal(canReopen({ status: 'anulada', annulled_at: null, released_at: null }), true)
  assert.equal(canReopen({ status: 'pendiente', released_at: '2027-01-16T10:00:00' }), false)
  assert.equal(reopenNotice({ released_at: '2027-01-16T10:00:00' }).title, 'Lugar liberado por falta de pago')
  assert.match(reopenNotice({ released_at: '2027-01-16T10:00:00' }).text, /pago.*cupo|cupo.*pago/s)
  assert.equal(reopenNotice({ annulled_at: '2027-01-08T10:00:00' }).title, 'Anulada por Registro')
  const cancelled = reopenNotice({ annulled_at: null, released_at: null })
  assert.equal(cancelled.title, 'Anulada por el estudiante')
  assert.match(cancelled.text, /pago.*utilizable/)
})

test('S33 a term stopped for the mapping says so, and nothing is asked while Registro looks at the payments', () => {
  assert.deepEqual(seatTermView({ term_ends_on: null, paused_reason: 'mapeo' }, '2026-12-24'), { label: 'Plazo detenido: falta el concepto de una plantilla', variant: 'error' })
  const first_payment = { amount: 1900, source: 'computed', lines: [] }
  for (const paused_reason of ['mapeo', 'ticket']) {
    assert.deepEqual(owedView({ to_pay: null, first_payment, paused_reason }), { amount: '—', detail: ['En revisión: no se le pide pagar'] })
  }
  assert.deepEqual(owedView({ to_pay: null, first_payment, paused_reason: 'documento' }), { amount: '1.900 Bs', detail: [] })
  assert.equal(mappingWaitText(0), null)
  assert.equal(mappingWaitText(undefined), null)
  assert.match(mappingWaitText(1), /^1 solicitud pagó y espera/)
  assert.match(mappingWaitText(12), /^12 solicitudes pagaron y esperan/)
})

test('S32 the waiting list never asks for «0 Bs»', () => {
  const lines = [{ label: 'Cuota 1 del plan Sin beca', amount: 1650, state: 'paid', source: 'choice' }]
  assert.deepEqual(owedView({ to_pay: { amount: 0, lines, complete: false }, first_payment: null }), { amount: 'Nada', detail: ['Todo pagado, en validación'] })
})

test('S16 Registro reads «Plazo vencido», and money paid after the term is not «en validación»', () => {
  assert.deepEqual(seatTermView({ term_ends_on: '2026-12-13', paused_reason: null }, '2026-12-14'),
    { label: 'Plazo vencido el 13/12/2026: espera un corte completo', variant: 'warning' })
  assert.deepEqual(owedView({ to_pay: { amount: 0, lines: [], complete: true }, first_payment: null, term_over: true }),
    { amount: 'Nada', detail: ['Pagó después del plazo: Registro lo revisará'] })
})

test('S40 a waiting choice that costs nothing reads «Sin costo», never «0 Bs»', () => {
  const free = { label: 'Cuota 1 del plan Beca Fundador', amount: 0, state: 'paid', source: 'choice' }
  assert.equal(owedView({ to_pay: { amount: 0, lines: [free], complete: true }, first_payment: null }).amount, 'Sin costo')
  assert.equal(owedView({ to_pay: null, first_payment: { amount: 0, source: 'computed', lines: [] } }).amount, 'Sin costo')
})

test('S48 an expired term with money or a ticket reads «Decide Registro»', () => {
  assert.deepEqual(seatTermView({ term_ends_on: null, paused_reason: 'plazo_vencido' }, '2026-12-24'),
    { label: 'Decide Registro: el plazo terminó', variant: 'error' })
  const first_payment = { amount: 1900, source: 'computed', lines: [] }
  assert.deepEqual(owedView({ to_pay: null, first_payment, paused_reason: 'plazo_vencido' }),
    { amount: '—', detail: ['En revisión: no se le pide pagar'] })
})
