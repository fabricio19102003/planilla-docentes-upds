import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import {
  EXAMS_DOCENTE_PATH,
  EXAMS_FAILED_MESSAGE,
  EXAMS_STAFF_PATH,
  EXAMS_STUDENT_PATH,
  EXAMS_UNAVAILABLE_MESSAGE,
  examsHandoffFailure,
  examsHandoffUrl,
  staffExamsMessage,
} from '../src/lib/examsHandoff.ts'
import { adminNav, docenteNav, getDocenteNavItems, getTitleFromPath } from '../src/lib/navigation.ts'
import { es } from '../src/i18n/student/es.ts'
import { ptBR } from '../src/i18n/student/pt-BR.ts'

// Exams SSO S3: "Exámenes" entry points that ask SIPAD for a ticketed URL and navigate to it.

const root = resolve(import.meta.dirname, '..')
const read = (path) => readFileSync(resolve(root, path), 'utf8')

test('the handoff URL must be an http(s) address, nothing else is ever navigated to', () => {
  assert.equal(examsHandoffUrl({ url: 'https://examenes.example.edu/sso#ticket=abc.def.ghi' }), 'https://examenes.example.edu/sso#ticket=abc.def.ghi')
  assert.equal(examsHandoffUrl({ url: 'http://localhost:5174/sso#ticket=x' }), 'http://localhost:5174/sso#ticket=x')
  for (const bad of [undefined, null, {}, { url: '' }, { url: 42 }, { url: 'javascript:alert(1)' }, { url: 'data:text/html,x' }, { url: '/sso#ticket=x' }]) {
    assert.equal(examsHandoffUrl(bad), null, JSON.stringify(bad))
  }
})

test('503 is "not configured", every other failure is a plain failure', () => {
  assert.equal(examsHandoffFailure({ response: { status: 503 } }), 'unavailable')
  for (const other of [{ response: { status: 500 } }, { response: { status: 403 } }, new Error('Network Error'), undefined, null]) {
    assert.equal(examsHandoffFailure(other), 'failed')
  }
  assert.equal(staffExamsMessage({ response: { status: 503 } }), EXAMS_UNAVAILABLE_MESSAGE)
  assert.equal(staffExamsMessage(new Error('boom')), EXAMS_FAILED_MESSAGE)
  assert.doesNotMatch(`${EXAMS_UNAVAILABLE_MESSAGE} ${EXAMS_FAILED_MESSAGE}`, /503|ticket|JWT|ES256|PEM/i, 'plain language, no jargon')
})

test('"Exámenes" is in the admin navigation (/examenes) and in the teacher navigation (/portal/examenes)', () => {
  const adminItems = adminNav.flatMap((entry) => ('children' in entry ? entry.children : [entry]))
  assert.deepEqual(adminItems.filter((item) => item.to === EXAMS_STAFF_PATH).map((item) => item.label), ['Exámenes'])
  const docenteItems = docenteNav.flatMap((entry) => ('children' in entry ? entry.children : [entry]))
  assert.deepEqual(docenteItems.filter((item) => item.to === EXAMS_DOCENTE_PATH).map((item) => item.label), ['Exámenes'])
  assert.ok(getDocenteNavItems(false).some((item) => item.to === EXAMS_DOCENTE_PATH), 'also without a retention letter')
  assert.equal(getTitleFromPath(EXAMS_STAFF_PATH), 'Exámenes')
  assert.equal(getTitleFromPath(EXAMS_DOCENTE_PATH), 'Exámenes')
})

test('student portal copy exists in Spanish and Portuguese and the nav lists the exams destination', () => {
  for (const key of ['nav.exams', 'exams.title', 'exams.opening', 'exams.error.unavailable', 'exams.error.generic', 'exams.retry', 'exams.back']) {
    assert.ok(es[key], `es ${key}`)
    assert.ok(ptBR[key], `pt-BR ${key}`)
  }
  assert.match(read('src/pages/student/StudentPortalLayout.tsx'), new RegExp(`to: '${EXAMS_STUDENT_PATH}', label: 'nav.exams'`))
})

test('routes: /examenes is protected for any staff role and remembers where to come back to; /estudiante/examenes is inside the student shell', () => {
  const app = read('src/App.tsx')
  assert.match(app, /<Route\s+path="\/examenes"\s+element=\{\s*<ProtectedRoute returnTo="\/examenes">\s*<ExamsHandoffPage \/>\s*<\/ProtectedRoute>/)
  assert.doesNotMatch(app, /path="\/examenes"[\s\S]{0,200}requiredRole/, 'both admin and docente may open it')
  const studentShell = app.slice(app.indexOf('<Route path="/estudiante" element={<StudentPortalLayout />}>'))
  assert.match(studentShell, /path="\/estudiante\/examenes" element=\{<StudentExamsPage \/>\}[\s\S]*path="\/estudiante\/\*"/, 'before the 404')

  const protectedRoute = read('src/components/auth/ProtectedRoute.tsx')
  assert.match(protectedRoute, /sessionStorage\.setItem\(AUTH_RETURN_URL_KEY, to\)/)
  const client = read('src/api/client.ts')
  assert.match(client, /pathname === '\/examenes'\) return returnUrl/, 'login hands both roles back to /examenes')
})

test('both pages call their own handoff once on load, then assign the returned URL', () => {
  const hooks = read('src/api/hooks/useExams.ts')
  assert.match(hooks, /api\.post\('\/integrations\/exams\/handoff'\)/)
  assert.match(hooks, /studentApi\.post\('\/exams\/handoff'\)/)
  assert.match(hooks, /examsHandoffUrl\(/)

  for (const [path, hook] of [
    ['src/pages/ExamsHandoffPage.tsx', 'useStaffExamsHandoff'],
    ['src/pages/student/StudentExamsPage.tsx', 'useStudentExamsHandoff'],
  ]) {
    const page = read(path)
    assert.match(page, new RegExp(`${hook}\\(\\)`), `${path} uses ${hook}`)
    assert.match(page, /window\.location\.assign\(url\)/, `${path} navigates to the returned URL`)
    assert.match(page, /started\.current/, `${path} asks for a single ticket per visit`)
    assert.match(page, /onRetry=\{open\}/, `${path} can retry`)
  }
})
