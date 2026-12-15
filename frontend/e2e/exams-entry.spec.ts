import { expect, test, type Page } from '@playwright/test'

import { authenticateAdmin } from './support/admin'

// UPDS Cobija S3-S6: the exam entry pages replace their history entry, offer a way back instead of looping, check the
// exam system answers before sending anyone there, and tell it the theme and language on screen.

const EXAM_PATH = '/__exam-system#ticket=e2e'
const DEAD_URL = 'http://127.0.0.1:9/sso#ticket=e2e'

const studentProfile = {
  id: 7,
  document_number: '9876543',
  document_type: 'CI',
  first_names: 'Valeria',
  last_names: 'Mamani',
  full_name: 'Valeria Mamani',
  is_foreign: false,
  must_change_password: false,
}

interface Mock {
  handoffs: number
  bodies: unknown[]
  /** The URL the next handoff answers with. */
  url: string
}

/** Mocks the exam system page (it never leaves the test) and the handoff endpoint of one audience. */
async function mockHandoff(page: Page, endpoint: string, origin: string): Promise<Mock> {
  const mock: Mock = { handoffs: 0, bodies: [], url: `${origin}${EXAM_PATH}` }
  // Filter by pathname: a '**/api/**' glob also catches Vite's /src/api modules.
  await page.route((url) => url.pathname.startsWith('/api/'), (route) => route.fulfill({ status: 404, json: { detail: 'Unmocked E2E request' } }))
  await page.route('**/__exam-system**', (route) => route.fulfill({ contentType: 'text/html', body: '<h1>Sistema de exámenes</h1>' }))
  await page.route(`**${endpoint}`, async (route) => {
    mock.handoffs += 1
    mock.bodies.push(route.request().postDataJSON())
    await route.fulfill({ json: { url: mock.url } })
  })
  return mock
}

async function mockStaff(page: Page, origin: string) {
  const mock = await mockHandoff(page, '/api/integrations/exams/handoff', origin)
  await authenticateAdmin(page) // after the catch-all: the last route registered wins
  return mock
}

async function mockStudent(page: Page, origin: string, lang?: string) {
  await page.addInitScript((value) => {
    window.localStorage.setItem('student_token', 'e2e-student-token')
    if (value) window.localStorage.setItem('sipad.student.lang', value)
  }, lang)
  const mock = await mockHandoff(page, '/api/student-portal/exams/handoff', origin)
  await page.route('**/api/student-portal/me', (route) => route.fulfill({ json: studentProfile }))
  return mock
}

// ---- S4: «Exámenes» is one click away for the admin, and S3: Back never loops --------------------------------------

test('admin: «Exámenes» is in the quick access, opens the exam system and Back does not come back to /examenes', async ({ page, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Sidebar quick access is the desktop layout')
  const mock = await mockStaff(page, baseURL!)
  await page.goto('/chat')

  await page.getByRole('link', { name: 'Exámenes' }).first().click()

  await expect(page).toHaveURL(/__exam-system#ticket=e2e/)
  expect(mock.handoffs).toBe(1)
  await page.goBack()
  await expect(page).toHaveURL('/chat')
  expect(mock.handoffs).toBe(1)
})

test('admin: coming back to /examenes shows «Ir a Exámenes» and «Volver a mi portal» and sends nothing again', async ({ page, baseURL }) => {
  const mock = await mockStaff(page, baseURL!)
  await page.goto('/examenes')
  await expect(page).toHaveURL(/__exam-system/)

  await page.goto('/examenes')

  await expect(page.getByRole('heading', { name: 'Exámenes' })).toBeVisible()
  await expect(page.getByText('Volviste desde el sistema de exámenes. ¿A dónde quieres ir?')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Ir a Exámenes' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Volver a mi portal' })).toBeVisible()
  await page.waitForTimeout(800)
  expect(mock.handoffs).toBe(1)

  await page.getByRole('button', { name: 'Ir a Exámenes' }).click()
  await expect(page).toHaveURL(/__exam-system#ticket=e2e/)
  expect(mock.handoffs).toBe(2)
})

test('admin: «Volver a mi portal» goes back to the dashboard', async ({ page, baseURL }) => {
  await mockStaff(page, baseURL!)
  await page.goto('/examenes')
  await expect(page).toHaveURL(/__exam-system/)
  await page.goto('/examenes')

  await page.getByRole('button', { name: 'Volver a mi portal' }).click()

  await expect(page).toHaveURL('/')
})

test('admin: a visit long after the last send is a plain visit and goes straight to the exam system', async ({ page, baseURL }) => {
  const mock = await mockStaff(page, baseURL!)
  await page.addInitScript(() => window.sessionStorage.setItem('sipad.exams.sent', String(Date.now() - 5 * 60_000)))

  await page.goto('/examenes')

  await expect(page).toHaveURL(/__exam-system#ticket=e2e/)
  expect(mock.handoffs).toBe(1)
})

// ---- S5: the exam system must answer before anyone is sent there ---------------------------------------------------

test('admin: an exam system that does not answer shows «El sistema de exámenes no está disponible…» with retry and back', async ({ page, baseURL }) => {
  const mock = await mockStaff(page, baseURL!)
  mock.url = DEAD_URL

  await page.goto('/examenes')

  await expect(page.getByRole('alert')).toContainText('El sistema de exámenes no está disponible en este momento')
  await expect(page).toHaveURL('/examenes')
  await expect(page.getByRole('button', { name: 'Volver a UPDS Cobija' })).toBeVisible()

  mock.url = `${baseURL}${EXAM_PATH}`
  await page.getByRole('button', { name: 'Intentar de nuevo' }).click()
  await expect(page).toHaveURL(/__exam-system#ticket=e2e/)
  expect(mock.handoffs).toBe(2)
})

test('student: an exam system that does not answer says so in «tú» Spanish and in Portuguese', async ({ page, baseURL }) => {
  const mock = await mockStudent(page, baseURL!)
  mock.url = DEAD_URL
  await page.goto('/estudiante/examenes')

  await expect(page.getByRole('alert')).toContainText('El sistema de exámenes no está disponible en este momento. Inténtalo de nuevo en unos minutos.')
  await expect(page.getByRole('button', { name: 'Intentar de nuevo' })).toBeVisible()
  await expect(page).toHaveURL('/estudiante/examenes')
})

test('student in Portuguese: the unreachable message and the way back are Portuguese', async ({ page, baseURL }) => {
  const mock = await mockStudent(page, baseURL!, 'pt-BR')
  mock.url = DEAD_URL

  await page.goto('/estudiante/examenes')

  await expect(page.getByRole('alert')).toContainText('O sistema de provas não está disponível neste momento. Tente novamente em alguns minutos.')
  await expect(page.getByRole('button', { name: 'Tentar novamente' })).toBeVisible()
})

// ---- S3 for students ---------------------------------------------------------------------------------------------

test('student: the exam system replaces the entry and coming back offers the two choices', async ({ page, baseURL }) => {
  const mock = await mockStudent(page, baseURL!)
  await page.goto('/estudiante')
  await page.goto('/estudiante/examenes')
  await expect(page).toHaveURL(/__exam-system#ticket=e2e/)
  await page.goBack()
  await expect(page).toHaveURL('/estudiante')

  await page.goto('/estudiante/examenes')

  await expect(page.getByText('Volviste desde Exámenes. ¿A dónde quieres ir?')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Ir a Exámenes' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Volver a mi portal' })).toBeVisible()
  expect(mock.handoffs).toBe(1)
  await page.getByRole('button', { name: 'Volver a mi portal' }).click()
  await expect(page).toHaveURL('/estudiante')
})

test('student in Portuguese: the card reads «Ir para Provas» and «Voltar ao meu portal»', async ({ page, baseURL }) => {
  await mockStudent(page, baseURL!, 'pt-BR')
  await page.goto('/estudiante/examenes')
  await expect(page).toHaveURL(/__exam-system/)

  await page.goto('/estudiante/examenes')

  await expect(page.getByText('Você voltou de Provas. Para onde quer ir?')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Ir para Provas' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Voltar ao meu portal' })).toBeVisible()
})

// ---- S6: the theme and the language travel with the handoff -----------------------------------------------------

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the ${colorScheme} theme on screen is sent with the staff handoff`, async ({ page, baseURL }) => {
    await page.emulateMedia({ colorScheme })
    const mock = await mockStaff(page, baseURL!)

    await page.goto('/examenes')

    await expect(page).toHaveURL(/__exam-system/)
    expect(mock.bodies).toEqual([{ theme: colorScheme }])
  })
}

test('the student handoff carries the theme and the portal language', async ({ page, baseURL }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  const mock = await mockStudent(page, baseURL!, 'pt-BR')

  await page.goto('/estudiante/examenes')

  await expect(page).toHaveURL(/__exam-system/)
  expect(mock.bodies).toEqual([{ theme: 'dark', lang: 'pt-BR' }])
})
