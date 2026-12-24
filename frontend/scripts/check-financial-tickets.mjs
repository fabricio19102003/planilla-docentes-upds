// enrollment-order S5, S24 (staff): the financial tickets list and detail.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import {
  TICKET_KINDS, emptyFinancialFilters, financialQueryParams, kindHelp, kindLabel, openTicketsLabel, planComparison,
  resolutionText, resolveConsequence, resolveProblem, ticketSource, withFinancialFilter,
} from '../src/lib/financialTickets.ts'

test('S5 every kind reads in Spanish, with what it means', () => {
  assert.deepEqual(TICKET_KINDS.map(kindLabel), [
    'Plan distinto al elegido', 'Falta un cobro', 'Pago fuera de plazo', 'Curso no abierto', 'Pago sin inscripción',
  ])
  for (const kind of TICKET_KINDS) assert.ok(kindHelp(kind).length > 20, kind)
  assert.equal(kindLabel('otro_tipo'), 'otro tipo')
})

test('S5 the list opens on the open tickets and sends only what is filtered', () => {
  assert.deepEqual(financialQueryParams(emptyFinancialFilters()), { status: 'abierto', page: 1, page_size: 25 })
  assert.deepEqual(financialQueryParams({ status: '', kind: 'cobro_faltante', source: 'intensivo', assignee: 'me', search: '  123 ', page: 3 }),
    { kind: 'cobro_faltante', source: 'intensivo', assignee: 'me', search: '123', page: 3, page_size: 25 })
  assert.equal(withFinancialFilter({ ...emptyFinancialFilters(), page: 4 }, { search: 'a' }).page, 1)
  assert.equal(withFinancialFilter(emptyFinancialFilters(), { page: 2 }).page, 2)
})

test('S5 the source names the process and links to it when there is something to open', () => {
  assert.deepEqual(ticketSource({ source: { type: 'rematricula', id: 12 }, term_code: 'I/2027' }),
    { label: 'Rematrícula I/2027', to: '/reenrollment?request=12', action: 'Ver solicitud' })
  assert.deepEqual(ticketSource({ source: { type: 'intensivo', id: 9 }, term_code: 'VER/2027' }),
    { label: 'Curso intensivo VER/2027', to: '/intensive-courses?enrollment=9', action: 'Ver inscripción' })
  assert.deepEqual(ticketSource({ source: { type: 'intensivo', id: 9, course_id: 7 }, term_code: 'VER/2027' }),
    { label: 'Curso intensivo VER/2027', to: '/intensive-courses?enrollment=9', action: 'Ver inscripción' })
  // S24: paid without ever requesting the course, so there is only the course to open.
  assert.deepEqual(ticketSource({ source: { type: 'intensivo', id: null, course_id: 7 }, term_code: 'VER/2027' }),
    { label: 'Curso intensivo VER/2027', to: '/intensive-courses?course=7', action: 'Ver curso' })
  assert.deepEqual(ticketSource({ source: { type: 'intensivo', id: null }, term_code: 'VER/2027' }),
    { label: 'Curso intensivo VER/2027', to: null, action: null })
  assert.deepEqual(ticketSource({ source: null, term_code: null }), { label: 'Sin solicitud asociada', to: null, action: null })
})

const expected = [
  { concept: 'sin_beca', label: 'Sin beca', amount: 1650, cuotas: 5 },
  { concept: 'carnet_universitario', label: 'Carnet universitario', amount: 250, cuotas: 1 },
]

test('S5 expected against assigned is told in plain words', () => {
  const view = planComparison({ expected, assigned: [
    { concept: 'beca_desafio', plantilla: 'MED Beca DESAFIO', amount: 1320, cuotas: 5 },
    { concept: null, plantilla: 'MEDICINA X', amount: 90, cuotas: 1 },
  ] })
  assert.deepEqual(view.expected, ['Sin beca: 1.650 Bs × 5 cuotas', 'Carnet universitario: 250 Bs × 1 cuota'])
  assert.deepEqual(view.assigned, ['«MED Beca DESAFIO» cobra Beca Desafío: 1.320 Bs × 5 cuotas', '«MEDICINA X» no tiene concepto asignado: 90 Bs × 1 cuota'])
  assert.deepEqual(view.summary, [
    'Está suscrito a un plan que no eligió: Beca Desafío.',
    'No tiene ninguna plantilla de: Sin beca y Carnet universitario.',
  ])
})

test('S5 a matching subscription has no difference to tell and an empty one says so', () => {
  assert.deepEqual(planComparison({ expected, assigned: [
    { concept: 'sin_beca', plantilla: 'A', amount: 1650, cuotas: 5 }, { concept: 'carnet_universitario', plantilla: 'B', amount: 250, cuotas: 1 },
    { concept: 'rotacion', plantilla: 'C', amount: 400, cuotas: 1 },
  ] }).summary, [])
  assert.deepEqual(planComparison({ expected: [], assigned: [] }), { expected: [], assigned: [], summary: [] })
})

test('S5 the reason to close has 5 to 500 characters', () => {
  assert.equal(resolveProblem('    abcd '), 'El motivo debe tener entre 5 y 500 caracteres.')
  assert.equal(resolveProblem('abcde'), null)
  assert.equal(resolveProblem('a'.repeat(501)), 'El motivo debe tener entre 5 y 500 caracteres.')
})

test('S5 closing says its consequence for each kind and process', () => {
  const ticket = (kind, type = 'rematricula') => ({ kind, source: { type, id: 1 } })
  assert.match(resolveConsequence(ticket('plan_distinto')), /se envía a Registro/)
  assert.match(resolveConsequence(ticket('cobro_faltante')), /se envía a Registro/)
  assert.match(resolveConsequence(ticket('pago_fuera_de_plazo')), /no recupera el cupo/)
  assert.match(resolveConsequence(ticket('pago_fuera_de_plazo', 'intensivo')), /no lo inscribe/)
  assert.match(resolveConsequence(ticket('curso_no_abierto', 'intensivo')), /devolución/)
  assert.match(resolveConsequence(ticket('pago_sin_inscripcion', 'intensivo')), /devolución/)
  assert.match(resolveConsequence(ticket('pago_sin_inscripcion', 'intensivo')), /ya no podrá usar ese pago para volver a inscribirse/)
  assert.doesNotMatch(resolveConsequence(ticket('curso_no_abierto', 'intensivo')), /volver a inscribirse/)
})

test('S5 a closed ticket says how it was closed', () => {
  assert.equal(resolutionText({ resolved_via: 'reporte' }), 'Se cerró solo: el reporte de pagos ya coincide')
  assert.equal(resolutionText({ resolved_via: 'registro' }), 'Lo cerró Registro')
  assert.equal(resolutionText({ resolved_via: 'eleccion' }), 'Se cerró solo: ya no aplica porque la elección o la inscripción cambió')
  assert.equal(resolutionText({ resolved_via: null }), null)
  assert.equal(openTicketsLabel(0), 'No hay tickets abiertos')
  assert.equal(openTicketsLabel(1), '1 ticket financiero abierto')
  assert.equal(openTicketsLabel(12), '12 tickets financieros abiertos')
})

test('an expired admin session on /financial-tickets returns to it after login', () => {
  const client = readFileSync(new URL('../src/api/client.ts', import.meta.url), 'utf8')
  const roots = client.match(/const adminRoots = new Set\(\[([\s\S]*?)\]\)/)?.[1] ?? ''
  assert.match(roots, /'financial-tickets'/)
})

test('S19 an open financial ticket blocks completing, in the words of the server, and is one link away', async () => {
  const { financialTicketPath, openTicketBlockReason } = await import('../src/lib/financialTickets.ts')
  assert.equal(openTicketBlockReason({ id: 7, kind: 'plan_distinto' }), 'No se puede completar: hay un ticket financiero abierto')
  assert.equal(openTicketBlockReason(null), null)
  assert.equal(openTicketBlockReason(undefined), null)
  assert.equal(financialTicketPath(7), '/financial-tickets?ticket=7')
})

test('S25 money of an annulled re-enrollment reads as such, not as a course', () => {
  const source = { type: 'rematricula', id: 12 }
  const help = kindHelp('pago_sin_inscripcion', source)
  assert.match(help, /rematrícula anulada/)
  assert.doesNotMatch(help, /curso/)
  const consequence = resolveConsequence({ kind: 'pago_sin_inscripcion', source })
  assert.match(consequence, /ya no podrá volver a elegir con ese pago/)
  assert.match(consequence, /reabrirla/)
  assert.doesNotMatch(consequence, /inscribirse/)
  assert.match(kindHelp('pago_sin_inscripcion', { type: 'intensivo', id: 9 }), /curso intensivo/)
})
