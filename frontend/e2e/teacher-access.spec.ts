import { expect, test, type Page } from '@playwright/test'

import { adminUser, authenticateAdmin } from './support/admin'

const CSV = '\uFEFFCI,Nombre,Clave temporal\r\n9100001,Ana Docente,ab3d-efgh-jkm\r\n9100002,Bruno Rojas,pq4r-stuv-wxy\r\n'

async function mockApi(page: Page, pending: { count: number }) {
  const calls = { preview: 0, reset: 0 }
  await authenticateAdmin(page)
  await page.route('**/api/users?*', (route) => route.fulfill({
    json: {
      items: [{ ...adminUser, id: 2, ci: '9100001', full_name: 'Ana Docente', role: 'docente', teacher_ci: '9100001' }],
      total: 1, page: 1, per_page: 15, summary: { total: 3, admins: 1, docentes: 2, active: 3 },
    },
  }))
  await page.route('**/api/teachers**', (route) => route.fulfill({ json: { items: [], total: 0, page: 1, per_page: 200 } }))
  await page.route('**/api/users/teacher-access/shared-password/preview', (route) => {
    calls.preview += 1
    return route.fulfill({ json: { count: pending.count }, headers: { 'cache-control': 'no-store' } })
  })
  await page.route('**/api/users/teacher-access/shared-password/reset', (route) => {
    calls.reset += 1
    expect(route.request().method()).toBe('POST')
    return route.fulfill({
      status: 200,
      body: CSV,
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': 'attachment; filename="claves-temporales-docentes.csv"',
        'cache-control': 'no-store',
        'x-reset-count': '2',
      },
    })
  })
  return calls
}

test('admin confirms the count, downloads the CSV once and is told to keep it', async ({ page }) => {
  const calls = await mockApi(page, { count: 2 })
  await page.goto('/users')

  await page.getByRole('button', { name: 'Generar claves temporales' }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog.getByText('Docentes afectados')).toBeVisible()
  await expect(dialog.getByText('2', { exact: true })).toBeVisible()
  await expect(dialog.getByText(/descargalo ahora, no se puede volver a descargar/)).toBeVisible()
  expect(calls.reset).toBe(0)

  const downloadPromise = page.waitForEvent('download')
  await dialog.getByRole('button', { name: 'Generar y descargar CSV' }).click()
  const download = await downloadPromise

  expect(download.suggestedFilename()).toBe('claves-temporales-docentes.csv')
  const chunks: Buffer[] = []
  for await (const chunk of await download.createReadStream()) chunks.push(chunk as Buffer)
  expect(Buffer.concat(chunks).toString('utf8')).toBe(CSV)
  await expect(page.getByRole('status')).toContainText('Se descargó el CSV con las claves de 2 docentes')
  await expect(page.getByRole('status')).toContainText('no se puede volver a descargar')
  await expect(page.getByRole('alertdialog')).toBeHidden()
  expect(calls.reset).toBe(1)
  await expect(page.getByText('ab3d-efgh-jkm')).toHaveCount(0)
})

test('cancelling the confirmation changes nothing and downloads nothing', async ({ page }) => {
  const calls = await mockApi(page, { count: 2 })
  await page.goto('/users')

  await page.getByRole('button', { name: 'Generar claves temporales' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancelar' }).click()

  await expect(page.getByRole('alertdialog')).toBeHidden()
  expect(calls.reset).toBe(0)
})

test('with no pending teachers the admin is told so and nothing can be generated', async ({ page }) => {
  const calls = await mockApi(page, { count: 0 })
  await page.goto('/users')

  await page.getByRole('button', { name: 'Generar claves temporales' }).click()

  await expect(page.getByRole('status')).toContainText('No hay docentes pendientes')
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  expect(calls.reset).toBe(0)
})
