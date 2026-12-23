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

const BAJA_CONTRACT = {
  id: 9, public_id: 'p9', teacher_ci: 'T-4', teacher_name: 'DIEGO VARGAS', academic_period: 'II/2026',
  document_kind: 'original', amendment_sequence: 0, version: 1, effective_date: '2026-09-01',
  issued_at: '2026-09-01T10:00:00', source_digest: 'a'.repeat(64), artifact_sha256: 'b'.repeat(64),
  artifact_size: 1000, filename: 'd.pdf', download_url: '/api/contracts/documents/p9/download', status: 'issued', lines: [],
}

// The server lists every teacher unless asked for one status; T-4 is de baja and has a contract in the history.
const TEACHERS = [
  { ci: 'T-1', full_name: 'ANA PEREZ', is_active: true, external_permanent: 'PERMANENTE' },
  { ci: 'T-2', full_name: 'BRUNO ROJAS', is_active: true, external_permanent: 'TITULAR' },
  { ci: 'T-3', full_name: 'CARLA SOLIZ', is_active: true, external_permanent: 'PERMANENTE' },
  { ci: 'T-4', full_name: 'DIEGO VARGAS', is_active: false, external_permanent: 'EXTERNO' },
]

async function mockContracts(page: Page, preview: unknown = PREVIEW) {
  const calls = { preview: [] as unknown[], batch: [] as unknown[], teacherRequests: [] as URL[] }
  await authenticateAdmin(page)
  // The history comes by page of teachers since wave 2 (FIN H8).
  await page.route('**/api/contracts/history*', (route) => route.fulfill({
    json: {
      items: [BAJA_CONTRACT], page: 1, per_page: 15, total_teachers: 1, total_documents: 1,
      kind_counts: { all: 1, original: 1, amendment: 0 }, periods: ['II/2026'],
      summary: { documents: 1, originals: 1, amendments: 0, teachers: 1, hours: 0, amount: 0 },
    },
  }))
  await page.route('**/api/admin/settings', (route) => route.fulfill({
    json: { active_academic_period: 'II/2026', hourly_rate: 70, practice_hourly_rate: 50, company_name: 'X', company_nit: '1' },
  }))
  await page.route('**/api/teachers?*', async (route) => {
    calls.teacherRequests.push(new URL(route.request().url()))
    const status = new URL(route.request().url()).searchParams.get('status')
    const items = status === 'active' ? TEACHERS.filter((teacher) => teacher.is_active) : TEACHERS
    await route.fulfill({ json: { items, total: items.length, page: 1, per_page: 500 } })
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

  const confirm = page.getByRole('alertdialog', { name: 'Emitir contratos del período II/2026' })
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
  await page.getByRole('alertdialog', { name: 'Emitir contratos del período II/2026' }).getByRole('button', { name: 'Cancelar' }).click()
  expect(calls.batch).toEqual([])
})

test('with no contract to issue or recover the panel explains why instead of asking to confirm', async ({ page }) => {
  const calls = await mockContracts(page, { ...PREVIEW, to_issue: 0, to_recover: 0, skipped: 3 })
  await page.goto('/contracts')
  await page.getByRole('button', { name: 'Emitir contratos' }).click()
  const panel = page.getByRole('dialog', { name: 'Emitir contratos' })

  await panel.getByRole('button', { name: 'Emitir o Recuperar Contratos' }).click()

  await expect(panel.getByText('No hay contratos para emitir ni recuperar')).toBeVisible()
  await expect(page.getByRole('alertdialog', { name: 'Emitir contratos del período II/2026' })).toHaveCount(0)
  expect(calls.batch).toEqual([])
})

test('the teachers offered for new contracts are the active ones', async ({ page }) => {
  const calls = await mockContracts(page)
  await page.goto('/contracts')
  await expect.poll(() => calls.teacherRequests.length).toBeGreaterThan(0)
  expect(calls.teacherRequests.map((url) => url.searchParams.get('status'))).toContain('active')
})

test('the history keeps the teacher-type badge of a teacher de baja', async ({ page }) => {
  await mockContracts(page)
  await page.goto('/contracts')

  const group = page.getByRole('listitem').filter({ hasText: 'DIEGO VARGAS' })
  await expect(group.getByText('Externo', { exact: true })).toBeVisible()
})

test('a teacher de baja is not offered in the picker for new contracts', async ({ page }) => {
  await mockContracts(page)
  await page.goto('/contracts')
  await page.getByRole('button', { name: 'Emitir contratos' }).click()
  const panel = page.getByRole('dialog', { name: 'Emitir contratos' })
  await panel.getByRole('button', { name: 'Seleccionar docentes' }).click()

  await expect(panel.getByText('ANA PEREZ')).toBeVisible()
  await expect(panel.getByText('DIEGO VARGAS')).toHaveCount(0)
})

test('the «todos los docentes» text claims no count that the server preview could contradict', async ({ page }) => {
  await mockContracts(page)
  await page.goto('/contracts')
  await page.getByRole('button', { name: 'Emitir contratos' }).click()
  const panel = page.getByRole('dialog', { name: 'Emitir contratos' })

  const scope = panel.getByTestId('batch-all-scope')
  await expect(scope).toBeVisible()
  await expect(scope).not.toContainText(/\d/)
  await expect(scope).toContainText('de baja')

  await panel.getByRole('button', { name: 'Emitir o Recuperar Contratos' }).click()
  const confirm = page.getByRole('alertdialog', { name: 'Emitir contratos del período II/2026' })
  await expect(confirm.getByText('Docentes considerados')).toBeVisible()
  await expect(confirm.getByText('3', { exact: true }).first()).toBeVisible()
})
