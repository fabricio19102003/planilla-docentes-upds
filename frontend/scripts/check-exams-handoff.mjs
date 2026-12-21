import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import {
  EXAMS_BACK_WINDOW_MS,
  EXAMS_DOCENTE_PATH,
  EXAMS_FAILED_MESSAGE,
  EXAMS_SENT_KEY,
  EXAMS_STAFF_PATH,
  EXAMS_STUDENT_PATH,
  EXAMS_UNAVAILABLE_MESSAGE,
  EXAMS_UNREACHABLE_MESSAGE,
  ExamsUnreachableError,
  clearHandoffSent,
  examsHandoffFailure,
  examsHandoffUrl,
  examsOrigin,
  handoffHints,
  markHandoffSent,
  probeExamsOrigin,
  staffExamsMessage,
  wasHandoffSentRecently,
} from '../src/lib/examsHandoff.ts'
import { adminNav, adminQuickAccess, docenteNav, getDocenteNavItems, getTitleFromPath } from '../src/lib/navigation.ts'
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

test('both pages call their own handoff once on load, then replace the history entry with the returned URL', () => {
  const hooks = read('src/api/hooks/useExams.ts')
  assert.match(hooks, /api\.post\('\/integrations\/exams\/handoff', /)
  assert.match(hooks, /studentApi\.post\('\/exams\/handoff', /)
  assert.match(hooks, /examsHandoffUrl\(/)

  for (const [path, hook] of [
    ['src/pages/ExamsHandoffPage.tsx', 'useStaffExamsHandoff'],
    ['src/pages/student/StudentExamsPage.tsx', 'useStudentExamsHandoff'],
  ]) {
    const page = read(path)
    assert.match(page, new RegExp(`${hook}\\(\\)`), `${path} uses ${hook}`)
    assert.match(page, /window\.location\.replace\(url\)/, `${path} replaces its history entry with the exam system`)
    assert.doesNotMatch(page, /location\.assign/, `${path} never leaves a Back loop behind`)
    assert.match(page, /started\.current/, `${path} asks for a single ticket per visit`)
    assert.match(page, /onRetry=\{retry\}/, `${path} can retry`)
  }
})

// ---- UPDS Cobija S3: Back never loops ------------------------------------------------------------------------------

const memoryStorage = (initial = {}) => {
  const data = new Map(Object.entries(initial))
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => void data.set(key, String(value)),
    removeItem: (key) => void data.delete(key),
    data,
  }
}

test('S3: a handoff stamp keeps a short memory of the last send', () => {
  assert.equal(EXAMS_SENT_KEY, 'sipad.exams.sent')
  const storage = memoryStorage()
  assert.equal(wasHandoffSentRecently(storage, 1_000_000), false, 'nothing sent yet')
  markHandoffSent(storage, 1_000_000)
  assert.equal(wasHandoffSentRecently(storage, 1_000_000 + 1_000), true)
  assert.equal(wasHandoffSentRecently(storage, 1_000_000 + EXAMS_BACK_WINDOW_MS - 1), true)
  assert.equal(wasHandoffSentRecently(storage, 1_000_000 + EXAMS_BACK_WINDOW_MS), false, 'the window closes')
  clearHandoffSent(storage)
  assert.equal(wasHandoffSentRecently(storage, 1_000_000 + 1_000), false)
})

test('S3: garbage, a future stamp or a blocked storage never block the redirect', () => {
  for (const raw of ['', 'soon', '-5', 'NaN', String(2_000_000)]) {
    assert.equal(wasHandoffSentRecently(memoryStorage({ [EXAMS_SENT_KEY]: raw }), 1_000_000), false, raw)
  }
  const blocked = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') }, removeItem: () => { throw new Error('blocked') } }
  assert.equal(wasHandoffSentRecently(blocked, 1_000_000), false)
  assert.doesNotThrow(() => markHandoffSent(blocked, 1_000_000))
  assert.doesNotThrow(() => clearHandoffSent(blocked))
  assert.equal(wasHandoffSentRecently(null, 1_000_000), false)
})

test('S3: coming back shows a card with «Ir a Exámenes» and «Volver a mi portal» instead of sending again', () => {
  const card = read('src/components/exams/ExamsHandoffCard.tsx')
  const staff = read('src/pages/ExamsHandoffPage.tsx')
  const student = read('src/pages/student/StudentExamsPage.tsx')
  assert.match(card, /returning/)
  for (const [path, page] of [['admin', staff], ['student', student]]) {
    assert.match(page, /wasHandoffSentRecently\(/, `${path} checks the stamp before sending`)
    assert.match(page, /markHandoffSent\(/, `${path} stamps what it sent`)
    assert.match(page, /clearHandoffSent\(/, `${path} forgets the stamp when the person chooses to go`)
  }
  assert.match(staff, /openLabel="Ir a Exámenes"/)
  assert.match(staff, /backToPortalLabel="Volver a mi portal"/)
  assert.match(student, /t\('exams\.go'\)/)
  assert.match(student, /t\('exams\.backToPortal'\)/)
  assert.equal(es['exams.go'], 'Ir a Exámenes')
  assert.equal(es['exams.backToPortal'], 'Volver a mi portal')
  assert.equal(ptBR['exams.go'], 'Ir para Provas')
  assert.equal(ptBR['exams.backToPortal'], 'Voltar ao meu portal')
  for (const key of ['exams.returning', 'exams.error.offline']) {
    assert.ok(es[key], `es ${key}`)
    assert.ok(ptBR[key], `pt-BR ${key}`)
  }
})

// ---- UPDS Cobija S4: «Exámenes» without expanding a group ---------------------------------------------------------

test('S4: the admin sees «Exámenes» in the quick access, and it is still in «Académico»', () => {
  assert.deepEqual(adminQuickAccess.map((item) => [item.label, item.to]).at(-1), ['Exámenes', EXAMS_STAFF_PATH])
  const academic = adminNav.find((entry) => 'children' in entry && entry.label === 'Académico')
  assert.ok(academic.children.some((item) => item.to === EXAMS_STAFF_PATH))
  // The quick access is one row of icon links (M11): every entry, «Exámenes» included, shares it and keeps its label for readers.
  assert.match(read('src/components/layout/Sidebar.tsx'), /<div className="flex gap-1\.5 px-3">[\s\S]*?<span className="sr-only">\{item\.label\}<\/span>/, 'the quick access is one row with named links')
})

// ---- UPDS Cobija S5: availability and copy ------------------------------------------------------------------------

test('S5: the origin of the exam system is probed, never the ticket', () => {
  assert.equal(examsOrigin('https://examenes.example.edu/sso#ticket=abc.def'), 'https://examenes.example.edu')
  assert.equal(examsOrigin('http://localhost:5174/sso#ticket=x'), 'http://localhost:5174')
  assert.equal(examsOrigin('nonsense'), null)
})

test('S5: reachable means any answer; a refused connection or a timeout means not reachable', async () => {
  const seen = []
  const answers = async (url, init) => {
    seen.push({ url, mode: init.mode, cache: init.cache })
    return { type: 'opaque', status: 0 }
  }
  assert.equal(await probeExamsOrigin('https://examenes.example.edu/sso#ticket=secret', answers, 50), true)
  assert.deepEqual(seen, [{ url: 'https://examenes.example.edu/', mode: 'no-cors', cache: 'no-store' }])
  assert.ok(!JSON.stringify(seen).includes('secret'), 'the ticket never leaves in the probe')

  const refuses = async () => { throw new TypeError('Failed to fetch') }
  assert.equal(await probeExamsOrigin('https://examenes.example.edu/sso#ticket=x', refuses, 50), false)

  const hangs = (url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted'))))
  const started = Date.now()
  assert.equal(await probeExamsOrigin('https://examenes.example.edu/sso#ticket=x', hangs, 40), false)
  assert.ok(Date.now() - started < 1000, 'gives up after the short timeout')
  assert.equal(await probeExamsOrigin('nonsense', answers, 50), false)
})

test('S5: «El sistema de exámenes no está disponible…» comes with retry and back, in the staff voice and the student language', () => {
  const error = new ExamsUnreachableError()
  assert.equal(examsHandoffFailure(error), 'unreachable')
  assert.equal(examsHandoffFailure({ response: { status: 503 } }), 'unavailable', 'not configured stays its own case')
  assert.equal(staffExamsMessage(error), EXAMS_UNREACHABLE_MESSAGE)
  assert.match(EXAMS_UNREACHABLE_MESSAGE, /^El sistema de exámenes no está disponible/)
  assert.match(es['exams.error.offline'], /^El sistema de exámenes no está disponible/)
  assert.match(ptBR['exams.error.offline'], /^O sistema de provas não está disponível/)
  const student = read('src/pages/student/StudentExamsPage.tsx')
  assert.match(student, /'exams\.error\.offline'/)
  assert.match(read('src/pages/DocenteExamsPage.tsx'), /EXAMS_UNREACHABLE_MESSAGE/)
  const hooks = read('src/api/hooks/useExams.ts')
  assert.match(hooks, /probeExamsOrigin\(/)
  assert.match(hooks, /new ExamsUnreachableError\(\)/)
})

test('S5: the handoff copy is neutral «tú» for students and has no voseo anywhere near them', () => {
  const voseo = /\b(tenés|querés|podés|sabés|andá|volvé|intentá|ingresá|avisá|consultá|elegí|tocá|abrí|escribí|esperá|probá|revisá|usá|pedí)\b/i
  for (const [key, value] of Object.entries(es)) {
    if (key.startsWith('exams.')) assert.doesNotMatch(value, voseo, key)
  }
  assert.doesNotMatch(`${EXAMS_UNAVAILABLE_MESSAGE} ${EXAMS_FAILED_MESSAGE} ${EXAMS_UNREACHABLE_MESSAGE}`, voseo)
  assert.doesNotMatch(read('src/pages/student/StudentExamsPage.tsx'), voseo)
})

// ---- UPDS Cobija S6: continuity claims ----------------------------------------------------------------------------

test('S6: the handoff tells the exam system the theme the person sees and the portal language', () => {
  assert.deepEqual(handoffHints({ dark: true }), { theme: 'dark' })
  assert.deepEqual(handoffHints({ dark: false }), { theme: 'light' })
  assert.deepEqual(handoffHints({ dark: true, lang: 'pt-BR' }), { theme: 'dark', lang: 'pt-BR' })
  assert.deepEqual(handoffHints({ dark: false, lang: 'es' }), { theme: 'light', lang: 'es' })
  assert.deepEqual(handoffHints({ dark: false, lang: 'fr' }), { theme: 'light' }, 'an unknown language is not sent')
  const hooks = read('src/api/hooks/useExams.ts')
  assert.match(hooks, /api\.post\('\/integrations\/exams\/handoff', handoffHints\(/)
  assert.match(hooks, /studentApi\.post\('\/exams\/handoff', handoffHints\(/)
  assert.match(hooks, /classList\.contains\('dark'\)/)
  assert.match(hooks, /readStudentLang\(\)/)
})
