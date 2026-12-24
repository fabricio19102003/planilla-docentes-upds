import { expect, test, type Page } from '@playwright/test'

// intensive-subject-limits S1: the course card disables «Inscribirme» with the server's reason and the page states the
// troncal / complementaria rule with what the student already holds.

const studentProfile = {
  id: 7, document_number: '9876543', document_type: 'CI', first_names: 'Valeria', last_names: 'Mamani',
  full_name: 'Valeria Mamani', is_foreign: false, must_change_password: false,
}

const REASON = 'En un curso de invierno o verano puedes llevar una materia troncal o hasta dos complementarias. '
  + 'Ya tienes inscrita la troncal MRF 0100 Anatomía Humana I en VER/2099: no puedes sumar otra materia.'
const REASON_PT = 'Em um curso de inverno ou verão você pode cursar uma disciplina troncal ou até duas complementares. '
  + 'Você já está inscrito na troncal MRF 0100 Anatomía Humana I em VER/2099: não pode adicionar outra disciplina.'

const course = (id: number, code: string, name: string, over: Record<string, unknown> = {}) => ({
  id, term_code: 'VER/2099', subject: { id, code, name, category: 'troncal' }, price: 1650, required_enrolled: 4, paid_enrolled: 1,
  missing_enrolled: 3, is_covered: false, enrollment_starts_on: '2099-01-05', enrollment_ends_on: '2099-01-20', payment_ends_on: '2099-01-23',
  is_enrollment_open: true, theory_hours: 40, practice_hours: 20, status: 'open', teacher_name: 'Docente A', limit_blocked: false,
  limit_reason: null, ...over,
})

const held = {
  ...course(9, 'MRF 0100', 'Anatomía Humana I'), limit_blocked: undefined, limit_reason: undefined, enrolled_at: '2099-01-06T12:00:00Z',
  enrollment: { id: 70, status: 'pendiente', observation: null, payment: { status: 'pendiente', amount: 450, label: 'x', url: 'https://pagos.upds.edu.bo/' }, enrolled_at: '2099-01-06T12:00:00Z' },
}

const view = (language: 'es' | 'pt-BR') => ({
  document_status: 'aprobado',
  courses: [
    course(1, 'MRF 0110', 'Embriología Humana I', { limit_blocked: true, limit_reason: language === 'es' ? REASON : REASON_PT }),
    course(2, 'MRF 0120', 'Histología y Biología Celular I', { term_code: 'INV/2099' }),
  ],
  enrollments: [held],
  holdings: [{ term_code: 'VER/2099', subjects: [{ code: 'MRF 0100', name: 'Anatomía Humana I', category: 'troncal' }] }],
})

async function mockStudent(page: Page, language: 'es' | 'pt-BR') {
  await page.addInitScript((lang) => {
    window.localStorage.setItem('student_token', 'e2e-student-token')
    window.localStorage.setItem('sipad.student.lang', lang)
  }, language)
  await page.route((url) => url.pathname.startsWith('/api/'), async (route) => {
    const pathname = new URL(route.request().url()).pathname
    const mocks: Record<string, unknown> = {
      '/api/student-portal/me': studentProfile, '/api/student-portal/intensive-courses': view(language),
    }
    const [status, body] = pathname in mocks ? [200, mocks[pathname]] : [404, { detail: `Unmocked E2E request: ${pathname}` }]
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

test('the page states the limit, a blocked course explains why and the others stay enrollable', async ({ page }) => {
  await mockStudent(page, 'es')
  await page.goto('/estudiante/intensivos')

  const summary = page.getByTestId('limit-summary')
  await expect(summary).toContainText('En cada curso de verano o invierno puedes llevar 1 materia troncal o hasta 2 complementarias.')
  await expect(summary).toContainText('Llevas: Verano 2099: Anatomía Humana I (troncal).')

  const blocked = page.getByRole('listitem').filter({ hasText: 'Embriología Humana I' })
  await expect(blocked.getByRole('button', { name: 'Solicitar inscripción' })).toBeDisabled()
  await expect(blocked.getByText(REASON)).toBeVisible()
  const open = page.getByRole('listitem').filter({ hasText: 'Histología y Biología Celular I' })
  await expect(open.getByRole('button', { name: 'Solicitar inscripción' })).toBeEnabled()
  // The course the student already holds shows its ticket, never a blocked enroll button.
  const mine = page.getByRole('listitem').filter({ hasText: 'MRF 0100' }).first()
  await expect(mine.getByRole('button', { name: 'Solicitar inscripción' })).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})

test('the limit is shown in Portuguese when the portal language is pt-BR', async ({ page }) => {
  await mockStudent(page, 'pt-BR')
  await page.goto('/estudiante/intensivos')

  await expect(page.getByTestId('limit-summary')).toContainText('Em cada curso de verão ou inverno você pode cursar 1 disciplina troncal ou até 2 complementares.')
  await expect(page.getByTestId('limit-summary')).toContainText('Você está cursando: Verão 2099: Anatomía Humana I (troncal).')
  await expect(page.getByText(REASON_PT)).toBeVisible()
})
