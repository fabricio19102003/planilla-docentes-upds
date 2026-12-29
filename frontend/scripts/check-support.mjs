// Support tickets (odd/tasks/student-support.md, H1-H13): the pure rules of the student, public and staff screens.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { adminNav, flattenNav, getTitleFromPath } from '../src/lib/navigation.ts'
import {
  SUPPORT_BODY_MAX, SUPPORT_SUBJECT_MAX, LOGIN_HELP_PARAM, activeTickets, categoryForTopic, draftProblems, helpPath, isAccessCategory,
  publicDraftProblems, publicFormData, publicErrorKind, ticketFormData, ticketStatusTone, studentNoticePath,
} from '../src/lib/support.ts'
import {
  SUPPORT_COLUMNS, answerProblem, byOrder, categoryPayload, emptySupportFilters, identityState as identity, inLanguage,
  requesterOf, supportColumnFilters, supportDropAction, supportQueryParams, canSwitchOff, answerPayload,
  BULK_LIMIT, canResolveInGroup, eventText, selectForGroup,
} from '../src/lib/supportStaff.ts'

const source = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')

const categories = [
  { id: 4, key: 'payments', name: 'Pagos y becas', answers: [] },
  { id: 2, key: 'documents', name: 'Cualquier nombre que puso Registro', answers: [] },
  { id: 9, key: null, name: 'Documentos y migración', answers: [] },
  { id: 1, key: 'access', name: 'Acceso y contraseña', answers: [] },
]

test('H1: the four states, each with its tone', () => {
  assert.deepEqual(['nuevo', 'en_atencion', 'esperando', 'resuelto'].map(ticketStatusTone), ['info', 'neutral', 'warn', 'ok'])
})

test('contextual links choose the category by its key only: a name never counts', () => {
  assert.equal(categoryForTopic(categories, 'documents')?.id, 2)
  assert.equal(categoryForTopic(categories, 'payments')?.id, 4)
  assert.equal(categoryForTopic(categories, 'academic'), null)
  assert.equal(categoryForTopic(categories, 'Documentos y migración'), null)
  assert.equal(categoryForTopic(categories, null), null)
  assert.equal(helpPath('documents'), '/estudiante/ayuda?nueva=documents')
  assert.equal(helpPath(), '/estudiante/ayuda')
  assert.equal(studentNoticePath(12), '/estudiante/ayuda?ticket=12')
})

test('H2: the draft needs category, subject and message; limits count', () => {
  assert.deepEqual(draftProblems({ categoryId: null, subject: ' ', body: '' }), ['category', 'subject', 'body'])
  assert.deepEqual(draftProblems({ categoryId: 1, subject: 'x'.repeat(SUPPORT_SUBJECT_MAX), body: 'y'.repeat(SUPPORT_BODY_MAX) }), [])
  assert.deepEqual(draftProblems({ categoryId: 1, subject: 'x'.repeat(SUPPORT_SUBJECT_MAX + 1), body: 'y'.repeat(SUPPORT_BODY_MAX + 1) }), ['subject', 'body'])
  const form = ticketFormData({ categoryId: 3, subject: ' Beca ', body: ' Hola ' }, [new File(['a'], 'a.pdf', { type: 'application/pdf' })])
  assert.deepEqual([form.get('category_id'), form.get('subject'), form.get('body'), form.getAll('files').length], ['3', 'Beca', 'Hola', 1])
})

test('H2/H7: the list puts the unresolved tickets first and keeps their order', () => {
  const rows = [{ id: 1, status: 'resuelto' }, { id: 2, status: 'nuevo' }, { id: 3, status: 'esperando' }]
  assert.deepEqual(activeTickets(rows).map((row) => row.id), [2, 3, 1])
})

test('H9/H10: the public form needs document, name and what happens; the honeypot travels as typed', () => {
  assert.deepEqual(publicDraftProblems({ document: ' ', name: '', contact: '', body: ' ', website: '' }), ['document', 'name', 'body'])
  assert.deepEqual(publicDraftProblems({ document: '7485000', name: 'Ana', contact: '', body: 'No entro', website: '' }), [])
  assert.deepEqual(publicFormData({ document: ' 7485000 ', name: ' Ana ', contact: ' ', body: ' No entro ', website: 'bot' }),
    { document_number: '7485000', name: 'Ana', body: 'No entro', website: 'bot' })
  assert.equal(publicFormData({ document: '1', name: 'A', contact: ' 70000000 ', body: 'b', website: '' }).contact, '70000000')
})

test('H9: a wrong code, a limit and anything else are told apart', () => {
  assert.equal(publicErrorKind(404), 'wrongCode')
  assert.equal(publicErrorKind(429), 'limit')
  assert.equal(publicErrorKind(500), 'failed')
  assert.equal(LOGIN_HELP_PARAM, 'ayuda')
})

test('the access category is found by key', () => {
  assert.equal(isAccessCategory({ key: 'access' }), true)
  assert.equal(isAccessCategory({ key: null }), false)
  assert.equal(canSwitchOff({ key: 'access' }), false)
  assert.equal(canSwitchOff({ key: 'payments' }), true)
  assert.equal(canSwitchOff(null), true)
})

test('H4/H5: four columns; a drop on «esperando» or «resuelto» only opens the ticket', () => {
  assert.deepEqual(SUPPORT_COLUMNS, ['nuevo', 'en_atencion', 'esperando', 'resuelto'])
  assert.equal(supportDropAction('nuevo', 'nuevo'), 'none')
  assert.equal(supportDropAction('nuevo', 'esperando'), 'open')
  assert.equal(supportDropAction('en_atencion', 'resuelto'), 'open')
  assert.equal(supportDropAction('en_atencion', 'nuevo'), 'nuevo')
  assert.equal(supportDropAction('resuelto', 'en_atencion'), 'en_atencion')
})

test('H4: filters become query parameters and a column narrows by its status', () => {
  const filters = { ...emptySupportFilters(), categoryId: '2', assignee: 'none', source: 'public', search: ' ana ', status: '' }
  assert.deepEqual(supportQueryParams(filters), { category_id: 2, assignee: 'none', source: 'public', search: 'ana', page: 1 })
  assert.deepEqual(supportQueryParams(emptySupportFilters()), { page: 1 })
  assert.equal(supportQueryParams(supportColumnFilters('esperando', filters)).status, 'esperando')
})

test('H11: what a public ticket says is the requester, unverified, until the document matches a student', () => {
  const student = { id: 5, full_name: 'Ana Real', document_number: '1' }
  assert.deepEqual(requesterOf({ source: 'portal', student, public: null }), { name: 'Ana Real', document: '1', unverified: false })
  assert.deepEqual(requesterOf({ source: 'public', student, public: { name: 'Quien escribe', document_number: '1' } }),
    { name: 'Quien escribe', document: '1', unverified: true })
})

test('H11: «Restablecer acceso» only with a student and the identity confirmed', () => {
  const student = { id: 5, phone: '700', account_state: 'active' }
  const confirmed = { by: 'R', at: '2027-01-01' }
  assert.equal(identity({ source: 'portal', student, identity_confirmed: null }), 'hidden')
  assert.equal(identity({ source: 'public', student: null, identity_confirmed: null }), 'unknown')
  assert.equal(identity({ source: 'public', student: { ...student, phone: '' }, identity_confirmed: null }), 'no_phone')
  for (const account_state of ['active', 'pending']) {
    assert.equal(identity({ source: 'public', student: { ...student, account_state }, identity_confirmed: null }), 'to_confirm')
    assert.equal(identity({ source: 'public', student: { ...student, account_state }, identity_confirmed: confirmed }), 'confirmed')
  }
  // No reset for who never entered or has a disabled account, confirmed or not.
  assert.equal(identity({ source: 'public', student: { ...student, account_state: 'never_entered' }, identity_confirmed: confirmed }), 'never_entered')
  assert.equal(identity({ source: 'public', student: { ...student, account_state: 'disabled' }, identity_confirmed: null }), 'disabled')
})

test('H8: without Portuguese the Spanish text is shown; the key is never sent', () => {
  assert.equal(inLanguage('pt-BR', 'Hola', 'Olá'), 'Olá')
  assert.equal(inLanguage('pt-BR', 'Hola', '  '), 'Hola')
  assert.equal(inLanguage('es', 'Hola', 'Olá'), 'Hola')
  const category = categoryPayload({ name: ' Pagos ', name_pt: ' ', sort_order: '3', is_active: true })
  assert.deepEqual(category, { name: 'Pagos', name_pt: null, sort_order: 3, is_active: true })
  assert.equal('key' in category, false)
  const answer = { category_id: '2', question: ' ¿? ', answer: ' Sí ', question_pt: '', answer_pt: 'Sim', sort_order: '', is_active: false }
  assert.deepEqual(answerPayload(answer), { category_id: 2, question: '¿?', answer: 'Sí', question_pt: null, answer_pt: 'Sim', sort_order: 0, is_active: false })
  assert.equal(answerProblem({ ...answer, category_id: '' }), 'Elige la categoría.')
  assert.equal(answerProblem({ ...answer, question: ' ' }), 'Escribe la pregunta y la respuesta en español.')
  assert.equal(answerProblem(answer), null)
  assert.deepEqual(byOrder([{ id: 2, sort_order: 1 }, { id: 1, sort_order: 1 }, { id: 3, sort_order: 0 }]).map((item) => item.id), [3, 1, 2])
})

test('H4: «Soporte» is in the menu group «Estudiantes», with its titles', () => {
  const group = adminNav.find((entry) => entry.label === 'Estudiantes')
  assert.ok(group.children.some((item) => item.to === '/support' && item.label === 'Soporte'))
  assert.ok(flattenNav(adminNav).some((item) => item.to === '/support'))
  assert.equal(getTitleFromPath('/support/settings'), 'Ajustes de soporte')
})

test('the support screens load on demand and poll only while the tab is visible', () => {
  const app = source('App.tsx')
  for (const page of ['StudentHelpPage', 'SupportPage', 'SupportSettingsPage']) assert.match(app, new RegExp(`const ${page} = lazyNamed`))
  assert.match(source('pages/student/StudentLoginPage.tsx'), /lazyNamed\(\(\) => import\('@\/components\/support\/LoginHelp'\)/)
  for (const hook of ['useStudentSupport', 'useStudentSupportUnread', 'useSupport']) {
    const code = source(`api/hooks/${hook}.ts`)
    const polls = code.match(/refetchInterval:/g)?.length ?? 0
    assert.ok(polls > 0, `${hook} polls`)
    assert.equal(code.match(/refetchIntervalInBackground: false/g)?.length, polls, hook)
  }
  // The public lookup shares a per-address limit (H10): it is never polled.
  assert.doesNotMatch(source('api/hooks/usePublicSupport.ts'), /refetchInterval/)
})

test('the lazy help copy has the same entries in es and pt-BR, none empty, with the same placeholders', async () => {
  const { HELP_COPY } = await import('../src/i18n/student/help.ts')
  const { es, 'pt-BR': pt } = HELP_COPY
  assert.deepEqual(Object.keys(pt), Object.keys(es))
  const slots = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort().join()
  for (const key of Object.keys(es)) {
    assert.ok(es[key].trim() && pt[key].trim(), key)
    assert.equal(slots(pt[key]), slots(es[key]), key)
  }
})

test('the history says in Spanish what happened, never an internal key', () => {
  const say = (kind, message = null) => eventText({ kind, message })
  assert.equal(say('opened'), 'Se abrió la consulta')
  assert.equal(say('replied'), 'Respondió quien consulta')
  assert.equal(say('reopened'), 'Se reabrió con una respuesta')
  assert.equal(say('answered'), 'Respondió')
  assert.equal(say('resolved'), 'Respondió y resolvió')
  assert.equal(say('closed'), 'Se cerró sola por falta de respuesta')
  assert.equal(say('moved', 'nuevo'), 'Pasó a «Nuevo»')
  assert.equal(say('moved', 'en_atencion'), 'Pasó a «En atención»')
  assert.equal(say('assigned', 'Rosa'), 'Quedó a cargo de Rosa')
  assert.equal(say('unassigned', 'Rosa'), 'Quedó sin responsable (antes: Rosa)')
  assert.equal(say('identity_confirmed'), 'Confirmó la identidad llamando al teléfono registrado')
  assert.equal(say('access_reset'), 'Restableció el acceso a la fecha de nacimiento')
  assert.equal(say('algo_nuevo'), 'Movimiento de la consulta')
})

test('a resolved ticket offers no confirmation nor reset', () => {
  const student = { phone: '700', account_state: 'active' }
  const base = { source: 'public', student, status: 'resuelto' }
  assert.equal(identity({ ...base, identity_confirmed: null }), 'resolved')
  assert.equal(identity({ ...base, identity_confirmed: { by: 'R', at: 'x' } }), 'resolved')
  assert.equal(identity({ ...base, status: 'nuevo', identity_confirmed: null }), 'to_confirm')
})

test('a group is made of public unresolved rows, with what the table showed, up to 100', () => {
  const row = (id, extra = {}) => ({ id, source: 'public', status: 'nuevo', last_message_id: id * 10, ...extra })
  assert.equal(canResolveInGroup(row(1)), true)
  assert.equal(canResolveInGroup(row(1, { source: 'portal' })), false)
  assert.equal(canResolveInGroup(row(1, { status: 'resuelto' })), false)
  const two = selectForGroup(new Map(), [row(1), row(2), row(3, { source: 'portal' })], true)
  assert.deepEqual([...two], [[1, 10], [2, 20]])
  // What was chosen keeps the message it showed then, even if a later read brings a newer one.
  assert.equal(selectForGroup(two, [row(1, { last_message_id: 99 })], true).get(1), 10)
  assert.deepEqual([...selectForGroup(two, [row(1)], false)], [[2, 20]])
  const many = selectForGroup(new Map(), Array.from({ length: 130 }, (_, index) => row(index + 1)), true)
  assert.equal(many.size, BULK_LIMIT)
  assert.equal(BULK_LIMIT, 100)
})

test('pt-BR says «Registro» and «consulta», like the rest of the portal', async () => {
  const { HELP_COPY } = await import('../src/i18n/student/help.ts')
  for (const copy of Object.values(HELP_COPY)) {
    for (const [key, text] of Object.entries(copy)) assert.doesNotMatch(text, /Secretaria|chamado|ticket/i, key)
  }
  assert.doesNotMatch(source('i18n/student/pt-BR.ts'), /Secretaria|chamado/)
})
