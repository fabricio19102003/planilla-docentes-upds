import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

import { authenticateAdmin } from './support/admin'

function teacher(index: number, overrides: Record<string, unknown> = {}) {
  return {
    ci: `CI-${index}`, full_name: `DOCENTE ${String(index).padStart(2, '0')}`, email: null, phone: null, gender: null,
    external_permanent: null, academic_level: null, profession: null, specialty: null, bank: null,
    account_number: null, nit: null, sap_code: null, invoice_retention: null, avatar_url: null, is_active: true,
    created_at: '2026-01-01T00:00:00', updated_at: null, ...overrides,
  }
}

const ACTIVE = Array.from({ length: 15 }, (_, index) => teacher(index + 1))
const INACTIVE = [teacher(99, { full_name: 'DOCENTE DE BAJA', is_active: false })]

async function mockTeachers(page: Page) {
  const listRequests: URL[] = []
  const posted: Array<{ url: string; body: unknown }> = []
  await authenticateAdmin(page)
  await page.route('**/api/teachers?*', async (route) => {
    const url = new URL(route.request().url())
    listRequests.push(url)
    const status = url.searchParams.get('status') ?? 'all'
    const items = status === 'inactive' ? INACTIVE : status === 'active' ? ACTIVE : [...ACTIVE, ...INACTIVE]
    await route.fulfill({ json: { items, total: items.length, page: 1, per_page: 15 } })
  })
  await page.route('**/api/teachers/bulk-status', async (route) => {
    const body = route.request().postDataJSON() as { teacher_cis: string[] }
    posted.push({ url: 'bulk-status', body })
    await route.fulfill({ json: { updated: body.teacher_cis.length, unchanged: 0, errors: [] } })
  })
  await page.route('**/api/teachers/bulk-delete', async (route) => {
    const body = route.request().postDataJSON() as { teacher_cis: string[] }
    posted.push({ url: 'bulk-delete', body })
    await route.fulfill({
      json: {
        deleted: body.teacher_cis.length - 1,
        errors: [],
        blocked: [{ ci: body.teacher_cis[0], full_name: 'DOCENTE 01', reasons: ['2 designación(es)', '1 contrato(s)'] }],
      },
    })
  })
  return { listRequests, posted }
}

test('the list starts on the active teachers and the filter switches to de baja and todos', async ({ page }) => {
  const { listRequests } = await mockTeachers(page)
  await page.goto('/teachers')

  await expect(page.getByText('DOCENTE 01')).toBeVisible()
  expect(listRequests.at(-1)?.searchParams.get('status')).toBe('active')

  await page.getByLabel('Estado').click()
  await page.getByRole('option', { name: 'De baja', exact: true }).click()
  await expect(page.getByText('DOCENTE DE BAJA')).toBeVisible()
  await expect(page.getByText('De baja', { exact: true }).first()).toBeVisible()
  expect(listRequests.at(-1)?.searchParams.get('status')).toBe('inactive')

  await page.getByLabel('Estado').click()
  await page.getByRole('option', { name: 'Todos', exact: true }).click()
  await expect.poll(() => listRequests.at(-1)?.searchParams.get('status')).toBe('all')
})

test('dar de baja is the main action: it lists the names and calls the reversible endpoint', async ({ page }) => {
  const { posted } = await mockTeachers(page)
  await page.goto('/teachers')
  await page.getByLabel('Seleccionar a DOCENTE 01').click()
  await page.getByLabel('Seleccionar a DOCENTE 02').click()

  await expect(page.getByRole('button', { name: 'Dar de baja' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Eliminar definitivamente' })).toBeVisible()
  await page.getByRole('button', { name: 'Dar de baja' }).click()

  const dialog = page.getByRole('alertdialog', { name: 'Dar de baja a 2 docentes' })
  await expect(dialog.getByText('DOCENTE 01')).toBeVisible()
  await expect(dialog.getByText('DOCENTE 02')).toBeVisible()
  await expect(dialog.getByText(/Puedes reactivarlos/)).toBeVisible()
  await dialog.getByRole('button', { name: 'Dar de baja' }).click()

  await expect.poll(() => posted).toEqual([{ url: 'bulk-status', body: { teacher_cis: ['CI-1', 'CI-2'], is_active: false } }])
  await expect(page.getByText('2 docente(s) dados de baja')).toBeVisible()
})

test('a teacher de baja can be reactivated from the de baja filter', async ({ page }) => {
  const { posted } = await mockTeachers(page)
  await page.goto('/teachers')
  await page.getByLabel('Estado').click()
  await page.getByRole('option', { name: 'De baja', exact: true }).click()
  await page.getByLabel('Seleccionar a DOCENTE DE BAJA').click()

  await page.getByRole('button', { name: 'Reactivar' }).click()
  await page.getByRole('alertdialog', { name: 'Reactivar a 1 docente' }).getByRole('button', { name: 'Reactivar' }).click()

  await expect.poll(() => posted).toEqual([{ url: 'bulk-status', body: { teacher_cis: ['CI-99'], is_active: true } }])
})

test('permanent deletion of the whole page needs the number typed and shows the teachers kept', async ({ page }) => {
  const { posted } = await mockTeachers(page)
  await page.goto('/teachers')
  await page.getByLabel('Seleccionar todos los docentes de la página').click()
  await page.getByRole('button', { name: 'Eliminar definitivamente' }).click()

  const dialog = page.getByRole('alertdialog', { name: 'Eliminar definitivamente 15 docentes' })
  await expect(dialog.getByText('DOCENTE 01')).toBeVisible()
  await expect(dialog.getByText('DOCENTE 15')).toBeVisible()
  await expect(dialog.getByText('No se puede deshacer.')).toBeVisible()
  const confirm = dialog.getByRole('button', { name: 'Eliminar definitivamente' })
  await expect(confirm).toBeDisabled()

  await dialog.getByLabel('Escribe 15 para confirmar').fill('14')
  await expect(confirm).toBeDisabled()
  await dialog.getByLabel('Escribe 15 para confirmar').fill('15')
  await expect(confirm).toBeEnabled()
  await confirm.click()

  await expect.poll(() => posted.length).toBe(1)
  expect(posted[0].url).toBe('bulk-delete')
  await expect(page.getByText('14 docente(s) eliminado(s).')).toBeVisible()
  await expect(page.getByText('DOCENTE 01: 2 designación(es), 1 contrato(s)')).toBeVisible()
})

test('creating a teacher with missing data focuses the first invalid field and explains it next to the buttons', async ({ page }) => {
  await mockTeachers(page)
  await page.goto('/teachers')
  await page.getByRole('button', { name: 'Nuevo Docente' }).click()
  const dialog = page.getByRole('dialog', { name: 'Nuevo Docente' })

  await dialog.getByRole('button', { name: 'Crear Docente' }).click()

  const ci = dialog.getByLabel('CI', { exact: false }).first()
  await expect(ci).toBeFocused()
  await expect(ci).toHaveAttribute('aria-invalid', 'true')
  await expect(dialog.getByText('Ingresa el CI del docente.')).toBeVisible()
  await expect(dialog.getByText('Ingresa el nombre completo del docente.')).toBeVisible()
  const summary = dialog.getByRole('alert')
  await expect(summary).toContainText('Faltan 2 datos obligatorios')
  const [summaryBox, buttonBox] = await Promise.all([summary.boundingBox(), dialog.getByRole('button', { name: 'Crear Docente' }).boundingBox()])
  expect(summaryBox && buttonBox && summaryBox.y < buttonBox.y && buttonBox.y - summaryBox.y < 120).toBe(true)

  await ci.fill('12345')
  await expect(ci).not.toHaveAttribute('aria-invalid', 'true')
})

test('a complete teacher form still creates the teacher and search still reaches the server', async ({ page }) => {
  const { listRequests } = await mockTeachers(page)
  const created: unknown[] = []
  await page.route('**/api/teachers', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    created.push(route.request().postDataJSON())
    return route.fulfill({ status: 201, json: teacher(77, { ci: '12345', full_name: 'Ana Nueva' }) })
  })
  await page.goto('/teachers')

  await page.getByLabel('Buscar docentes').fill('Ana')
  await expect.poll(() => listRequests.some((url) => url.searchParams.get('search') === 'Ana')).toBe(true)

  await page.getByRole('button', { name: 'Nuevo Docente' }).click()
  const dialog = page.getByRole('dialog', { name: 'Nuevo Docente' })
  await dialog.locator('#teacher-ci').fill('12345')
  await dialog.locator('#teacher-full-name').fill('Ana Nueva')
  await dialog.getByRole('button', { name: 'Crear Docente' }).click()

  await expect.poll(() => created).toEqual([{ ci: '12345', full_name: 'Ana Nueva' }])
  await expect(dialog).toBeHidden()
})
