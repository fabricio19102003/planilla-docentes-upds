import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'

import { expandMessages } from './check-student-i18n-source.mjs'
import { es } from '../src/i18n/student/es.ts'
import { ptBR } from '../src/i18n/student/pt-BR.ts'
import { loadStudentDictionary, makeTranslator } from '../src/i18n/student/core.ts'

// pt-BR is a lazy dictionary in the app; the checks load it up front.
await loadStudentDictionary('pt-BR')

// QA feedback 2026-12-14, student side: S3 shared confirmation dialog, S4 intensive enrollment copy, S5 blocked subjects, S8 group change notice.

const root = resolve(import.meta.dirname, '..')
const raw = (path) => readFileSync(resolve(root, path), 'utf8')
const read = (path) => expandMessages(raw(path))
const pt = makeTranslator('pt-BR')

const walk = (dir) => readdirSync(join(root, dir)).flatMap((name) => {
  const path = join(dir, name)
  return statSync(join(root, path)).isDirectory() ? walk(path) : /\.(ts|tsx)$/.test(name) ? [path] : []
})
const studentSources = [...walk('src/components/student'), ...walk('src/pages/student'), 'src/lib/studentIntensive.ts', 'src/lib/studentReenrollmentTypes.ts']

const { confirmSubmitSummary, cancelRequestSummary } = await import('../src/components/student/reenrollment/reenrollment-view.ts')
const { enrollmentConfirmSummary, enrollmentFeedback, ticketView } = await import('../src/lib/studentIntensive.ts')
const { blockedSubjectsView } = await import('../src/components/student/reenrollment/blocked-view.ts')
const { groupChangeNotice } = await import('../src/components/student/reenrollment/group-change.ts')

const course = (over = {}) => ({
  id: 3, term_code: 'VER/2027', subject: { id: 9, code: 'MED 330', name: 'Bioquímica' }, capacity: 30, enrolled: 12, free: 18,
  is_full: false, enrollment_starts_on: '2027-01-05', enrollment_ends_on: '2027-01-20', is_enrollment_open: true,
  theory_hours: 40, practice_hours: 20, status: 'open', price: { amount: 450, is_final: false }, teacher_name: 'Docente A',
  classes_start_on: '2027-01-25', classes_end_on: '2027-02-20', blocks: [], ...over,
})

// S3 ──────────────────────────────────────────────────────────────────────────────────────────────────────────

test('S3: one shared student dialog on the AlertDialog primitives: labelled, focus trap and Esc come from the primitive, pending blocks dismissal', () => {
  const code = raw('src/components/student/StudentConfirmDialog.tsx')
  assert.match(code, /from '@\/components\/ui\/alert-dialog'/)
  assert.match(code, /AlertDialogPrimitive\.Popup/)
  assert.match(code, /AlertDialogPrimitive\.Title/)
  assert.match(code, /AlertDialogPrimitive\.Description/)
  assert.match(code, /student-scope/, 'it is portaled, so it carries the student scope itself')
  assert.match(code, /data-tone=\{summary\.tone\}/)
  assert.match(code, /aria-hidden="true"/, 'the tone icon is decorative')
  assert.match(code, /if \(!open && !pending\) onCancel\(\)/, 'Esc and the backdrop are ignored while the action runs')
  assert.match(code, /disabled=\{pending\}/)
  assert.match(code, /autoFocus|initialFocus/, 'focus lands on a safe control, not the destructive one by accident')
  assert.match(code, /import '@\/styles\/student\/confirm\.css'/)
})

test('S3: the dialog css has the tones, the enter/exit transition with reduced motion, the phone bottom sheet and a focus ring', () => {
  const css = raw('src/styles/student/confirm.css')
  for (const tone of ['primary', 'warning', 'danger']) assert.ok(css.includes(`[data-tone='${tone}']`), tone)
  assert.match(css, /data-starting-style/)
  assert.match(css, /data-ending-style/)
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*transition: none/)
  assert.match(css, /@media \(max-width: 39\.99rem\)[\s\S]*border-radius: 1\.5rem 1\.5rem 0 0/, 'bottom sheet on phones')
  assert.match(css, /safe-area-inset-bottom/)
  assert.match(css, /:focus-visible/)
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b/i, 'colors come from the tokens')
})

test('S3: every confirmation of the student portal uses the shared dialog; the old ones are gone', () => {
  for (const file of studentSources) {
    const code = raw(file)
    assert.doesNotMatch(code, /ConfirmAlertDialog|ConfirmActionDialog|window\.confirm/, `${file} still uses an old confirmation`)
    if (file !== 'src/components/student/reenrollment/ConfirmSendDialog.tsx') assert.doesNotMatch(code, /ConfirmSendDialog/, file)
  }
  assert.match(raw('src/pages/student/StudentReenrollmentPage.tsx'), /<StudentConfirmDialog\b[\s\S]*<StudentConfirmDialog\b/, 'send and cancel')
  assert.match(raw('src/pages/student/StudentIntensivePage.tsx'), /<StudentConfirmDialog\b/)
})

test('S3: the summaries carry tone, icon, title, description, what changes and what happens next, in both languages', () => {
  const send = confirmSubmitSummary({ kind: 'enviada', semester: 4, groupLabel: 'M-01 · Mañana', extras: [], total: '8.250 Bs', plan: null })
  assert.deepEqual([send.tone, send.icon, send.title, send.confirmLabel], ['primary', 'send', 'Enviar solicitud', 'Enviar solicitud'])
  assert.equal(send.description, es['rm.confirmDesc'])
  assert.ok(send.rows.length >= 4 && send.consequence.length > 0)
  const save = confirmSubmitSummary({ kind: 'guardada', semester: 4, groupLabel: 'M-01', extras: [], total: '1 Bs' })
  assert.deepEqual([save.tone, save.icon], ['primary', 'save'])

  const cancel = cancelRequestSummary({ term_code: 'I/2027', main_group: { code: 'M-01' } })
  assert.deepEqual([cancel.tone, cancel.icon, cancel.title, cancel.confirmLabel], ['danger', 'cancel', 'Anular solicitud', 'Anular solicitud'])
  assert.deepEqual(cancel.rows, [{ label: 'Período', value: 'I/2027' }, { label: 'Grupo', value: 'M-01' }])
  assert.equal(cancel.description, es['dlg.review'])
  assert.equal(cancelRequestSummary({ term_code: 'I/2027', main_group: { code: 'M-01' } }, pt).title, ptBR['rm.cancelButton'])

  const enroll = enrollmentConfirmSummary(course(), 'enroll')
  assert.deepEqual([enroll.tone, enroll.icon, enroll.title, enroll.confirmLabel], ['primary', 'enroll', 'Solicitar inscripción', 'Enviar solicitud'])
  assert.deepEqual(enroll.rows.map((row) => row.label), ['Materia', 'Período', 'Clases', 'Precio'])
  assert.equal(enroll.rows[0].value, 'MED 330 · Bioquímica')
  const out = enrollmentConfirmSummary(course(), 'cancel')
  assert.deepEqual([out.tone, out.icon, out.title, out.confirmLabel], ['danger', 'cancel', 'Cancelar inscripción', 'Cancelar inscripción'])
  assert.equal(enrollmentConfirmSummary(course(), 'enroll', pt).confirmLabel, ptBR['courses.enrollConfirm'])
  assert.notEqual(enrollmentConfirmSummary(course(), 'enroll', pt).consequence, enroll.consequence)
})

// S4 ──────────────────────────────────────────────────────────────────────────────────────────────────────────

test('S4: after sending the enrollment the student reads an info message, never «Quedaste inscrito»', () => {
  const sent = enrollmentFeedback('enroll')
  assert.deepEqual(sent, {
    tone: 'info',
    text: 'Enviaste tu solicitud de inscripción. Registro la revisará y te avisaremos cuando la confirme.',
  })
  assert.equal(enrollmentFeedback('enroll', pt).text, ptBR['courses.requestSent'])
  assert.match(ptBR['courses.requestSent'], /solicitação de inscrição/)
  assert.deepEqual(enrollmentFeedback('cancel'), { tone: 'success', text: 'Cancelaste tu inscripción.' })
  const page = raw('src/pages/student/StudentIntensivePage.tsx')
  assert.match(page, /enrollmentFeedback\(/)
  assert.doesNotMatch(page, /enrolledOk/)
  assert.match(page, /<Alert variant=\{feedback\.tone\} role="status"/)
})

test('S4: no student source or dictionary promises the enrollment before Registro confirms it', () => {
  const promise = /quedaste inscrit|quedas inscrit|ya est[aá]s inscrit|ficou inscrit|foi inscrit|voc[eê] est[aá] inscrit[oa] no curso/i
  for (const [lang, dictionary] of [['es', es], ['pt-BR', ptBR]]) {
    for (const [key, value] of Object.entries(dictionary)) assert.doesNotMatch(value, promise, `${lang} ${key}`)
  }
  for (const file of studentSources) assert.doesNotMatch(raw(file), promise, file)
  assert.ok(!('courses.enrolledOk' in es) && !('courses.enrolledOk' in ptBR), 'the green «enrolled» message is gone from both dictionaries')
})

test('S4: the dialog, the ticket and the review copy say «Registro revisará» and keep «En revisión» until realizada', () => {
  assert.match(es['courses.enrollConsequence'], /Registro revisará tu solicitud/)
  assert.match(es['courses.enrollConsequence'], /te avisaremos cuando la confirme/)
  assert.match(es['ci.hint.pendiente'], /Registro (está revisando|revisará)/)
  assert.doesNotMatch(es['ci.hint.pendiente'], /completó tu inscripción\. La completa/)
  assert.equal(es['request.pendiente'], 'En revisión')
  const view = ticketView({ ...course(), enrollment: { id: 70, status: 'pendiente', observation: null, payment: { status: 'pendiente', amount: 450 }, enrolled_at: '2027-01-06T12:00:00Z' } })
  assert.equal(view.label, 'En revisión')
  assert.equal(view.hint, es['ci.hint.pendiente'])
  assert.equal(es['ci.ticket.enrolledOn'], 'Solicitud enviada el {date}')
  assert.match(ptBR['ci.ticket.enrolledOn'], /Solicitação enviada em \{date\}/)
})

// S5 ──────────────────────────────────────────────────────────────────────────────────────────────────────────

const blocked = [
  { code: 'MRF 0300', name: 'Fisiopatología', semester: 4, missing: ['MRF 0110'] },
  { code: 'FAR 0400', name: 'Farmacología', semester: 5, missing: ['MRF 0110', 'LIN 0130', 'ZZZ 9999'] },
]
const known = [
  { code: 'MRF 0110', name: 'Anatomía Humana I', semester: 1, is_elective: false },
  { code: 'LIN 0130', name: 'Lingüística', semester: 2, is_elective: false },
]
const offered = [course({ id: 5, term_code: 'INV/2027', subject: { id: 1, code: 'MRF 0110', name: 'Anatomía Humana I' } })]

test('S5: blocked subjects become a section view: count, each subject and its missing prerequisites as chips with code, name and state', () => {
  const view = blockedSubjectsView(blocked, { recursado: known.slice(0, 1), pending: known.slice(1), known, courses: [] })
  assert.equal(view.count, 2)
  assert.equal(view.title, 'Materias bloqueadas (2)')
  assert.equal(view.items.length, 2)
  const [first, second] = view.items
  assert.deepEqual([first.code, first.name, first.semesterLabel], ['MRF 0300', 'Fisiopatología', 'semestre 4'])
  assert.deepEqual(first.prerequisites, [{ code: 'MRF 0110', name: 'Anatomía Humana I', state: 'recursado', stateLabel: 'Por recursar' }])
  assert.equal(first.explanation, 'No puedes cursarla todavía porque aún no aprobaste su requisito.')
  assert.equal(first.nextStep, 'Aprueba Anatomía Humana I para poder llevarla.')
  assert.deepEqual(second.prerequisites.map((p) => [p.code, p.name, p.state, p.stateLabel]), [
    ['MRF 0110', 'Anatomía Humana I', 'recursado', 'Por recursar'],
    ['LIN 0130', 'Lingüística', 'pendiente', 'Pendiente'],
    ['ZZZ 9999', null, 'missing', 'Sin aprobar'],
  ])
  assert.equal(second.explanation, 'No puedes cursarla todavía porque aún no aprobaste sus requisitos.')
  assert.equal(second.nextStep, 'Aprueba Anatomía Humana I, Lingüística y ZZZ 9999 para poder llevarla.')
  assert.equal(first.intensive, null)
})

test('S5: an intensive course offered for a missing prerequisite adds the link to «Cursos de verano e invierno»', () => {
  const view = blockedSubjectsView(blocked, { recursado: [], pending: [], known, courses: offered })
  assert.deepEqual(view.items[0].intensive, { to: '/estudiante/intensivos', label: 'Hay un curso de invierno para Anatomía Humana I', season: 'winter' })
  assert.equal(view.items[1].intensive?.label, 'Hay un curso de invierno para Anatomía Humana I')
  const summer = blockedSubjectsView(blocked, { recursado: [], pending: [], known, courses: [course({ subject: { id: 1, code: 'MRF 0110', name: 'Anatomía Humana I' } })] })
  assert.equal(summer.items[0].intensive?.label, 'Hay un curso de verano para Anatomía Humana I')
  const closed = blockedSubjectsView(blocked, { recursado: [], pending: [], known, courses: [{ ...offered[0], status: 'closed' }] })
  assert.equal(closed.items[0].intensive, null, 'a closed course is not an offer')
  const ptView = blockedSubjectsView(blocked, { recursado: [], pending: [], known, courses: offered }, pt)
  assert.equal(ptView.title, 'Disciplinas bloqueadas (2)')
  assert.equal(ptView.items[0].intensive?.label, 'Há um curso de inverno para Anatomía Humana I')
  assert.match(ptView.items[0].nextStep, /^Aprove Anatomía Humana I para poder cursá-la\.$/)
  assert.equal(blockedSubjectsView([], { recursado: [], pending: [], known, courses: offered }).count, 0)
})

test('S5: the page renders the section with a lock icon, chips and the intensive hint; the courses are read only when something is blocked', () => {
  const component = raw('src/components/student/reenrollment/BlockedSubjects.tsx')
  assert.match(component, /\bLock\b/)
  assert.match(component, /blockedSubjectsView\(/)
  assert.match(component, /<Link to=\{item\.intensive\.to\}/)
  assert.match(component, /rm-blocked-chip/)
  const css = raw('src/styles/student/reenrollment.css')
  assert.match(css, /\.rm-blocked-chip\b/)
  assert.match(css, /\.rm-blocked-card\b/)
  const page = raw('src/pages/student/StudentReenrollmentPage.tsx')
  assert.match(page, /useStudentIntensiveCourses\(blocked\.length > 0\)/)
  assert.match(raw('src/api/hooks/useStudentPortal.ts'), /export function useStudentIntensiveCourses\(enabled = true\)/)
})

// S8 ──────────────────────────────────────────────────────────────────────────────────────────────────────────

const change = { from_code: 'T-01', to_code: 'M-02', to_shift: 'M', reason: 'El grupo T-01 se quedó sin cupos.', changed_at: '2027-01-14T15:30:00' }

test('S8: «Registro te cambió al grupo {to_code} · {turno}» with the reason and the date, info tone', () => {
  assert.deepEqual(groupChangeNotice(change), {
    tone: 'info',
    title: 'Registro te cambió al grupo M-02 · Mañana',
    from: 'Antes estabas en el grupo T-01.',
    reasonLabel: 'Motivo',
    reason: 'El grupo T-01 se quedó sin cupos.',
    date: '14/01/2027',
  })
  const ptNotice = groupChangeNotice({ ...change, to_shift: 'N' }, pt)
  assert.equal(ptNotice?.title, 'O Registro mudou você para o grupo M-02 · Noite')
  assert.equal(ptNotice?.reasonLabel, 'Motivo')
  assert.equal(groupChangeNotice(null), null)
  assert.equal(groupChangeNotice(undefined), null)
  assert.equal(groupChangeNotice({ ...change, reason: '  ', changed_at: null })?.reason, null)
  assert.equal(groupChangeNotice({ ...change, changed_at: null })?.date, null)
})

test('S8: the request type carries group_change and both the page and the completed view show the notice', () => {
  assert.match(raw('src/lib/studentReenrollmentTypes.ts'), /group_change\?: GroupChange \| null/)
  assert.match(raw('src/lib/studentReenrollmentTypes.ts'), /export interface GroupChange \{[^}]*from_code: string[^}]*to_code: string[^}]*to_shift: string[^}]*reason: string[^}]*changed_at: string/)
  const notice = raw('src/components/student/reenrollment/GroupChangeNotice.tsx')
  assert.match(notice, /groupChangeNotice\(/)
  assert.match(notice, /<Alert variant=\{view\.tone\} role="status"/)
  assert.match(raw('src/components/student/reenrollment/CompletedView.tsx'), /<GroupChangeNotice\b/)
  assert.match(raw('src/pages/student/StudentReenrollmentPage.tsx'), /<GroupChangeNotice\b/)
})

test('all the new copy exists in both languages with the same placeholders', () => {
  const keys = Object.keys(es).filter((key) => /^(blocked\.|dlg\.|courses\.(requestSent|enrollConfirm)|groupChange\.)/.test(key))
  assert.ok(keys.length >= 15, `found ${keys.length}`)
  const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort().join(',')
  for (const key of keys) assert.equal(placeholders(ptBR[key] ?? ''), placeholders(es[key]), key)
  assert.ok(!/[áéíóú]s\b/.test(es['blocked.next']), 'neutral Spanish')
})
