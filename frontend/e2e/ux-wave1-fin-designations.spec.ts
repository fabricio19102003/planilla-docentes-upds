import { expect, test } from '@playwright/test'

import { authenticateAdmin } from './support/admin'

test('a new designation with missing data marks each field, focuses the first one and keeps the summary by the buttons', async ({ page }) => {
  const teacherRequests: URL[] = []
  await authenticateAdmin(page)
  await page.route('**/api/config/active-period', (route) => route.fulfill({ json: { academic_period: 'II/2026' } }))
  await page.route('**/api/teachers?*', async (route) => {
    teacherRequests.push(new URL(route.request().url()))
    await route.fulfill({ json: { items: [{ ci: 'CI-E2E', full_name: 'ANA DOCENTE' }], total: 1, page: 1, per_page: 20 } })
  })
  await page.route('**/api/admin/designations?*', (route) => route.fulfill({
    json: { academic_period: 'II/2026', periods: ['II/2026'], items: [] },
  }))
  await page.goto('/designations')

  await page.getByRole('button', { name: 'Nueva designación' }).click()
  const dialog = page.getByRole('dialog', { name: 'Nueva designación' })
  await expect(dialog).toBeVisible()
  expect(teacherRequests.at(-1)?.searchParams.get('status')).toBe('active')

  await dialog.getByRole('button', { name: 'Crear designación' }).click()

  await expect(dialog.locator('#designation-teacher')).toBeFocused()
  await expect(dialog.locator('#designation-teacher')).toHaveAttribute('aria-invalid', 'true')
  await expect(dialog.locator('#designation-subject')).toHaveAttribute('aria-invalid', 'true')
  await expect(dialog.locator('#designation-subject-error')).toHaveText('Escribí la materia.')
  await expect(dialog.locator('#slot-0-day-error')).toHaveText('Bloque 1: elegí el día.')
  const summary = dialog.getByRole('alert')
  await expect(summary).toContainText(/Faltan \d+ datos obligatorios\. Revisá los campos marcados\./)
  const [summaryBox, buttonBox] = await Promise.all([summary.boundingBox(), dialog.getByRole('button', { name: 'Crear designación' }).boundingBox()])
  expect(summaryBox && buttonBox && summaryBox.y < buttonBox.y && buttonBox.y - summaryBox.y < 220).toBe(true)

  await dialog.locator('#designation-subject').fill('HISTOLOGIA')
  await expect(dialog.locator('#designation-subject')).not.toHaveAttribute('aria-invalid', 'true')
  await expect(dialog.locator('#designation-subject-error')).toHaveCount(0)
})
