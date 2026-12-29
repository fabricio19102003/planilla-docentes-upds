// enrollment-order S5, S24 (staff): the financial tickets list and detail.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import {
  AMOUNT_CHOICES, amountOutcome, PAYMENT_CHOICES, TICKET_KINDS, correctionSummary, paymentLineText, paidLineText, otherOutcome, paymentChoices, asksPayment, paymentOutcome, resolveBlockReason, resolvePayload, lastExtensionDay, emptyFinancialFilters, financialQueryParams, kindHelp, kindLabel, openTicketsLabel, planComparison,
  resolutionText, resolveConsequence, resolveProblem, ticketSource, withFinancialFilter, TERM_CHOICES, refusalWarning, decisionText,
  FINANCIAL_COLUMNS, FINANCIAL_COLUMN_LABELS, counterPressed, financialColumnFilters, financialColumnOf, financialDropAction, ticketAge,
  lapsedDocumentPath, lapsedDocumentText,
} from '../src/lib/financialTickets.ts'

test('S5 every kind reads in Spanish, with what it means', () => {
  assert.deepEqual(TICKET_KINDS.map(kindLabel), [
    'Plan distinto al elegido', 'Falta un cobro', 'Pago fuera de plazo', 'Curso no abierto', 'Pago sin inscripción',
    'Plazo vencido con pago o ticket', 'Ajuste por cambio', 'Documento vencido con pago',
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

test('S5/S28 closing says its consequence for each kind and process', () => {
  const ticket = (kind, type = 'rematricula') => ({ kind, source: { type, id: 1 } })
  // S47: closing a plan ticket promises only what happens.
  for (const kind of ['plan_distinto', 'cobro_faltante']) {
    assert.match(resolveConsequence(ticket(kind)), /diferencia queda aceptada.*sigue debiendo lo que muestra su pantalla/)
    assert.doesNotMatch(resolveConsequence(ticket(kind)), /suscripción actual/)
  }
  assert.match(resolveConsequence(ticket('plazo_vencido')), /sigue reservado.*hasta que decidas/)
  for (const kind of ['pago_fuera_de_plazo', 'curso_no_abierto', 'pago_sin_inscripcion']) {
    for (const type of ['rematricula', 'intensivo']) {
      assert.match(resolveConsequence(ticket(kind, type)), /devolución o el traslado.*todavía sirve/)
      assert.doesNotMatch(resolveConsequence(ticket(kind, type)), /se envía a Registro/)
    }
  }
  const [usable, refused] = PAYMENT_CHOICES
  assert.match(usable.consequence, /sin pagar de nuevo.*reabrir la solicitud/)
  assert.match(refused.consequence, /no podrá inscribirse con este pago.*paga de nuevo.*otro ticket/)
})

test('closing an amount adjustment says the receipt follows a new amount', () => {
  const text = resolveConsequence({ kind: 'ajuste_por_cambio', source: { type: 'rematricula', id: 1 } })
  assert.match(text, /horario no cambia.*monto nuevo.*comprobante/)
  assert.doesNotMatch(text, /No cambia el horario ni el comprobante/)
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

test('S25/S30 money of a re-enrollment without effect reads as such, not as a course', () => {
  const help = kindHelp('pago_sin_inscripcion', { type: 'rematricula', id: 12 })
  assert.match(help, /rematrícula sin efecto.*anulada.*lugar liberado.*documento sin aprobar/)
  assert.doesNotMatch(help, /curso/)
  assert.match(kindHelp('pago_sin_inscripcion', { type: 'intensivo', id: 9 }), /curso intensivo.*documento no está aprobado/)
})

test('S28 closing a money ticket asks what happens to the payment; the other kinds do not', () => {
  const money = ['pago_fuera_de_plazo', 'pago_sin_inscripcion', 'curso_no_abierto']
  for (const kind of TICKET_KINDS) assert.equal(asksPayment(kind), money.includes(kind), kind)
  assert.deepEqual(PAYMENT_CHOICES.map((item) => [item.value, item.label]), [
    ['usable', 'El estudiante puede usar este pago para inscribirse'],
    ['not_usable', 'El pago ya no sirve para inscribirse, por ejemplo porque se devolvió'],
  ])
  for (const item of PAYMENT_CHOICES) assert.ok(item.consequence.length > 30)
})

test('S28 the choice is required for money tickets and only sent for them', () => {
  assert.equal(resolveBlockReason('pago_sin_inscripcion', 'Devuelto', null), 'Elige qué pasa con el pago.')
  assert.equal(resolveBlockReason('pago_sin_inscripcion', 'no', 'usable'), 'El motivo debe tener entre 5 y 500 caracteres.')
  assert.equal(resolveBlockReason('pago_sin_inscripcion', 'Devuelto', 'usable'), null)
  assert.equal(resolveBlockReason('plan_distinto', 'Aceptado', null), null)
  assert.deepEqual(resolvePayload('curso_no_abierto', '  Devuelto  ', 'not_usable'), { reason: 'Devuelto', payment: 'not_usable' })
  assert.deepEqual(resolvePayload('plan_distinto', 'Aceptado', 'usable'), { reason: 'Aceptado' })
})

test('S28 the outcome is told afterwards', () => {
  assert.equal(paymentOutcome('usable'), 'El pago quedó disponible para inscribirse')
  assert.equal(paymentOutcome('not_usable'), 'El pago ya no sirve para inscribirse')
  assert.equal(paymentOutcome(null), null)
  assert.equal(paymentOutcome(undefined), null)
})

test('S22 a course plantilla is named as a course, not as a concept charged', () => {
  const view = planComparison({ expected: [], assigned: [{ concept: 'intensivo', plantilla: 'VERANO', amount: 1650, cuotas: 1 }] })
  assert.deepEqual(view.assigned, ['«VERANO» cobra un curso intensivo: 1.650 Bs × 1 cuota'])
})

test('S34 «not usable» covers only what was paid: the other outcome is offered as a correction', () => {
  assert.equal(otherOutcome('usable'), 'not_usable')
  assert.equal(otherOutcome('not_usable'), 'usable')
  const summary = correctionSummary({ kind: 'pago_sin_inscripcion', payment: 'not_usable' }, '  No se devolvió  ')
  assert.deepEqual([summary.title, summary.confirmLabel], ['Corregir el resultado del pago', 'Corregir resultado'])
  assert.deepEqual(summary.rows.map((row) => [row.label, row.value]), [
    ['Antes', 'El pago ya no sirve para inscribirse'], ['Ahora', 'El pago quedó disponible para inscribirse'], ['Motivo', 'No se devolvió'],
  ])
  assert.match(summary.consequence, /sin pagar de nuevo/)
  const refused = correctionSummary({ kind: 'pago_sin_inscripcion', payment: 'usable' }, 'Se devolvió')
  assert.match(refused.consequence, /no podrá inscribirse con este pago/)
  assert.equal(refused.tone, 'destructive')
})

test('S35 a usable payment of a course that did not open does not promise to reopen it', () => {
  const [usable] = paymentChoices('curso_no_abierto')
  assert.match(usable.consequence, /no se puede reabrir/)
  assert.doesNotMatch(usable.consequence, /puedes reabrir/)
  assert.match(paymentChoices('pago_sin_inscripcion')[0].consequence, /puedes reabrir la solicitud/)
})

test('S48 an expired term offers two options, neither chosen, each with its consequence', () => {
  assert.deepEqual(TERM_CHOICES.map(({ value, label }) => [value, label]), [['release', 'Liberar el lugar'], ['extend', 'Dar más plazo']])
  assert.match(TERM_CHOICES[0].consequence, /pierde su lugar/)
  assert.match(TERM_CHOICES[1].consequence, /pagos hechos hasta ese día/)
  const term = (over = {}) => ({ decision: null, lastDay: '', money: true, today: '2026-12-15', ...over })
  const block = (over, payment = null) => resolveBlockReason('plazo_vencido', 'Visto con Finanzas', payment, term(over))
  assert.equal(block({}), 'Elige si liberas el lugar o das más plazo.')
  assert.equal(block({ decision: 'extend' }), 'Indica hasta qué día puede pagar, desde hoy en adelante.')
  assert.equal(block({ decision: 'extend', lastDay: '2026-12-14' }), 'Indica hasta qué día puede pagar, desde hoy en adelante.')
  assert.equal(block({ decision: 'extend', lastDay: '2026-12-15' }), null)
  assert.equal(block({ decision: 'release' }), 'Elige qué pasa con el pago.')
  assert.equal(block({ decision: 'release' }, 'usable'), null)
  assert.equal(block({ decision: 'release', money: false }), null)
  assert.deepEqual(resolvePayload('plazo_vencido', ' Visto ', 'usable', term({ decision: 'extend', lastDay: '2026-12-20' })),
    { reason: 'Visto', decision: 'extend', last_day: '2026-12-20' })
  assert.deepEqual(resolvePayload('plazo_vencido', 'Visto', 'usable', term({ decision: 'release' })),
    { reason: 'Visto', decision: 'release', payment: 'usable' })
  assert.deepEqual(resolvePayload('plazo_vencido', 'Visto', 'usable', term({ decision: 'release', money: false })),
    { reason: 'Visto', decision: 'release' })
  assert.equal(decisionText({ decision: 'release', extended_until: null }), 'Registro liberó el lugar')
  assert.equal(decisionText({ decision: 'extend', extended_until: '2026-12-28' }), 'Registro dio plazo hasta el 28/12/2026')
  assert.equal(decisionText({ decision: null, extended_until: null }), null)
})

test('S45 the dialog says first when refusing the money annuls a live request', () => {
  assert.match(refusalWarning({ not_usable_annuls: true }, 'not_usable'), /se anula su solicitud.*pierde su lugar/)
  assert.equal(refusalWarning({ not_usable_annuls: true }, 'usable'), null)
  assert.equal(refusalWarning({ not_usable_annuls: false }, 'not_usable'), null)
  const summary = correctionSummary({ kind: 'pago_sin_inscripcion', payment: 'usable', not_usable_annuls: true }, 'Se devolvió')
  assert.match(summary.consequence, /se anula su solicitud/)
})

test('S49 closing about money sends back the mark of the payments the sheet showed', () => {
  assert.deepEqual(resolvePayload('pago_sin_inscripcion', 'Devuelto', 'not_usable', undefined, 'abc'), { reason: 'Devuelto', payment: 'not_usable', seen: 'abc' })
  const term = (decision, money = true) => ({ decision, lastDay: '2026-12-20', money, today: '2026-12-15' })
  assert.deepEqual(resolvePayload('plazo_vencido', 'Visto', 'usable', term('release'), 'abc'), { reason: 'Visto', decision: 'release', payment: 'usable', seen: 'abc' })
  // A release with no money on screen is also refused if money arrived meanwhile.
  assert.deepEqual(resolvePayload('plazo_vencido', 'Visto', null, term('release', false), 'abc'), { reason: 'Visto', decision: 'release', seen: 'abc' })
  assert.deepEqual(resolvePayload('plazo_vencido', 'Visto', null, term('extend'), 'abc'), { reason: 'Visto', decision: 'extend', last_day: '2026-12-20' })
  // A plan ticket accepts the difference on screen, so it sends the mark too.
  for (const kind of ['plan_distinto', 'cobro_faltante']) {
    assert.deepEqual(resolvePayload(kind, 'Aceptado', null, undefined, 'abc'), { reason: 'Aceptado', seen: 'abc' })
  }
})

test('S51 more time is at most 60 days from today', () => {
  const block = (lastDay) => resolveBlockReason('plazo_vencido', 'Visto con Finanzas', null, { decision: 'extend', lastDay, money: false, today: '2026-12-15' })
  assert.equal(lastExtensionDay('2026-12-15'), '2027-02-13')
  assert.equal(block('2027-02-13'), null)
  assert.equal(block('2027-02-14'), 'Puedes dar plazo hasta 60 días desde hoy.')
})

// T19 S52: the board of financial tickets.
const someone = { id: 2, full_name: 'Rosa Registro' }

test('S52 the column comes from the status and the assignee', () => {
  assert.deepEqual(FINANCIAL_COLUMNS.map((column) => FINANCIAL_COLUMN_LABELS[column]), ['Por atender', 'En atención', 'Resuelto'])
  assert.equal(financialColumnOf({ status: 'abierto', assignee: null }), 'por_atender')
  assert.equal(financialColumnOf({ status: 'abierto', assignee: someone }), 'en_atencion')
  assert.equal(financialColumnOf({ status: 'resuelto', assignee: null }), 'resuelto')
})

test('S52 each column asks the server for its own page; the status filter of the table does not apply', () => {
  const filters = { ...emptyFinancialFilters(), status: 'resuelto', kind: 'cobro_faltante', search: 'ana', page: 4 }
  const of = (column, assignee) => financialColumnFilters(column, { ...filters, assignee })
  assert.deepEqual(of('por_atender', ''), { ...filters, status: 'abierto', assignee: 'none', page: 1 })
  assert.deepEqual(of('en_atencion', ''), { ...filters, status: 'abierto', assignee: 'any', page: 1 })
  assert.deepEqual(of('resuelto', ''), { ...filters, status: 'resuelto', assignee: '', page: 1 })
  // the assignee filter can leave a column with nothing to ask for
  assert.equal(of('por_atender', 'me'), null)
  assert.equal(of('por_atender', '2'), null)
  assert.equal(of('en_atencion', 'none'), null)
  assert.equal(of('en_atencion', 'me').assignee, 'me')
  assert.equal(of('por_atender', 'none').assignee, 'none')
  assert.equal(of('resuelto', 'none').assignee, 'none')
})

test('S52 a drop takes, frees or opens to close, and never leaves «Resuelto»', () => {
  assert.deepEqual(financialDropAction('por_atender', 'en_atencion'), { kind: 'take' })
  assert.deepEqual(financialDropAction('en_atencion', 'por_atender'), { kind: 'free' })
  for (const from of ['por_atender', 'en_atencion']) assert.deepEqual(financialDropAction(from, 'resuelto'), { kind: 'close' })
  for (const column of FINANCIAL_COLUMNS) assert.deepEqual(financialDropAction(column, column), { kind: 'none' })
  for (const to of ['por_atender', 'en_atencion']) {
    const action = financialDropAction('resuelto', to)
    assert.equal(action.kind, 'refuse')
    assert.match(action.reason, /ya está resuelto/)
  }
})

test('S52 the card says how old the ticket is, by calendar days in Bolivia', () => {
  assert.equal(ticketAge('2027-01-15T14:00:00', '2027-01-15'), 'Hoy')
  assert.equal(ticketAge('2027-01-14T14:00:00', '2027-01-15'), 'Hace 1 día')
  assert.equal(ticketAge('2027-01-03T14:00:00', '2027-01-15'), 'Hace 12 días')
  // 02:00 UTC is still the day before in Bolivia; a clock behind the server never reads negative
  assert.equal(ticketAge('2027-01-15T02:00:00', '2027-01-15'), 'Hace 1 día')
  assert.equal(ticketAge('2027-01-16T14:00:00', '2027-01-15'), 'Hoy')
})

test('S52 on the board no counter stands for the status filter it ignores', () => {
  const chip = { status: 'abierto', kind: '', assignee: 'none' }
  const filters = { ...emptyFinancialFilters(), status: 'resuelto', assignee: 'none' }
  assert.equal(counterPressed(chip, filters, 'board'), true)
  assert.equal(counterPressed(chip, filters, 'table'), false)
  assert.equal(counterPressed({ status: 'resuelto', kind: '', assignee: '' }, emptyFinancialFilters(), 'board'), false)
})

test('C10 an adjustment for a change needs the amount that applies, with no default, and only it sends one', () => {
  assert.equal(kindLabel('ajuste_por_cambio'), 'Ajuste por cambio')
  assert.deepEqual(AMOUNT_CHOICES.map((choice) => [choice.value, choice.label]), [['nuevo', 'Se aplica el monto nuevo'], ['anterior', 'Se mantiene el monto anterior']])
  for (const choice of AMOUNT_CHOICES) assert.ok(choice.consequence.length > 20, choice.value)
  assert.equal(asksPayment('ajuste_por_cambio'), false)
  assert.equal(resolveBlockReason('ajuste_por_cambio', 'Visto con Finanzas', null), 'Elige qué monto vale.')
  assert.equal(resolveBlockReason('ajuste_por_cambio', 'Visto con Finanzas', null, undefined, 'anterior'), null)
  assert.deepEqual(resolvePayload('ajuste_por_cambio', ' Visto con Finanzas ', null, undefined, 'mark', 'nuevo'), { reason: 'Visto con Finanzas', amount: 'nuevo' })
  assert.deepEqual(resolvePayload('pago_fuera_de_plazo', 'Visto con Finanzas', 'usable', undefined, 'mark', 'nuevo'), { reason: 'Visto con Finanzas', payment: 'usable', seen: 'mark' })
  assert.match(resolveConsequence({ kind: 'ajuste_por_cambio' }), /El horario no cambia/)
  assert.equal(amountOutcome('anterior'), 'Se mantiene el monto anterior')
  assert.equal(amountOutcome(null), null)
})

test('S55 a payment in «Otro cobro» is shown as such in the expired term', () => {
  const line = { plantilla: 'MED SEGURO', installment: 1, amount: 80, paid_on: '2026-12-10' }
  assert.equal(paymentLineText({ ...line, other: true }), '«MED SEGURO»: 80 Bs el 10/12/2026 · Otro cobro')
  assert.equal(paymentLineText(line), '«MED SEGURO»: 80 Bs el 10/12/2026')
})

test('taking a ticket says who the screen showed; choosing somebody on purpose does not', async () => {
  const { assigneeBody } = await import('../src/lib/reenrollmentBoard.ts')
  assert.deepEqual(assigneeBody({ userId: 3, expectedUserId: null }), { user_id: 3, expected_user_id: null })
  assert.deepEqual(assigneeBody({ userId: 3, expectedUserId: 5 }), { user_id: 3, expected_user_id: 5 })
  assert.deepEqual(assigneeBody({ userId: null }), { user_id: null })
})

test('closing says what stays to be done, and follows the decision on an expired term', () => {
  assert.match(resolveConsequence({ kind: 'cobro_faltante' }), /Cerrar no carga el cobro: Finanzas todavía debe cargarlo en el portal de pagos\./)
  assert.doesNotMatch(resolveConsequence({ kind: 'plan_distinto' }), /Finanzas todavía debe/)
  assert.equal(resolveConsequence({ kind: 'plazo_vencido' }), 'El lugar sigue reservado y el plazo detenido hasta que decidas.')
  assert.equal(resolveConsequence({ kind: 'plazo_vencido' }, 'release'), 'Al cerrarlo se libera su lugar y se le avisa.')
  assert.equal(resolveConsequence({ kind: 'plazo_vencido' }, 'extend'), 'Al cerrarlo conserva su lugar y puede pagar hasta el día que elijas.')
})

test('a payment closed as no longer usable says so next to what is still missing', () => {
  const line = { plantilla: 'MED CARNET', installment: 1, amount: 250, paid_on: '2026-12-10' }
  assert.equal(paidLineText(line, 'not_usable'), '«MED CARNET»: 250 Bs el 10/12/2026 · ya no sirve')
  assert.equal(paidLineText(line, 'usable'), paymentLineText(line))
  assert.equal(paidLineText(line, null), paymentLineText(line))
  assert.equal(paidLineText({ ...line, other: true }, 'not_usable'), paymentLineText({ ...line, other: true }))
})

// ── A lapsed document with a payment (enrollment-changes C18) ────────────────

test('a lapsed document ticket is named, closes without deciding about money and links to its review', () => {
  assert.equal(kindLabel('documento_vencido'), 'Documento vencido con pago')
  assert.equal(asksPayment('documento_vencido'), false)
  assert.deepEqual(resolvePayload('documento_vencido', ' Hablamos ', null, undefined, 'mark'), { reason: 'Hablamos' })
  assert.match(resolveConsequence({ kind: 'documento_vencido' }), /no libera su lugar ni decide sobre su dinero/)
  assert.equal(resolutionText({ resolved_via: 'documento' }), 'Se cerró solo: el documento nuevo deja seguir la solicitud')
  const lapsed = { label: 'Cédula de identidad', expires_on: '2026-12-12', student_id: 7, status: 'vencido', submission_id: 31 }
  assert.equal(lapsedDocumentText(lapsed), 'Cédula de identidad · venció el 12/12/2026')
  assert.equal(lapsedDocumentPath(lapsed, '123', '2026-12-28'), '/migration-documents?status=vencido&search=123&submission=31')
  assert.equal(lapsedDocumentPath({ ...lapsed, submission_id: null }, '123', '2026-12-28'), null)
})
