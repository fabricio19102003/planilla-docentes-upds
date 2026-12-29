// Changes after a completed re-enrollment (enrollment-changes C1-C13): the pure rules of the student, Registro and QR screens.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import { es } from '../src/i18n/student/es.ts'
import { ptBR } from '../src/i18n/student/pt-BR.ts'
import { loadStudentDictionary, makeTranslator } from '../src/i18n/student/core.ts'
import {
  changeBody, draftProblem, emptyDraft, groupMoves, groupPickBlock, paidRetakes, pendingChange, removedSubjects, targetsOf,
} from '../src/lib/enrollmentChanges.ts'
import {
  changeColumns, changeDropAction, changeEventTitle, changeLines, changeQueryParams, completeChangeSummary, createChangeBlock, emptyChangeFilters,
  staffStillPaid, windowDeadlines,
} from '../src/lib/enrollmentChangeStaff.ts'
import {
  amountNote, cancelChangeSummary, changeActions, changeResult, changeSummary, draftSummary, problemText, stillPaidNote,
} from '../src/components/student/reenrollment/change-view.ts'
import { verificationView } from '../src/pages/public/receipt-verification-view.ts'
import { notificationKind } from '../src/lib/studentNotifications.ts'
import { reenrollmentRefetchInterval } from '../src/lib/studentSteps.ts'
import { changeIdFromParams, changePath, withoutChangeParam } from '../src/lib/reenrollmentRequestLink.ts'

await loadStudentDictionary('pt-BR')
const t = makeTranslator('es')
const today = '2027-02-10'

const group = (id, code, over = {}) => ({ id, code, shift: 'M', places: 5, clashes: [], ...over })
const options = {
  main: { current: { id: 11, code: 'M-01', shift: 'M' }, groups: [group(11, 'M-01'), group(21, 'T-01', { shift: 'T' }), group(31, 'N-01', { places: 0 }), group(41, 'M-02', { clashes: ['Choca con Lingüística (lunes 08:00)'] })] },
  items: [{ item_id: 1, code: 'LIN 0130', name: 'Lingüística', current: 'M-01', groups: [group(51, 'N-02', { shift: 'N' })] }],
  withdrawable: [{ code: 'FUN 0400', name: 'Fisiología II', kind: 'regular' }, { code: 'LIN 0130', name: 'Lingüística', kind: 'recursado' }],
}
const groupDraft = (over = {}) => ({ ...emptyDraft('cambio_grupo'), groupId: 21, reason: 'Trabajo por las mañanas', ...over })
const withdrawDraft = (over = {}) => ({ ...emptyDraft('retiro_materia'), codes: ['LIN 0130'], reason: 'No puedo cursarla', ...over })

const change = (over = {}) => ({
  id: 7, kind: 'cambio_grupo', status: 'pendiente', reason: 'Trabajo por las mañanas', created_at: '2027-02-09T14:00:00', created_by_staff: false,
  before: { main_group: { code: 'M-01', shift: 'M' } }, after: { main_group: { code: 'T-01', shift: 'T' } },
  amounts: null, resolution_reason: null, resolved_at: null, ...over,
})
const withdrawal = change({
  kind: 'retiro_materia',
  before: { subjects: [{ code: 'FUN 0400', name: 'Fisiología II' }, { code: 'LIN 0130', name: 'Lingüística' }] },
  after: { subjects: [{ code: 'FUN 0400', name: 'Fisiología II' }] },
  amounts: { before: 9450, after: 8250, paid: 1890 },
})
const changes = (over = {}) => ({
  can_change_group: true, can_withdraw: true, group_until: '2027-02-15', withdraw_until: '2027-02-20', blocked_reason: null, current: null, history: [], ...over,
})

test('C4 each action says its last day, inclusive, and why it is disabled', () => {
  const open = changeActions(changes(), today, t)
  assert.deepEqual(open.map(({ kind, enabled }) => [kind, enabled]), [['cambio_grupo', true], ['retiro_materia', true]])
  assert.match(open[0].note, /15\/02\/2027/)
  assert.match(open[1].note, /20\/02\/2027/)
  const none = changeActions(changes({ can_change_group: false, group_until: null }), today, t)
  assert.equal(none[0].enabled, false)
  assert.equal(none[0].note, es['chg.why.noDate'])
  assert.equal(none[1].enabled, true)
  const late = changeActions(changes({ can_withdraw: false, withdraw_until: '2027-02-09' }), today, t)
  assert.match(late[1].note, /09\/02\/2027/)
  assert.equal(late[1].enabled, false)
  // The last day itself is still open: the refusal then is the server's.
  const blocked = changeActions(changes({ can_change_group: false, group_until: today, blocked_reason: 'Tienes un ticket financiero abierto.' }), today, t)
  assert.equal(blocked[0].note, 'Tienes un ticket financiero abierto.')
  const refused = changeActions(changes({ can_change_group: false }), today, t)
  assert.equal(refused[0].note, es['chg.why.other'])
})

test('C2 one pending change: it disables both actions and says why', () => {
  const view = changes({ can_change_group: false, can_withdraw: false, current: change() })
  assert.equal(pendingChange(view.current), view.current)
  assert.equal(pendingChange(change({ status: 'realizado' })), null)
  assert.deepEqual(changeActions(view, today, t).map((action) => [action.enabled, action.note]), [[false, es['chg.why.pending']], [false, es['chg.why.pending']]])
})

test('C5 a group can be picked only when it is another one, has places and does not clash', () => {
  const [main, item] = targetsOf(options)
  assert.deepEqual([main.id, main.scope, item.id, item.scope, item.name], ['main', 'main', 'item-1', 'item', 'Lingüística'])
  assert.deepEqual(main.groups.map((entry) => groupPickBlock(entry, main.current)), ['current', null, 'full', 'clash'])
  assert.equal(groupPickBlock(group(9, 'M-01'), 'M-01'), 'current')
  assert.equal(draftProblem(groupDraft(), options), null)
  for (const [groupId, problem] of [[null, 'group'], [11, 'group'], [31, 'full'], [41, 'clash'], [999, 'group']]) {
    assert.equal(draftProblem(groupDraft({ groupId }), options), problem, String(groupId))
  }
  assert.equal(draftProblem(groupDraft({ targetId: 'item-1', groupId: 51 }), options), null)
  assert.equal(draftProblem(groupDraft({ targetId: 'item-1', groupId: 21 }), options), 'group')
})

test('C3 the reason has 5 to 500 characters, trimmed', () => {
  for (const [reason, problem] of [['', 'reason'], ['  abcd  ', 'reason'], ['abcde', null], ['a'.repeat(500), null], ['a'.repeat(501), 'reason']]) {
    assert.equal(draftProblem(groupDraft({ reason }), options), problem, `${reason.length}`)
  }
})

test('C6 a withdrawal needs a subject and never takes all of them', () => {
  assert.equal(draftProblem(withdrawDraft(), options), null)
  assert.equal(draftProblem(withdrawDraft({ codes: [] }), options), 'subjects')
  assert.equal(draftProblem(withdrawDraft({ codes: ['FUN 0400', 'LIN 0130'] }), options), 'all')
  assert.match(problemText('all', t), /Registro/)
  assert.equal(problemText(null, t), null)
})

test('the body sent is the one of the contract', () => {
  assert.deepEqual(changeBody(groupDraft({ reason: '  Trabajo por las mañanas ' }), options),
    { kind: 'cambio_grupo', target: { scope: 'main', group_id: 21 }, reason: 'Trabajo por las mañanas' })
  assert.deepEqual(changeBody(groupDraft({ targetId: 'item-1', groupId: 51 }), options).target, { scope: 'item', item_id: 1, group_id: 51 })
  assert.deepEqual(changeBody(withdrawDraft(), options), { kind: 'retiro_materia', subject_codes: ['LIN 0130'], reason: 'No puedo cursarla' })
})

test('C1 before and after: what moved and what left, from either shape of a group', () => {
  assert.deepEqual(groupMoves(change()), [{ name: null, from: 'M-01', to: 'T-01' }])
  assert.deepEqual(groupMoves(change({
    before: { main_group: 'M-01', items: [{ code: 'LIN 0130', name: 'Lingüística', group: null }] },
    after: { main_group: 'M-01', items: [{ code: 'LIN 0130', name: 'Lingüística', group: 'N-02' }] },
  })), [{ name: 'Lingüística', from: null, to: 'N-02' }])
  assert.deepEqual(removedSubjects(withdrawal).map((subject) => subject.code), ['LIN 0130'])
  assert.deepEqual(removedSubjects(change()), [])
})

test('C3 the confirmation shows before, after and the reason; C7 a withdrawal names Finance and promises no refund', () => {
  const moved = draftSummary(groupDraft(), options, t)
  assert.deepEqual(moved.rows.map((row) => [row.label, row.value]), [
    [es['chg.sum.before'], 'Grupo principal: M-01'], [es['chg.sum.after'], 'Grupo principal: T-01'], [es['chg.reason'], 'Trabajo por las mañanas'],
  ])
  assert.equal(moved.consequence, es['chg.sum.groupNext'])
  const left = draftSummary(withdrawDraft(), options, t)
  assert.deepEqual(left.rows.slice(0, 2).map((row) => row.value), ['Fisiología II, Lingüística', 'Fisiología II'])
  // The draft withdraws a failed subject, so it also says that it is paid all the same (C23).
  assert.equal(left.consequence, `${stillPaidNote([options.withdrawable[1]], t)} ${es['chg.sum.withdrawNext']}`)
  assert.match(es['chg.finance'], /Finanzas/)
  for (const dictionary of [es, ptBR]) {
    for (const name of ['chg.finance', 'chg.sum.withdrawNext']) assert.doesNotMatch(dictionary[name], /te (vamos a )?devolv|vamos te devolver|reembolsaremos/i, name)
  }
  assert.equal(draftSummary(groupDraft({ groupId: null }), options, t), null)
})

test('C2/C9 the result says what was asked and, when refused, why', () => {
  assert.deepEqual(changeSummary(change(), t), { title: es['chg.kind.cambio_grupo'], lines: ['Grupo principal: M-01 → T-01'] })
  assert.deepEqual(changeSummary(withdrawal, t).lines, ['Retirar: Lingüística (LIN 0130)'])
  const refused = changeResult(change({ status: 'rechazado', resolution_reason: 'El grupo se llenó.', resolved_at: '2027-02-10T15:00:00' }), t)
  assert.deepEqual([refused.label, refused.tone, refused.reason, refused.date], [es['chg.status.rechazado'], 'bad', 'El grupo se llenó.', '10/02/2027'])
  assert.equal(changeResult(change({ status: 'realizado' }), t).tone, 'ok')
  // A cancellation is the student's own: no reason to read.
  assert.equal(changeResult(change({ status: 'cancelado', resolution_reason: 'x' }), t).reason, null)
  assert.equal(cancelChangeSummary(change(), t).tone, 'danger')
})

test('C11 the board shows cancelled ones only when asked, and a drop never applies by itself', () => {
  assert.deepEqual(changeColumns(false), ['pendiente', 'realizado', 'rechazado'])
  assert.deepEqual(changeColumns(true), ['pendiente', 'realizado', 'rechazado', 'cancelado'])
  assert.deepEqual(changeDropAction('pendiente', 'realizado'), { kind: 'complete' })
  assert.deepEqual(changeDropAction('pendiente', 'rechazado'), { kind: 'reject' })
  assert.deepEqual(changeDropAction('pendiente', 'pendiente'), { kind: 'none' })
  for (const [from, to] of [['pendiente', 'cancelado'], ['realizado', 'pendiente'], ['rechazado', 'realizado'], ['cancelado', 'pendiente']]) {
    assert.equal(changeDropAction(from, to).kind, 'refuse', `${from} → ${to}`)
  }
  assert.deepEqual(changeQueryParams(3, { ...emptyChangeFilters(), search: ' ana ', kind: 'retiro_materia' }, 30),
    { window_id: 3, status: 'pendiente', kind: 'retiro_materia', search: 'ana', page: 1, page_size: 30 })
})

test('C11/C13 cards and history say from what to what and who did what', () => {
  assert.deepEqual(changeLines(change()), ['Grupo principal: M-01 → T-01'])
  assert.deepEqual(changeLines(withdrawal), ['Retira Lingüística (LIN 0130)'])
  assert.equal(changeEventTitle({ kind: 'completed', actor_name: 'Rosa' }), 'Rosa · Marcó el cambio como realizado')
  assert.equal(changeEventTitle({ kind: 'algo_nuevo', actor_name: 'Rosa' }), 'Rosa · Actualizó el cambio')
  assert.equal(changeEventTitle({ kind: 'assigned', actor_name: 'Rosa', details: { assignee_name: 'Ana' } }), 'Rosa · Asignó el cambio a Ana')
})

test('C8 completing asks to confirm it was done in the old SAADS', () => {
  const unchecked = completeChangeSummary({ ...change(), student: { full_name: 'Valeria Mamani' } }, false)
  assert.equal(unchecked.blocked, true)
  assert.match(unchecked.consequence, /SAADS/)
  assert.equal(completeChangeSummary({ ...change(), student: { full_name: 'Valeria Mamani' } }, true).blocked, false)
})

test('C2/C12 Registro creates a change only when the request has none pending', () => {
  assert.equal(createChangeBlock([]), null)
  assert.equal(createChangeBlock([change({ status: 'realizado' })]), null)
  assert.match(createChangeBlock([change()]), /pendiente/)
})

test('C4 the window dates go as a date or null', () => {
  assert.deepEqual(windowDeadlines('2027-02-15', ''), { group_changes_until: '2027-02-15', withdrawals_until: null })
})

test('C13 the QR page says it changed after being printed, and nothing when the server does not say', () => {
  const payload = {
    valid: true, term: 'I/2027', student: { full_name: 'Valeria', document_number: '1' }, target_semester: 4, main_group: null, completed_at: null,
    subjects: { regular: [], recursado: [], pendiente: [] }, plans: undefined, verification_code: 'ABC',
  }
  const changedRow = (view) => view.rows.find(({ label }) => label === es['verify.row.changed'])
  const plain = verificationView(payload, t)
  assert.equal(plain.changed, null)
  assert.equal(changedRow(plain), undefined)
  const changed = verificationView({ ...payload, changed_at: '2027-02-12T15:00:00', changed_after_print: true }, t)
  assert.equal(changed.changed, es['verify.changed'])
  assert.equal(changedRow(changed).value, '12/02/2027')
  assert.equal(verificationView({ ...payload, changed_at: '2027-02-12T15:00:00', changed_after_print: false }, t).changed, null)
})

test('C9 the three notices of a change have their own icon', () => {
  assert.deepEqual(['received', 'completed', 'rejected'].map((name) => notificationKind(`reenrollment_change_${name}`)), ['saved', 'confirmed', 'observed'])
})

test('the student page asks again while a change waits for Registro', () => {
  const view = (status) => ({ request: { status: 'realizada' }, changes: { current: status ? change({ status }) : null } })
  assert.equal(reenrollmentRefetchInterval(view('pendiente')), 60_000)
  assert.equal(reenrollmentRefetchInterval(view('realizado')), false)
  assert.equal(reenrollmentRefetchInterval(view(null)), false)
})

test('a link ?change=<id> opens that change', () => {
  assert.equal(changePath(7), '/reenrollment?change=7')
  assert.equal(changeIdFromParams(new URLSearchParams('change=7')), 7)
  for (const query of ['', 'change=0', 'change=abc', 'change=1.5']) assert.equal(changeIdFromParams(new URLSearchParams(query)), null, query)
  assert.equal(withoutChangeParam(new URLSearchParams('change=7&x=1')).toString(), 'x=1')
})

test('C10 the student reads that the amount is under review and then which one applies', () => {
  assert.equal(amountNote({ ...withdrawal, amounts: null, under_review: true, applied_amount: null }, t), es['chg.amount.review'])
  assert.match(amountNote({ ...withdrawal, under_review: false, applied_amount: 'nuevo' }, t), /nuevo.*8\.250 Bs/)
  assert.match(amountNote({ ...withdrawal, under_review: false, applied_amount: 'anterior' }, t), /anterior.*9\.450 Bs/)
  assert.equal(amountNote(withdrawal, t), null)
  assert.equal(changeEventTitle({ kind: 'amount_decided', actor_name: 'Rosa' }), 'Rosa · Decidió qué monto vale')
})

test('C14 a withdrawal keeps a regular or recursado subject: pendientes alone are not a choice', () => {
  const withPending = { ...options, withdrawable: [...options.withdrawable, { code: 'CBC 0200', name: 'Caso Clínico', kind: 'pendiente' }] }
  const own = options.withdrawable.map((subject) => subject.code)
  assert.equal(draftProblem(withdrawDraft({ codes: own }), withPending), 'all')
  assert.equal(draftProblem(withdrawDraft({ codes: [...own.slice(1), 'CBC 0200'] }), withPending), null)
  assert.equal(draftProblem(withdrawDraft({ codes: own }), { ...withPending, codeless_regular: 1 }), null)
})

test('the withdrawal confirmation names the subjects withdrawn', () => {
  const rows = draftSummary(withdrawDraft(), options, t).rows.map((row) => [row.label, row.value])
  assert.deepEqual(rows[2], [es['chg.sum.withdrawn'], 'Lingüística'])
  assert.equal(draftSummary(groupDraft(), options, t).rows.some((row) => row.label === es['chg.sum.withdrawn']), false)
})

test('a withdrawal that moves no money says the amount stays the same', () => {
  assert.equal(amountNote({ ...withdrawal, amounts: null, amount_unchanged: true }, t), es['chg.amount.same'])
  for (const dictionary of [es, ptBR]) assert.ok(dictionary['chg.amount.same'])
})

test('the history says who asked: the student asks, Registro creates', () => {
  assert.equal(changeEventTitle({ kind: 'created', actor_name: 'Valeria', actor_user_id: null }), 'Valeria · Pidió el cambio')
  assert.equal(changeEventTitle({ kind: 'created', actor_name: 'Rosa', actor_user_id: 3 }), 'Rosa · Creó el cambio')
})

test('the student cancels a «pedido»', () => {
  assert.equal(es['chg.current.cancel'], 'Cancelar pedido')
})

test('C23 a withdrawn retake is said to be paid all the same, before sending, in es and pt-BR', async () => {
  const draft = withdrawDraft({ codes: ['LIN 0130'] })
  assert.deepEqual(paidRetakes(draft, options).map((subject) => subject.code), ['LIN 0130'])
  assert.deepEqual(paidRetakes(withdrawDraft({ codes: ['FUN 0400'] }), options), [])
  assert.deepEqual(paidRetakes(groupDraft(), options), [])

  const [retake] = paidRetakes(draft, options)
  assert.equal(stillPaidNote([retake], t), `Esta materia reprobada se paga igual aunque no la lleves este semestre: ${retake.name}.`)
  assert.equal(stillPaidNote([retake, { code: 'X', name: 'Otra' }], t),
    `Estas materias reprobadas se pagan igual aunque no las lleves este semestre: ${retake.name}, Otra.`)
  assert.equal(stillPaidNote([], t), null)
  const pt = makeTranslator('pt-BR')
  assert.match(stillPaidNote([retake], pt), /é cobrada mesmo que você não a curse neste semestre/)
  assert.match(draftSummary(draft, options, t).consequence, /se paga igual aunque no la lleves/)
  assert.doesNotMatch(draftSummary(withdrawDraft({ codes: ['FUN 0400'] }), options, t).consequence, /se paga igual/)

  assert.equal(staffStillPaid([retake]), `Se paga igual aunque no la curse este semestre: ${retake.name} (LIN 0130).`)
  assert.match(staffStillPaid([retake, { code: 'X', name: 'Otra' }]), /^Se pagan igual aunque no las curse/)
  assert.equal(staffStillPaid(undefined), null)
  for (const file of ['ChangeSheet.tsx', 'RequestChanges.tsx']) {
    assert.match(readFileSync(resolve(import.meta.dirname, '../src/components/reenrollment/changes', file), 'utf8'), /staffStillPaid\(/, file)
  }
  assert.match(readFileSync(resolve(import.meta.dirname, '../src/components/student/reenrollment/ChangeForm.tsx'), 'utf8'), /stillPaidNote\(/)
})
