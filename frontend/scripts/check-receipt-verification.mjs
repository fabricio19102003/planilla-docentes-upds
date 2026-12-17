import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import { loadStudentDictionary, makeTranslator } from '../src/i18n/student/core.ts'

// pt-BR is a lazy dictionary in the app; the checks load it up front.
await loadStudentDictionary('pt-BR')
import { invalidVerification, unavailableVerification, verificationView } from '../src/pages/public/receipt-verification-view.ts'

// qa-round S4: the public page a QR scan opens: «Comprobante válido» with the receipt, or «Comprobante no válido o ya no vigente».

const root = resolve(import.meta.dirname, '..')
const read = (path) => readFileSync(resolve(root, path), 'utf8')
const pt = makeTranslator('pt-BR')

const payload = {
  valid: true,
  term: 'I/2027',
  student: { full_name: 'Valeria Mamani', document_number: '9876543' },
  target_semester: 4,
  main_group: { code: 'M-02', shift: 'M' },
  completed_at: '2027-01-14T10:00:00',
  subjects: {
    regular: [{ code: 'FUN 0400', name: 'Fisiología II' }, { code: 'INF 0410', name: 'Informática II' }],
    recursado: [{ code: 'LIN 0130', name: 'Lingüística' }],
    pendiente: [],
  },
  plans: {
    semester: { category: 'desafio', label: 'Beca Desafío', cuota: 1320, cuotas: 5, total: 6600, counted_subjects: 3 },
    reprobadas: { subjects: 1, charged: 1, cuota: 240, cuotas: 5, total: 1200 },
  },
  verification_code: 'A7K2-9QXM',
}

test('a valid receipt reads «Comprobante válido» with the UPDS Cobija identity and the verification code', () => {
  const view = verificationView(payload)
  assert.equal(view.title, 'Comprobante válido')
  assert.equal(view.identity, 'UPDS Cobija')
  assert.equal(view.codeLabel, 'Código de verificación')
  assert.equal(view.code, 'A7K2-9QXM')
  assert.match(view.hint, /Registro/)
})

test('the valid receipt lists the term, student, document, semester, group and completed date', () => {
  const view = verificationView(payload)
  assert.deepEqual(view.rows.map((row) => [row.key, row.label, row.value]), [
    ['term', 'Período', 'I/2027'],
    ['student', 'Estudiante', 'Valeria Mamani'],
    ['document', 'Documento', '9876543'],
    ['semester', 'Semestre', '4'],
    ['group', 'Grupo principal', 'M-02 · Mañana'],
    ['completed', 'Fecha de realización', '14/01/2027'],
  ])
})

test('the subjects are listed by kind with their code, the empty kinds are left out, and the plans carry their cuotas', () => {
  const view = verificationView(payload)
  assert.deepEqual(view.sections.map((section) => [section.kind, section.title, section.subjects.map((subject) => `${subject.code} ${subject.name}`)]), [
    ['regular', 'Materias regulares', ['FUN 0400 Fisiología II', 'INF 0410 Informática II']],
    ['recursado', 'Materias recursadas', ['LIN 0130 Lingüística']],
  ])
  assert.deepEqual(view.plans.map((line) => [line.label, line.formula]), [
    ['Beca Desafío (20%)', '5 cuotas × 1.320 Bs = 6.600 Bs'], ['Materias reprobadas (1)', '5 cuotas × 240 Bs = 1.200 Bs'],
  ])
  assert.equal(view.planTotal, '7.800 Bs')
  const noPlans = verificationView({ ...payload, plans: { semester: payload.plans.semester, reprobadas: null } })
  assert.equal(noPlans.plans.length, 1)
  assert.equal(noPlans.planTotal, '6.600 Bs')
})

test('the valid page speaks Portuguese when the portal is in Portuguese', () => {
  const view = verificationView(payload, pt)
  assert.equal(view.title, 'Comprovante válido')
  assert.equal(view.rows[0].label, 'Período')
  assert.equal(view.rows[4].label, 'Turma principal')
  assert.equal(view.sections[0].title, 'Disciplinas regulares')
})

test('an invalid or no longer valid receipt says so in red terms, never which part failed', () => {
  const view = invalidVerification()
  assert.equal(view.title, 'Comprobante no válido o ya no vigente')
  assert.match(view.body, /Registro/)
  assert.doesNotMatch(`${view.title} ${view.body}`, /firma|token|existe|id\b/i, 'it never reveals why or whether the id exists')
  assert.equal(invalidVerification(pt).title, 'Comprovante inválido ou não mais vigente')
})

test('a failed check (network, server) is not branded as an invalid receipt', () => {
  const view = unavailableVerification()
  assert.notEqual(view.title, invalidVerification().title)
  assert.match(view.title, /No pudimos verificar/)
})

test('the page route is public: outside ProtectedRoute and outside the student portal guard', () => {
  const app = read('src/App.tsx')
  const route = app.indexOf('path="/verificar/rematricula/:token"')
  assert.ok(route > 0, 'the route exists')
  assert.match(app, /const ReceiptVerificationPage = lazyNamed\(\(\) => import\('\.\/pages\/public\/ReceiptVerificationPage'\), 'ReceiptVerificationPage'\)/)
  const line = app.slice(route, app.indexOf('\n', route))
  assert.match(line, /<ReceiptVerificationPage \/>/)
  // The ProtectedRoute wrappers and the student layout come after, as siblings: nothing wraps the route.
  assert.ok(route < app.indexOf('<ProtectedRoute', app.indexOf('<Routes>')), 'before the first protected route')
  assert.ok(route < app.indexOf('element={<StudentPortalLayout />}') || route > app.indexOf('</Route>', app.indexOf('element={<StudentPortalLayout />}')), 'not a child of the student portal layout')
})

test('the hook calls the public endpoint with a plain client: no auth header, no student session, 404 is the invalid state', () => {
  const hook = read('src/api/hooks/useReceiptVerification.ts')
  assert.match(hook, /import axios from 'axios'/)
  assert.doesNotMatch(hook, /studentApi|STUDENT_TOKEN_KEY|localStorage|Authorization|\bapi\b from/, 'no session of any kind')
  assert.match(hook, /\/api\/public\/reenrollment-receipts\/\$\{encodeURIComponent\(token\)\}/)
  assert.match(hook, /status === 404/)
  assert.match(hook, /retry: false/)
  assert.doesNotMatch(hook, /console\./)
})

test('the page shows loading, valid and invalid states, is mobile first and never writes to the console', () => {
  const page = read('src/pages/public/ReceiptVerificationPage.tsx')
  assert.match(page, /useParams\(/)
  assert.match(page, /useReceiptVerification\(/)
  assert.match(page, /role="status"/, 'loading is announced')
  assert.match(page, /data-state="valid"/)
  assert.match(page, /data-state="invalid"/)
  assert.match(page, /data-state="unavailable"/)
  assert.match(page, /CircleCheck/)
  assert.match(page, /CircleX|OctagonX|ShieldX/)
  assert.doesNotMatch(page, /console\./)
  assert.doesNotMatch(page, /document\.title\s*=.*(token|student)/)
  const css = read('src/styles/student/verification.css')
  assert.match(css, /\.rv-hero\[data-state='valid'\][^{]*\{[^}]*(--sp-fill-ok|--sp-ok)/, 'green')
  assert.match(css, /\.rv-hero\[data-state='invalid'\][^{]*\{[^}]*(--sp-fill-bad|--sp-bad)/, 'red')
  assert.match(css, /@media \(min-width: [^)]+\)/, 'mobile first: wider layouts are the media queries')
  assert.doesNotMatch(css, /@media \(max-width/, 'no desktop-first overrides')
})

test('the dictionaries carry every verification key in es and pt-BR', () => {
  const es = read('src/i18n/student/es.ts')
  const ptBR = read('src/i18n/student/pt-BR.ts')
  for (const key of ['verify.title.valid', 'verify.title.invalid', 'verify.title.unavailable', 'verify.identity', 'verify.code', 'verify.loading', 'verify.row.term', 'verify.row.student', 'verify.row.document', 'verify.row.semester', 'verify.row.group', 'verify.row.completed', 'verify.plans', 'verify.retry']) {
    assert.ok(es.includes(`"${key}":`), `es ${key}`)
    assert.ok(ptBR.includes(`"${key}":`), `pt-BR ${key}`)
  }
})
