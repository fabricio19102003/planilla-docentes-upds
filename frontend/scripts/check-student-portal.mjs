import assert from 'node:assert/strict'
import test from 'node:test'

import { PAYMENTS_URL, buildSubmission, groupLabel, shiftLabel, submissionProblem } from '../src/lib/studentPortalState.ts'
import { notificationKind } from '../src/lib/studentNotifications.ts'
import {
  MAX_SUBJECTS, choiceCounts, choiceFromRequest, choiceLimitProblem, choiceProblem, choiceStorageKey, clearStoredChoice, defaultChoice,
  defaultIsCapped, exceedsLimit, isDefaultChoice, normalizeChoice, readStoredChoice, sameChoice, toggleSubject, writeStoredChoice,
} from '../src/lib/reenrollmentChoice.ts'
import {
  canDownloadReceipt, planLines, planReview, plansLimitNote, plansTotal, receiptDownloadRequest, receiptFilename, requestLocked,
} from '../src/lib/reenrollmentPlans.ts'
import { loadStudentDictionary, makeTranslator } from '../src/i18n/student/core.ts'

// pt-BR is a lazy dictionary in the app; the checks load it up front.
await loadStudentDictionary('pt-BR')

const scholarship = { category: 'sin_beca', label: 'Sin beca', average: 55, never_failed: false, cuota: 1600, cuotas: 5, total: 8000 }
const eligibility = {
  target_semester: 3,
  recursado: [
    { code: 'LIN 0130', name: 'Inglés Técnico I', semester: 1, is_elective: false },
    { code: 'MRF 0110', name: 'Embriología', semester: 1, is_elective: false },
    { code: 'MRF 0120', name: 'Histología', semester: 1, is_elective: false },
    { code: 'MRF 0200', name: 'Anatomía II', semester: 2, is_elective: false },
  ],
  pending: [{ code: 'CBC 0200', name: 'Caso Básico II', semester: 2, is_elective: false }],
  scholarship,
  recursado_fee: { per_subject: 1200, subjects: 4, charged_subjects: 3, total: 3600 },
}

test('the submission carries the main group and, when the student chose, the regular and recursado codes (S12)', () => {
  assert.deepEqual(buildSubmission(7), { main_group_id: 7 })
  assert.deepEqual(
    buildSubmission(7, { regular: ['FUN 0400'], recursado: ['LIN 0130', 'MRF 0110'] }),
    { main_group_id: 7, regular: ['FUN 0400'], recursado: ['LIN 0130', 'MRF 0110'] },
  )
})

test('the payment portal is the official one', () => {
  assert.equal(PAYMENTS_URL, 'https://pagos.upds.edu.bo/')
})

test('groups show shift and free places', () => {
  assert.equal(shiftLabel('M'), 'Mañana')
  assert.equal(shiftLabel('T'), 'Tarde')
  assert.equal(shiftLabel('N'), 'Noche')
  assert.equal(shiftLabel('EXTRA'), 'EXTRA')
  const group = { id: 1, code: 'M-01', shift: 'M', semester: 3, capacity: 40, taken: 37, free: 3, is_full: false }
  assert.equal(groupLabel(group), 'M-01 · Mañana · 3 cupos libres')
  assert.equal(groupLabel({ ...group, free: 1 }), 'M-01 · Mañana · 1 cupo libre')
  assert.equal(groupLabel({ ...group, free: 0, is_full: true }), 'M-01 · Mañana · sin cupos')
  assert.equal(groupLabel({ ...group, capacity: null, free: null }), 'M-01 · Mañana')
})

test('S15 the form explains what is missing before confirming the choice; the payment never stops it', () => {
  const view = { window: { is_open: true }, eligibility, main_groups: [{ id: 7 }], request: null }
  assert.equal(submissionProblem(view, null), 'Elige el grupo de tu semestre.')
  assert.equal(submissionProblem({ ...view, payment: { status: 'no_al_dia', reasons: ['Cuota 1 sin pagar'] } }, 7), null)
  assert.equal(submissionProblem(view, 7), null)
  assert.equal(submissionProblem({ ...view, window: { is_open: false } }, 7), 'La rematrícula no está abierta.')
  assert.equal(submissionProblem({ ...view, request: { status: 'realizada' } }, 7), 'Tu rematrícula ya fue realizada.')
  assert.equal(submissionProblem({ ...view, main_groups: [] }, null), 'Todavía no hay grupos abiertos para tu semestre; consulta en Registro.')
  assert.equal(submissionProblem({ ...view, eligibility: { ...eligibility, target_semester: null } }, null),
    'No encontramos tu historial académico; acércate a Registro.')
})

// reenrollment-payment-plans S4/S12: the subject choice, its validation and its persistence per student and window.

const subject = (code, name, semester = 4) => ({ code, name, semester, is_elective: false })
const offered = {
  regular: [subject('FUN 0400', 'Fisiología II'), subject('INF 0410', 'Informática II'), subject(null, 'Electiva sin código')],
  recursado: [subject('LIN 0130', 'Inglés Técnico I', 1), subject('MRF 0110', 'Embriología', 1)],
  pending: [subject('CBC 0200', 'Caso Básico II', 2)],
}
const all = { regular: ['FUN 0400', 'INF 0410'], recursado: ['LIN 0130', 'MRF 0110'] }
const memory = () => {
  const store = new Map()
  return { store, getItem: (key) => store.get(key) ?? null, setItem: (key, value) => void store.set(key, value), removeItem: (key) => void store.delete(key) }
}

test('S12 every offered regular and recursado subject starts checked; pendientes and codeless subjects are not part of the choice', () => {
  assert.deepEqual(defaultChoice(offered), all)
  assert.equal(isDefaultChoice(all, offered), true)
  assert.equal(isDefaultChoice({ ...all, recursado: ['LIN 0130'] }, offered), false)
})

test('S12 toggling a subject unchecks and checks it again in the offered order, without touching the previous choice', () => {
  const off = toggleSubject(all, 'recursado', 'LIN 0130', offered)
  assert.deepEqual(off, { regular: all.regular, recursado: ['MRF 0110'] })
  assert.deepEqual(all.recursado, ['LIN 0130', 'MRF 0110'], 'the previous choice is untouched')
  assert.deepEqual(toggleSubject(off, 'recursado', 'LIN 0130', offered), all)
  assert.deepEqual(toggleSubject(all, 'regular', 'INF 0410', offered).regular, ['FUN 0400'])
  assert.equal(sameChoice(all, { regular: [...all.regular], recursado: [...all.recursado] }), true)
  assert.equal(sameChoice(all, off), false)
})

test('S12 at least one subject is required, said inline in the student language', () => {
  assert.equal(choiceProblem({ regular: [], recursado: [] }, offered), 'Elige al menos una materia para tu semestre.')
  assert.equal(choiceProblem({ regular: [], recursado: [] }, offered, makeTranslator('pt-BR')), 'Escolha pelo menos uma disciplina para o seu semestre.')
  assert.equal(choiceProblem({ regular: [], recursado: ['LIN 0130'] }, offered), null)
  assert.equal(choiceProblem({ regular: ['FUN 0400'], recursado: [] }, offered), null)
  assert.equal(choiceProblem({ regular: [], recursado: [] }, { regular: [], recursado: [], pending: offered.pending }), null, 'nothing offered, nothing to choose')
})

test('S4/S2 the counts per group say how many are taken out of how many are offered; the total counts pendientes and codeless regulars', () => {
  assert.deepEqual(choiceCounts({ regular: ['FUN 0400'], recursado: [] }, offered), {
    regular: { chosen: 1, offered: 2 }, recursado: { chosen: 0, offered: 2 }, pending: 1, total: 3, max: 10, remaining: 7,
  })
  assert.equal(choiceCounts(all, offered).total, 6, 'regular + recursado chosen, the codeless regular and the pendiente: what the server counts')
  assert.equal(choiceCounts(all, { ...offered, max_subjects: 8 }).max, 8, 'the server says its limit')
  const crowded = { regular: [], recursado: [subject('A 1', 'A'), subject('B 2', 'B')], pending: Array.from({ length: 10 }, (_, i) => subject(`P ${i}`, `P${i}`)) }
  assert.equal(choiceCounts({ regular: [], recursado: ['A 1', 'B 2'] }, crowded).remaining, 0, 'remaining never goes below zero')
})

// qa-round S2: at most 10 subjects per request, pendientes included.

const many = (prefix, count, semester = 4) => Array.from({ length: count }, (_, index) => subject(`${prefix} ${index + 1}`, `${prefix}${index + 1}`, semester))

test('S2 the limit is 10 and a choice of 11 says how many to remove, in the student language', () => {
  assert.equal(MAX_SUBJECTS, 10)
  const big = { regular: many('REG', 6), recursado: many('REC', 4), pending: many('PEN', 1) }
  const choice = { regular: big.regular.map((s) => s.code), recursado: big.recursado.map((s) => s.code) }
  assert.equal(exceedsLimit(choice, big), true)
  assert.equal(choiceProblem(choice, big), 'Puedes registrar como máximo 10 materias por rematrícula. Quita 1 para continuar.')
  assert.equal(choiceProblem(choice, big, makeTranslator('pt-BR')), 'Você pode registrar no máximo 10 disciplinas por rematrícula. Remova 1 para continuar.')
  assert.equal(choiceProblem({ ...choice, recursado: choice.recursado.slice(1) }, big), null, 'exactly 10 is fine')
  assert.equal(choiceProblem({ regular: [], recursado: [] }, big), 'Elige al menos una materia para tu semestre.', 'nothing chosen still says so first')
})

test('S2 checking a subject beyond the limit is refused with that message and the choice stays as it was; unchecking always works', () => {
  const big = { regular: many('REG', 8), recursado: many('REC', 3), pending: many('PEN', 2) }
  const full = { regular: big.regular.map((s) => s.code), recursado: [] }
  assert.equal(choiceCounts(full, big).total, 10)
  assert.equal(choiceLimitProblem(full, 'recursado', 'REC 1', big), 'Puedes registrar como máximo 10 materias por rematrícula. Quita 1 para continuar.')
  assert.equal(choiceLimitProblem(full, 'recursado', 'REC 1', big, makeTranslator('pt-BR')), 'Você pode registrar no máximo 10 disciplinas por rematrícula. Remova 1 para continuar.')
  assert.equal(choiceLimitProblem(full, 'regular', 'REG 1', big), null, 'a checked subject can be unchecked')
  assert.equal(toggleSubject(full, 'recursado', 'REC 1', big), full, 'the very same choice comes back')
  const room = toggleSubject(full, 'regular', 'REG 8', big)
  assert.equal(room.regular.length, 7)
  assert.equal(choiceLimitProblem(room, 'recursado', 'REC 1', big), null)
  assert.deepEqual(toggleSubject(room, 'recursado', 'REC 1', big).recursado, ['REC 1'])
})

test('S2 the default is capped only when the offered subjects alone are more than the limit (the plans of the page load then do not apply)', () => {
  assert.equal(defaultIsCapped(offered), false)
  assert.equal(defaultIsCapped({ regular: many('REG', 10), recursado: [], pending: [] }), false, 'exactly the limit')
  assert.equal(defaultIsCapped({ regular: many('REG', 8), recursado: many('REC', 2), pending: many('PEN', 1) }), true)
  assert.equal(defaultIsCapped({ ...offered, max_subjects: 5 }), true, 'the server limit wins')
})

test('S2 the default choice keeps every pendiente and fills regular first, then recursado, in curriculum order up to the limit', () => {
  const big = { regular: many('REG', 8), recursado: many('REC', 4), pending: many('PEN', 2) }
  const capped = defaultChoice(big)
  assert.deepEqual(capped.regular, big.regular.map((s) => s.code), 'the 8 regular ones leave no room')
  assert.deepEqual(capped.recursado, [])
  assert.equal(choiceCounts(capped, big).total, 10)
  const some = defaultChoice({ regular: many('REG', 5), recursado: many('REC', 6), pending: many('PEN', 2) })
  assert.deepEqual(some.regular.length, 5)
  assert.deepEqual(some.recursado, ['REC 1', 'REC 2', 'REC 3'], 'the first recursado subjects of the curriculum')
  assert.deepEqual(defaultChoice({ regular: many('REG', 3), recursado: [], pending: many('PEN', 12) }), { regular: [], recursado: [] }, 'pendientes alone can fill the limit')
  assert.equal(isDefaultChoice(capped, big), true)
  assert.deepEqual(defaultChoice({ ...offered, pending: [] }), all, 'under the limit nothing is dropped')
  const codeless = defaultChoice({ regular: [...many('REG', 9), subject(null, 'Electiva')], recursado: many('REC', 2), pending: [] })
  assert.deepEqual([codeless.regular.length, codeless.recursado.length], [9, 0], 'a regular subject without a code counts and always goes with the group')
})

test('S12 a stored choice keeps only subjects still offered; garbage reads as the default', () => {
  assert.deepEqual(normalizeChoice({ regular: ['INF 0410', 'XXX 9999'], recursado: ['MRF 0110'] }, offered), { regular: ['INF 0410'], recursado: ['MRF 0110'] })
  for (const garbage of [null, undefined, 'x', 7, { regular: 'FUN 0400' }, { regular: [1], recursado: [] }]) assert.deepEqual(normalizeChoice(garbage, offered), all)
})

test('S12 the choice survives a reload per student and window until the request is sent', () => {
  const storage = memory()
  const key = choiceStorageKey(7, 3)
  assert.equal(key, 'sipad.student.reenrollment.choice.7.3')
  assert.notEqual(choiceStorageKey(8, 3), key)
  assert.notEqual(choiceStorageKey(7, 4), key)
  assert.equal(choiceStorageKey(undefined, 3), null)
  assert.equal(choiceStorageKey(7, undefined), null)
  assert.deepEqual(readStoredChoice(storage, key, offered), all, 'nothing stored: the default')
  const chosen = { regular: ['FUN 0400'], recursado: [] }
  writeStoredChoice(storage, key, chosen)
  assert.deepEqual(readStoredChoice(storage, key, offered), chosen)
  assert.deepEqual(readStoredChoice(storage, choiceStorageKey(8, 3), offered), all, 'another student does not see it')
  clearStoredChoice(storage, key)
  assert.equal(storage.store.size, 0)
  assert.deepEqual(readStoredChoice(storage, key, offered), all)
  storage.store.set(key, '{broken')
  assert.deepEqual(readStoredChoice(storage, key, offered), all, 'corrupt JSON reads as the default')
})

test('S12 blocked or missing storage never breaks the form', () => {
  const blocked = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') }, removeItem: () => { throw new Error('blocked') } }
  assert.deepEqual(readStoredChoice(blocked, 'k', offered), all)
  assert.doesNotThrow(() => writeStoredChoice(blocked, 'k', all))
  assert.doesNotThrow(() => clearStoredChoice(blocked, 'k'))
  assert.deepEqual(readStoredChoice(undefined, 'k', offered), all)
  assert.deepEqual(readStoredChoice(memory(), null, offered), all)
})

test('S6 a sent request shows the choice it holds: the snapshot regular subjects and the recursado ones', () => {
  const request = { snapshot: { regular: [subject('INF 0410', 'Informática II')], recursado: [subject('MRF 0110', 'Embriología', 1)], pending: [] } }
  assert.deepEqual(choiceFromRequest(request, offered), { regular: ['INF 0410'], recursado: ['MRF 0110'] })
})

// reenrollment-payment-plans S7-S9/S11: the plans of the API as the student reads them, «te falta pagar», the lock and the receipt download.

const desafio = { category: 'desafio', label: 'Beca Desafío', cuota: 1320, cuotas: 5, total: 6600, counted_subjects: 6 }
const plans = { semester: desafio, reprobadas: { subjects: 4, charged: 3, cuota: 720, cuotas: 5, total: 3600 } }
const pt = makeTranslator('pt-BR')

test('S11 each plan reads cuota × cuotas = total, the reprobadas plan follows and the total adds both', () => {
  assert.deepEqual(planLines(plans), [
    { key: 'semester', label: 'Beca Desafío (20%)', cuota: 1320, cuotas: 5, total: 6600, formula: '5 cuotas × 1.320 Bs = 6.600 Bs' },
    { key: 'reprobadas', label: 'Materias reprobadas (4)', cuota: 720, cuotas: 5, total: 3600, formula: '5 cuotas × 720 Bs = 3.600 Bs' },
  ])
  assert.equal(plansTotal(plans), 10200)
  assert.equal(planLines(plans, pt)[0].label, 'Bolsa Desafio (20%)')
  assert.equal(planLines(plans, pt)[1].formula, '5 parcelas × 720 Bs = 3.600 Bs')
  assert.deepEqual(planLines({ semester: desafio, reprobadas: null }).map((line) => line.key), ['semester'])
  assert.equal(plansTotal({ semester: desafio, reprobadas: null }), 6600)
  assert.equal(planLines({ semester: { ...desafio, category: 'otro', label: 'Plan especial' }, reprobadas: null })[0].label, 'Plan especial', 'an unknown category shows the API label')
  assert.deepEqual(planLines(null), [])
  assert.equal(plansTotal(null), 0)
})

test('S9 the note says how many reprobadas are charged only when more were chosen', () => {
  assert.equal(plansLimitNote(plans), 'Se cobran como máximo 3 materias.')
  assert.equal(plansLimitNote({ ...plans, reprobadas: { ...plans.reprobadas, subjects: 3 } }), null)
  assert.equal(plansLimitNote({ semester: desafio, reprobadas: null }), null)
  assert.equal(plansLimitNote(null), null)
})

test('S6 a request is locked when the API says so, and by status (pendiente, observada) on a server that does not say', () => {
  assert.equal(requestLocked(null), false)
  assert.equal(requestLocked({ status: 'pendiente', locked: true }), true)
  assert.equal(requestLocked({ status: 'observada', locked: true }), true)
  assert.equal(requestLocked({ status: 'pendiente', locked: false }), false, 'the server decides')
  assert.equal(requestLocked({ status: 'pendiente' }), true)
  assert.equal(requestLocked({ status: 'observada' }), true)
  assert.equal(requestLocked({ status: 'anulada' }), false)
  assert.equal(requestLocked({ status: 'realizada' }), false)
  assert.equal(requestLocked({ status: 'por_pagar' }), false, 'a waiting choice can still change')
})

test('S3 the receipt is only fetched by GET once the request is realizada, in the student language; the POST quote PDF is gone', () => {
  assert.deepEqual(receiptDownloadRequest('es'), { method: 'get', url: '/reenrollment/receipt.pdf', params: {} })
  assert.deepEqual(receiptDownloadRequest('pt-BR'), { method: 'get', url: '/reenrollment/receipt.pdf', params: { lang: 'pt-BR' } })
  assert.equal(canDownloadReceipt({ status: 'realizada', receipt_available: true }), true)
  for (const request of [null, undefined, { status: 'realizada' }, { status: 'realizada', receipt_available: false }, { status: 'pendiente', receipt_available: false },
    { status: 'observada', receipt_available: false }, { status: 'anulada', receipt_available: false }]) {
    assert.equal(canDownloadReceipt(request), false, JSON.stringify(request))
  }
})

test('S1 the file is saved as comprobante-rematricula-<term>.pdf', () => {
  assert.equal(receiptFilename('I/2027'), 'comprobante-rematricula-I-2027.pdf')
  assert.equal(receiptFilename('VER/2027'), 'comprobante-rematricula-VER-2027.pdf')
  assert.equal(receiptFilename(undefined), 'comprobante-rematricula.pdf')
})

// reenrollment-payment-plans S8 (L6): a diferenciado plan is applied automatically and highlighted so Registro reviews it.

const diferenciado = (counted, total) => ({
  category: 'diferenciado_50', label: 'Diferenciado 50%', cuota: 825, cuotas: 5, total: 4125,
  counted_subjects: counted, total_subjects: total, review_required: true, review_reason: `Diferenciado: ${counted} de ${total} materias del semestre`,
})

test('S8 the review highlight says Registro reviews the plan and how many subjects of the semester are taken, in Spanish and Portuguese', () => {
  assert.deepEqual(planReview({ semester: diferenciado(3, 6), reprobadas: null }), {
    title: 'Plan diferenciado: Registro lo revisará antes de realizar la matrícula',
    detail: '3 de 6 materias del semestre (50%)',
  })
  assert.deepEqual(planReview({ semester: diferenciado(3, 6), reprobadas: null }, pt), {
    title: 'Plano diferenciado: o Registro irá revisá-lo antes de realizar a matrícula',
    detail: '3 de 6 disciplinas do semestre (50%)',
  })
  assert.equal(planReview({ semester: diferenciado(4, 7), reprobadas: null }).detail, '4 de 7 materias del semestre (57%)')
  assert.equal(planReview({ semester: diferenciado(1, 8), reprobadas: null }).detail, '1 de 8 materias del semestre (13%)')
})

test('S8 only a plan flagged for review is highlighted: beca, sin beca, plans stored before the rule and no plans are not', () => {
  const sinBeca = { category: 'sin_beca', label: 'Sin beca', cuota: 1650, cuotas: 5, total: 8250, counted_subjects: 8, total_subjects: 7, review_required: false, review_reason: null }
  const beca = { ...desafio, total_subjects: 6, review_required: false, review_reason: null }
  const old = { category: 'diferenciado_20', label: 'Diferenciado 20%', cuota: 1320, cuotas: 5, total: 6600, counted_subjects: 5 }
  for (const semester of [sinBeca, beca, old]) assert.equal(planReview({ semester, reprobadas: null }), null)
  assert.equal(planReview(null), null)
  assert.equal(planReview(undefined), null)
})

test('S22: each notice of the new flow has its own icon; unknown types keep the bell', () => {
  const kinds = (types) => types.map(notificationKind)
  assert.deepEqual(kinds(['reenrollment_choice_saved', 'reenrollment_plan_review', 'reenrollment_plan_ready', 'reenrollment_request_sent', 'reenrollment_seat_released', 'reenrollment_term_ending']),
    ['saved', 'review', 'payment', 'sent', 'released', 'deadline'])
  assert.deepEqual(kinds(['intensive_course_confirmed', 'intensive_enrollment_paid', 'intensive_request_expired', 'intensive_request_annulled', 'intensive_course_cancelled']),
    ['confirmed', 'sent', 'released', 'released', 'released'])
  assert.deepEqual(kinds(['migration_document_approved', 'reenrollment_observed', 'algo_nuevo', '', undefined]), ['document', 'observed', 'general', 'general', 'general'])
})

test('S25 the notices of an annulment and of its reopening get their icons', () => {
  assert.equal(notificationKind('reenrollment_annulled'), 'released')
  assert.equal(notificationKind('reenrollment_restored'), 'confirmed')
})

test('C18 the lapsed document notices use the document icon', () => {
  assert.equal(notificationKind('reenrollment_document_lapsed'), 'document')
  assert.equal(notificationKind('intensive_document_lapsed'), 'document')
})
