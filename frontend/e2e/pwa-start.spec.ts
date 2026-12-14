import { expect, test, type Page } from '@playwright/test'

// S1: the installed app always opens "/"; each kind of session lands in its own portal from there.

async function mockStudentSession(page: Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem('student_token', 'e2e-student-token')
  })
  await page.route((url) => url.pathname.startsWith('/api/'), async (route) => {
    const pathname = new URL(route.request().url()).pathname
    const body =
      pathname === '/api/student-portal/me'
        ? {
            id: 7,
            document_number: '9876543',
            document_type: 'CI',
            first_names: 'Valeria',
            last_names: 'Mamani',
            full_name: 'Valeria Mamani',
            is_foreign: false,
            must_change_password: false,
          }
        : { detail: `Unmocked E2E request: ${pathname}` }
    await route.fulfill({
      status: pathname === '/api/student-portal/me' ? 200 : 404,
      contentType: 'application/json',
      body: JSON.stringify(body),
    })
  })
}

test('a student session opening "/" lands on the student portal, not the staff login', async ({ page }) => {
  await mockStudentSession(page)
  await page.goto('/')

  await expect(page).toHaveURL('/estudiante')
  await expect(page.getByRole('button', { name: 'Cuenta de Valeria Mamani' })).toBeVisible()
})

test('with no session "/" opens the staff login, which links to the student portal', async ({ page }) => {
  await page.goto('/')

  await expect(page).toHaveURL('/login')
  const link = page.getByRole('link', { name: '¿Eres estudiante? Ingresa al portal del estudiante' })
  await expect(link).toBeVisible()
  await expect(link).toHaveAttribute('href', '/estudiante/login')
  await link.click()
  await expect(page).toHaveURL('/estudiante/login')
})

test('a student session does not hijack other staff routes', async ({ page }) => {
  await mockStudentSession(page)
  await page.goto('/teachers')

  await expect(page).toHaveURL('/login')
})
