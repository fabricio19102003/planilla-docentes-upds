import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

import { authenticateAdmin } from './support/admin'

const PREVIEW = {
  digest: 'd1', parsed_format: 'audit_envelope', academic_period: 'II/2026', scope: 'teachers', policy: 'fill_empty_only',
  total_rows: 2, rows_with_fills: 1, can_apply: true,
  identity: { matched: 2, missing: 0, duplicates: 0, conflicts: 0 },
  fields: { email: { creates: 0, fills: 1, noops: 1, conflicts: 0, missing: 0 } }, warnings: [], errors: [],
}

async function mockUpload(page: Page) {
  const calls = { biometric: 0, preview: 0 }
  await authenticateAdmin(page)
  await page.route('**/api/config/active-period', (route) => route.fulfill({ json: { academic_period: 'II/2026' } }))
  await page.route('**/api/uploads/history', (route) => route.fulfill({ json: [] }))
  await page.route('**/api/uploads/biometric', async (route) => {
    calls.biometric += 1
    await route.fulfill({ json: { upload_id: 1, filename: 'bio.xls', teachers_found: 12, records_count: 340, warnings: [] } })
  })
  await page.route('**/api/teachers/import/preview?*', async (route) => {
    calls.preview += 1
    await route.fulfill({ json: PREVIEW })
  })
  return calls
}

const file = (name: string, mimeType: string) => ({ name, mimeType, buffer: Buffer.from('x') })

test('FIN H24: the page is about the biometric report and the profile import is a closed advanced section', async ({ page }) => {
  await mockUpload(page)
  await page.goto('/upload')

  await expect(page.getByRole('heading', { name: 'Carga de datos', level: 2 })).toBeVisible()
  await expect(page.getByText('Reporte Biométrico', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Subir Reporte Biométrico' })).toBeVisible()

  const advanced = page.getByRole('button', { name: 'Importar perfiles (avanzado)' })
  await expect(advanced).toBeVisible()
  await expect(advanced).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByRole('button', { name: 'Generar vista previa' })).toHaveCount(0)
  await expect(page.getByText(/audit_envelope|sobre auditado/i)).toHaveCount(0)
})

test('FIN H24: opening the section explains the profile import in the words of the process', async ({ page }) => {
  await mockUpload(page)
  await page.goto('/upload')

  const advanced = page.getByRole('button', { name: 'Importar perfiles (avanzado)' })
  await advanced.click()
  await expect(advanced).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByText('Selecciona el archivo de respaldo de perfiles')).toBeVisible()
  await expect(page.getByText('Archivo .json; nunca sobrescribe valores existentes')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Generar vista previa' })).toBeVisible()
  await expect(page.getByText(/audit_envelope|sobre auditado/i)).toHaveCount(0)

  await advanced.click()
  await expect(page.getByRole('button', { name: 'Generar vista previa' })).toHaveCount(0)
})

test('FIN H24: the biometric card keeps its own full row at desktop, above the advanced section', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name.startsWith('mobile'), 'The row layout is a desktop concern.')
  await mockUpload(page)
  await page.goto('/upload')

  const card = page.getByText('Reporte Biométrico', { exact: true }).locator('xpath=ancestor::*[@data-slot="card"][1]')
  const advanced = page.getByRole('button', { name: 'Importar perfiles (avanzado)' })
  const cardBox = (await card.boundingBox())!
  const advancedBox = (await advanced.boundingBox())!
  expect(advancedBox.y).toBeGreaterThan(cardBox.y + cardBox.height - 1)
})

test('the biometric upload still sends the file, month and year and shows the result', async ({ page }) => {
  const calls = await mockUpload(page)
  await page.goto('/upload')

  await page.locator('input[type=file]').first().setInputFiles(file('bio.xls', 'application/vnd.ms-excel'))
  await expect(page.getByText('bio.xls')).toBeVisible()
  await page.getByRole('button', { name: 'Subir Reporte Biométrico' }).click()

  await expect(page.getByText('¡Archivo subido exitosamente!')).toBeVisible()
  await expect(page.getByText('340 registros de 12 docentes')).toBeVisible()
  expect(calls.biometric).toBe(1)
})

test('the profile import still previews a file and shows its coverage', async ({ page }) => {
  const calls = await mockUpload(page)
  await page.goto('/upload')

  // The section is closed on the new page and always open on the old one; the flow itself must not change.
  await expect(page.getByRole('button', { name: 'Subir Reporte Biométrico' })).toBeVisible()
  const advanced = page.getByRole('button', { name: 'Importar perfiles (avanzado)' })
  if (await advanced.count()) await advanced.click()
  await page.locator('input[type=file][accept=".json"]').setInputFiles(file('perfiles.json', 'application/json'))
  await page.getByRole('button', { name: 'Generar vista previa' }).click()

  await expect(page.getByText('Vista previa: 2 perfiles · II/2026')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Confirmar e importar' })).toBeEnabled()
  expect(calls.preview).toBe(1)
})
