import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

import { authenticateAdmin } from './support/admin'

const PREVIEW = {
  academic_period: 'II/2026', department: 'Pando', total_teachers: 3, to_issue: 1, to_recover: 1, skipped: 1,
  skipped_items: [{ teacher_ci: 'T-3', teacher_name: 'CARLA SOLIZ', reason: 'El docente CARLA SOLIZ no tiene carga efectiva en II/2026.' }],
}

const RESULT = {
  total_generated: 2,
  contracts: [
    { teacher_ci: 'T-1', teacher_name: 'ANA PEREZ', filename: 'a.pdf', file_size: 1000, public_id: 'p1', version: 1, download_url: '/api/contracts/documents/p1/download' },
    { teacher_ci: 'T-2', teacher_name: 'BRUNO ROJAS', filename: 'b.pdf', file_size: 1000, public_id: 'p2', version: 2, download_url: '/api/contracts/documents/p2/download' },
  ],
  zip_filename: 'x.zip',
  errors: ['CARLA SOLIZ (T-3): El docente CARLA SOLIZ no tiene carga efectiva en II/2026.'],
  issued_new: 1, recovered: 1, skipped: 1,
}

async function mockContracts(page: Page, preview: unknown = PREVIEW) {
  const calls = { preview: [] as unknown[], batch: [] as unknown[], teacherRequests: [] as URL[] }
  await authenticateAdmin(page)
  await page.route('**/api/contracts/history', (route) => route.fulfill({ json: [] }))
  await page.route('**/api/admin/settings', (route) => route.fulfill({
    json: { active_academic_period: 'II/2026', hourly_rate: 70, practice_hourly_rate: 50, company_name: 'X', company_nit: '1' },
  }))
  await page.route('**/api/teachers?*', async (route) => {
    calls.teacherRequests.push(new URL(route.request().url()))
    await route.fulfill({
      json: {
        items: ['T-1', 'T-2', 'T-3'].map((ci, index) => ({ ci, full_name: ['ANA PEREZ', 'BRUNO ROJAS', 'CARLA SOLIZ'][index], is_active: true })),
        total: 3, page: 1, per_page: 500,
      },
    })
  })
  await page.route('**/api/contracts/generate-batch/preview', async (route) => {
    calls.preview.push(route.request().postDataJSON())
    await route.fulfill({ json: preview })
  })
  await page.route('**/api/contracts/generate-batch', async (route) => {
    calls.batch.push(route.request().postDataJSON())
    await route.fulfill({ json: RESULT })
  })
  return calls
}

test('emitting contracts shows what will happen first and only then issues', async ({ page }) => {
  const calls = await mockContracts(page)
  await page.goto('/contracts')
  await page.getByRole('button', { name: 'Emitir contratos' }).click()
  const panel = page.getByRole('dialog', { name: 'Emitir contratos' })

  await panel.getByRole('button', { name: 'Emitir o Recuperar Contratos' }).click()

  const confirm = page.getByRole('dialog', { name: 'Emitir contratos del período II/2026' })
  await expect(confirm.getByText('A emitir (nuevos)')).toBeVisible()
  await expect(confirm.getByText('Se recuperan (ya emitidos)')).toBeVisible()
  await expect(confirm.getByText('Omitidos (sin carga o de baja)')).toBeVisible()
  await expect(confirm.getByText('CARLA SOLIZ: El docente CARLA SOLIZ no tiene carga efectiva en II/2026.')).toBeVisible()
  expect(calls.preview).toEqual([{ department: 'Pando', teacher_cis: null }])
  expect(calls.batch).toEqual([])

  await confirm.getByRole('button', { name: 'Emitir 1 contrato nuevo' }).click()
  await expect.poll(() => calls.batch).toEqual([{ department: 'Pando', teacher_cis: null }])
  await expect(page.getByText('1 nuevos').first()).toBeVisible()
  await expect(page.getByText('1 recuperados').first()).toBeVisible()
  await expect(page.getByText('1 omitidos').first()).toBeVisible()
})

test('cancelling the confirmation issues nothing', async ({ page }) => {
  const calls = await mockContracts(page)
  await page.goto('/contracts')
  await page.getByRole('button', { name: 'Emitir contratos' }).click()
  const panel = page.getByRole('dialog', { name: 'Emitir contratos' })
  await panel.getByRole('button', { name: 'Emitir o Recuperar Contratos' }).click()
  await page.getByRole('dialog', { name: 'Emitir contratos del período II/2026' }).getByRole('button', { name: 'Cancelar' }).click()
  expect(calls.batch).toEqual([])
})

test('with no contract to issue or recover the panel explains why instead of asking to confirm', async ({ page }) => {
  const calls = await mockContracts(page, { ...PREVIEW, to_issue: 0, to_recover: 0, skipped: 3 })
  await page.goto('/contracts')
  await page.getByRole('button', { name: 'Emitir contratos' }).click()
  const panel = page.getByRole('dialog', { name: 'Emitir contratos' })

  await panel.getByRole('button', { name: 'Emitir o Recuperar Contratos' }).click()

  await expect(panel.getByText('No hay contratos para emitir ni recuperar')).toBeVisible()
  await expect(page.getByRole('dialog', { name: 'Emitir contratos del período II/2026' })).toHaveCount(0)
  expect(calls.batch).toEqual([])
})

test('the teachers offered for new contracts are the active ones', async ({ page }) => {
  const calls = await mockContracts(page)
  await page.goto('/contracts')
  await expect.poll(() => calls.teacherRequests.length).toBeGreaterThan(0)
  expect(calls.teacherRequests.at(-1)?.searchParams.get('status')).toBe('active')
})
