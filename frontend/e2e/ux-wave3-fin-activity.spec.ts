import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

import { authenticateAdmin } from './support/admin'

function entry(id: number, category: string, description: string, status = 'success') {
  return {
    id, user_id: 1, user_ci: 'ADMIN-E2E', user_name: 'E2E Admin', user_role: 'admin', action: 'x', category, description,
    details: id === 1 ? { month: 11 } : null, status, ip_address: '127.0.0.1', created_at: '2026-12-20T10:00:00',
  }
}

const ROWS = [
  entry(1, 'planilla', 'Aprobó la planilla de noviembre'),
  entry(2, 'student_portal', 'Ingreso al portal de estudiante'),
  entry(3, 'contracts', 'Emitió contratos'),
  entry(4, 'settings', 'Cambió la tarifa', 'error'),
]

async function mockActivity(page: Page) {
  const requests: URL[] = []
  await authenticateAdmin(page)
  await page.route('**/api/activity/stats', (route) => route.fulfill({
    json: { total_logs: 6892, logs_today: 3, most_active_users: [], actions_by_category: [{ category: 'student_portal', count: 6000 }], recent_logins: [] },
  }))
  await page.route('**/api/activity/logs?*', async (route) => {
    const url = new URL(route.request().url())
    requests.push(url)
    const category = url.searchParams.get('category')
    const excluded = url.searchParams.getAll('exclude_category')
    const items = ROWS.filter((row) => (!category || row.category === category) && !excluded.includes(row.category))
    await route.fulfill({ json: { items, total: items.length, page: 1, per_page: 50 } })
  })
  return requests
}

test('FIN H23: the log opens without the student portal noise and says so', async ({ page }) => {
  const requests = await mockActivity(page)
  await page.goto('/activity')

  await expect(page.getByText('Aprobó la planilla de noviembre')).toBeVisible()
  await expect(page.getByText('Ingreso al portal de estudiante')).toHaveCount(0)
  expect(requests.at(-1)?.searchParams.getAll('exclude_category')).toEqual(['student_portal'])
  await expect(page.getByRole('checkbox', { name: 'Incluir actividad del portal estudiantil' })).not.toBeChecked()
})

test('FIN H23: asking for the student portal activity brings it back, and the box goes back off with «Limpiar»', async ({ page }) => {
  const requests = await mockActivity(page)
  await page.goto('/activity')
  await expect(page.getByText('Cambió la tarifa')).toBeVisible()

  await page.getByRole('checkbox', { name: 'Incluir actividad del portal estudiantil' }).click()
  await expect(page.getByText('Ingreso al portal de estudiante')).toBeVisible()
  await expect.poll(() => requests.at(-1)?.searchParams.getAll('exclude_category')).toEqual([])

  await page.getByRole('button', { name: 'Limpiar' }).click()
  await expect(page.getByText('Ingreso al portal de estudiante')).toHaveCount(0)
  await expect(page.getByRole('checkbox', { name: 'Incluir actividad del portal estudiantil' })).not.toBeChecked()
})

test('FIN H23: the shortcuts filter by payroll, contracts and settings in one click and toggle off', async ({ page }) => {
  const requests = await mockActivity(page)
  await page.goto('/activity')
  await expect(page.getByText('Aprobó la planilla de noviembre')).toBeVisible()

  const shortcuts = page.getByRole('group', { name: 'Atajos de filtro' })
  await expect(shortcuts.getByRole('button')).toHaveText(['Planilla', 'Contratos', 'Configuración'])

  await shortcuts.getByRole('button', { name: 'Contratos' }).click()
  await expect(shortcuts.getByRole('button', { name: 'Contratos' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByText('Emitió contratos')).toBeVisible()
  await expect(page.getByText('Aprobó la planilla de noviembre')).toHaveCount(0)
  expect(requests.at(-1)?.searchParams.get('category')).toBe('contracts')
  expect(requests.at(-1)?.searchParams.getAll('exclude_category')).toEqual([])

  await shortcuts.getByRole('button', { name: 'Planilla' }).click()
  await expect(page.getByText('Aprobó la planilla de noviembre')).toBeVisible()
  await expect(shortcuts.getByRole('button', { name: 'Contratos' })).toHaveAttribute('aria-pressed', 'false')

  await shortcuts.getByRole('button', { name: 'Planilla' }).click()
  await expect(shortcuts.getByRole('button', { name: 'Planilla' })).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByText('Emitió contratos')).toBeVisible()
  // Back to the opening filters: the student portal stays hidden (the answer may come from the query cache).
  await expect(page.getByText('Ingreso al portal de estudiante')).toHaveCount(0)
})

test('FIN H23: the category list offers the student portal and choosing it shows it', async ({ page }) => {
  await mockActivity(page)
  await page.goto('/activity')
  await page.locator('#activity-category').click()
  await page.getByRole('option', { name: 'Portal estudiantil' }).click()
  await page.getByRole('button', { name: 'Filtrar' }).click()
  await expect(page.getByText('Ingreso al portal de estudiante')).toBeVisible()
  await expect(page.getByText('Aprobó la planilla de noviembre')).toHaveCount(0)
})

test('the previous filters keep working: CI, state on the client, details of a row', async ({ page }) => {
  const requests = await mockActivity(page)
  await page.goto('/activity')
  await expect(page.getByText('Cambió la tarifa')).toBeVisible()

  await page.getByLabel('CI / Usuario').fill('ADMIN')
  await page.getByRole('button', { name: 'Filtrar' }).click()
  await expect.poll(() => requests.at(-1)?.searchParams.get('user_ci')).toBe('ADMIN')
  expect(requests.at(-1)?.searchParams.get('per_page')).toBe('50')

  await page.locator('#activity-status').click()
  await page.getByRole('option', { name: 'Error' }).click()
  await expect(page.getByText('Cambió la tarifa')).toBeVisible()
  await expect(page.getByText('Emitió contratos')).toHaveCount(0)

  await page.locator('#activity-status').click()
  await page.getByRole('option', { name: 'Todos' }).click()
  await page.getByText('Aprobó la planilla de noviembre').click()
  await expect(page.getByText('Detalles')).toBeVisible()
})

test('T5: the page title is sentence case, like its menu entry', async ({ page }) => {
  await mockActivity(page)
  await page.goto('/activity')

  await expect(page.getByRole('heading', { name: 'Registro de actividad', exact: true, level: 2 })).toBeVisible()
  await expect(page.getByRole('heading', { name: /^Registro de Actividad$/ })).toHaveCount(0)
})
