import { expect, test } from '@playwright/test'
import type { Page, Route } from '@playwright/test'

import { authenticateAdmin } from './support/admin'

const json = (route: Route, data: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) })
const stamp = { active: true, created_at: '', updated_at: '' }

const reenrollmentWindow = { id: 1, term_code: 'I/2027', starts_on: '2027-01-04', ends_on: '2027-02-05', is_open: true }
const row = (patch: Record<string, unknown>) => ({
  semester: 1, shift: 'M', requests: 0, retakers: 0, suggested_groups: 0, existing_groups: 0, existing_capacity: 0,
  groups_without_capacity: 0, difference: 0, status: 'correcto', label: 'Correcto', ...patch,
})
const opening = {
  window: reenrollmentWindow, group_size: 45,
  rows: [
    row({ semester: 1, shift: 'N', existing_groups: 2, existing_capacity: 90, difference: -2, status: 'sobran', label: 'Sobran 2 grupos' }),
    row({ semester: 3, shift: 'M', requests: 90, suggested_groups: 3, existing_groups: 1, existing_capacity: 45, difference: 2, status: 'faltan', label: 'Faltan 2 grupos' }),
    row({ semester: 5, shift: 'T', requests: 40, suggested_groups: 1, existing_groups: 1, existing_capacity: 45, difference: 0 }),
    row({ semester: 6, shift: 'T', requests: 20, suggested_groups: 1, existing_groups: 3, existing_capacity: 135, difference: -2, status: 'sobran', label: 'Sobran 2 grupos' }),
    row({ semester: 7, shift: 'A', requests: 10, suggested_groups: 1, existing_groups: 0, difference: 1, status: 'faltan', label: 'Falta 1 grupo' }),
  ],
  totals: { requests: 160, retakers: 0, suggested_groups: 6, existing_groups: 7, existing_capacity: 315, groups_without_capacity: 0, missing_groups: 3, leftover_groups: 4 },
}

const program = { id: 1, code: 'MED', name: 'Medicina', ...stamp }
const group = (id: number, code: string, semester: number) => ({
  id, program_id: 1, academic_period: 'I/2027', semester, shift: 'M', code, expected_size: 45, program, ...stamp,
})

async function mockOpening(page: Page) {
  const created: unknown[] = []
  const groups = [group(1, 'M-01', 3)]
  await authenticateAdmin(page)
  await page.route((url) => url.pathname === '/api/admin/group-opening', (route) => json(route, opening))
  await page.route((url) => url.pathname === '/api/admin/reenrollment/windows', (route) => json(route, [reenrollmentWindow]))
  await page.route((url) => url.pathname.startsWith('/api/admin/academic-management'), async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname.replace('/api/admin/academic-management', '')
    if (path === '/programs') return json(route, [program])
    if (path === '/groups' && request.method() === 'POST') {
      const body = request.postDataJSON() as { code: string; semester: number }
      created.push(body)
      groups.push(group(100 + created.length, body.code, body.semester))
      return json(route, groups.at(-1), 201)
    }
    if (path === '/groups') return json(route, groups)
    return json(route, [])
  })
  return created
}

test('a semester with no re-enrollment data reads «Sin datos de rematrícula» in a neutral tone, not as a surplus', async ({ page }) => {
  await mockOpening(page)
  await page.goto('/group-opening')

  const empty = page.getByRole('row', { name: /Semestre 1/ })
  await expect(empty).toContainText('Sin datos de rematrícula')
  await expect(empty).not.toContainText('Sobran')
  // A surplus backed by requests is still a surplus.
  await expect(page.getByRole('row', { name: /Semestre 6/ })).toContainText('Sobran 2 grupos')
})

test('the shift «A» is named as a shift', async ({ page }) => {
  await mockOpening(page)
  await page.goto('/group-opening')

  await expect(page.getByRole('row', { name: /Semestre 7/ })).toContainText('Turno A')
  await expect(page.getByRole('row', { name: /Semestre 3/ })).toContainText('M Mañana')
})

test('only rows with a shortfall offer to create groups', async ({ page }, testInfo) => {
  await mockOpening(page)
  await page.goto('/group-opening')

  await expect(page.getByRole('row', { name: /Semestre 3/ }).getByRole('link', { name: 'Crear 2 grupos' })).toBeVisible()
  await expect(page.getByRole('row', { name: /Semestre 7/ }).getByRole('link', { name: 'Crear 1 grupo' })).toBeVisible()
  // The button is not cut off by the table's own scroll area.
  if (testInfo.project.name === 'desktop-chromium') {
    const box = await page.getByRole('row', { name: /Semestre 3/ }).getByRole('link', { name: 'Crear 2 grupos' }).boundingBox()
    expect(box && box.x >= 0 && box.x + box.width <= page.viewportSize()!.width).toBe(true)
  }
  await expect(page.getByRole('row', { name: /Semestre 5/ }).getByRole('link')).toHaveCount(0)
  await expect(page.getByRole('row', { name: /Semestre 6/ }).getByRole('link')).toHaveCount(0)
})

test('«Crear 2 grupos» opens the groups dialog filled in and walks through each missing group', async ({ page }) => {
  const created = await mockOpening(page)
  await page.goto('/group-opening')
  await page.getByRole('row', { name: /Semestre 3/ }).getByRole('link', { name: 'Crear 2 grupos' }).click()

  await expect(page).toHaveURL(/academic-management\?tab=groups/)
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('Quedan 2 grupos por crear')).toBeVisible()
  await expect(dialog.getByRole('combobox', { name: /Programa/ })).toContainText('MED — Medicina')
  await expect(dialog.getByLabel('Período académico *')).toHaveValue('I/2027')
  await expect(dialog.getByLabel('Semestre *')).toHaveValue('3')
  await expect(dialog.getByLabel('Turno *')).toHaveValue('M')
  await expect(dialog.getByLabel('Código *')).toHaveValue('M-02')
  await expect(dialog.getByLabel('Cantidad esperada')).toHaveValue('45')
  await dialog.getByRole('button', { name: 'Guardar' }).click()

  await expect(dialog.getByText('Queda 1 grupo por crear')).toBeVisible()
  await expect(dialog.getByLabel('Código *')).toHaveValue('M-03')
  await dialog.getByRole('button', { name: 'Guardar' }).click()

  await expect(dialog).toHaveCount(0)
  expect(created).toEqual([
    { program_id: 1, academic_period: 'I/2027', semester: 3, shift: 'M', code: 'M-02', expected_size: 45 },
    { program_id: 1, academic_period: 'I/2027', semester: 3, shift: 'M', code: 'M-03', expected_size: 45 },
  ])
  await expect(page).not.toHaveURL(/new=1/)
})

test('the groups tab opened by hand still starts with no dialog and an empty form', async ({ page }) => {
  await mockOpening(page)
  await page.goto('/academic-management?tab=groups')

  await expect(page.getByRole('button', { name: 'Agregar' })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('button', { name: 'Agregar' }).click()
  await expect(page.getByRole('dialog').getByLabel('Código *')).toHaveValue('')
})

test('the table keeps its columns and the total row', async ({ page }) => {
  await mockOpening(page)
  await page.goto('/group-opening')

  for (const name of ['Semestre', 'Turno', 'Solicitudes', 'Recursantes', 'Grupos sugeridos', 'Grupos creados', 'Capacidad', 'Diferencia']) {
    await expect(page.getByRole('columnheader', { name })).toBeVisible()
  }
  await expect(page.getByRole('row', { name: /Total/ })).toContainText('3 por abrir · 4 de más')
})
