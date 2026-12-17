import { expect, test, type Page } from '@playwright/test'

// S2: the popup code of the student shell (account menu, theme menu, tooltips) is a chunk that loads on the first
// hover, focus or press; the trigger is on screen before that and behaves the same afterwards.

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

async function mockStudent(page: Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem('student_token', 'e2e-student-token')
  })
  await page.route((url) => url.pathname.startsWith('/api/'), async (route) => {
    const pathname = new URL(route.request().url()).pathname
    const found = pathname === '/api/student-portal/me'
    await route.fulfill({
      status: found ? 200 : 404,
      contentType: 'application/json',
      body: JSON.stringify(found ? studentProfile : { detail: `Unmocked E2E request: ${pathname}` }),
    })
  })
}

test('the account menu opens with the first click and holds its two actions', async ({ page }) => {
  await mockStudent(page)
  await page.goto('/estudiante')

  const trigger = page.getByRole('button', { name: 'Cuenta de Valeria Mamani' })
  await expect(trigger).toBeVisible()
  await expect(trigger).toHaveAttribute('aria-haspopup', 'menu')
  await trigger.click()

  await expect(page.getByRole('menuitem', { name: 'Cambiar contraseña' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Salir' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menuitem', { name: 'Salir' })).toHaveCount(0)
})

test('the account menu opens from the keyboard and keeps the focus on its trigger', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Keyboard behavior')
  await mockStudent(page)
  await page.goto('/estudiante')

  const trigger = page.getByRole('button', { name: 'Cuenta de Valeria Mamani' })
  await trigger.focus()
  await expect(trigger).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('menuitem', { name: 'Salir' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
})

test('the theme menu lists the three themes and applies the one picked', async ({ page }) => {
  await mockStudent(page)
  await page.goto('/estudiante')

  await page.getByRole('button', { name: /^Tema: / }).click()
  const dark = page.getByRole('menuitemradio', { name: 'Tema: Oscuro' })
  await expect(dark).toBeVisible()
  await expect(page.getByRole('menuitemradio')).toHaveCount(3)
  await dark.click()
  await expect(page.locator('html')).toHaveClass(/dark/)
})

test('the theme toggle tooltip opens on hover and stays described', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Hover behavior')
  await mockStudent(page)
  await page.goto('/estudiante')

  const toggle = page.getByRole('button', { name: /^Tema: / })
  await expect(toggle).toBeVisible()
  await toggle.hover()
  await expect(page.getByRole('tooltip')).toContainText('Cambiar tema')
})
