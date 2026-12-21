import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

import { authenticateAdmin } from './support/admin'

const TYPES = ['TITULAR', 'PERMANENTE', 'EXTERNO'] as const
const PROFESSIONS = ['Médico', 'Odontólogo', 'Enfermero', 'Bioquímico']

function teacher(index: number) {
  const n = String(index).padStart(2, '0')
  return {
    ci: `CI-${n}`, full_name: `DOCENTE ${n}`, email: `d${n}@example.com`, phone: null, gender: null,
    external_permanent: TYPES[index % 3], academic_level: null, profession: PROFESSIONS[index % 4], specialty: null, bank: null,
    account_number: null, nit: null, sap_code: null, invoice_retention: null, avatar_url: null, is_active: true,
    created_at: '2026-01-01T00:00:00', updated_at: null,
  }
}

const ROSTER = Array.from({ length: 60 }, (_, index) => teacher(index + 1))

function respond(url: URL) {
  const params = url.searchParams
  const type = params.get('type')
  const search = (params.get('search') ?? '').toLowerCase()
  const sortBy = params.get('sort_by') ?? 'full_name'
  const direction = params.get('sort_dir') === 'desc' ? -1 : 1
  const key = (item: ReturnType<typeof teacher>) => (sortBy === 'ci' ? item.ci : sortBy === 'profession' ? item.profession : sortBy === 'type' ? item.external_permanent : item.full_name)
  const items = ROSTER
    .filter((item) => (!type || item.external_permanent === type) && (!search || item.full_name.toLowerCase().includes(search) || item.ci.toLowerCase().includes(search)))
    .sort((a, b) => direction * String(key(a)).localeCompare(String(key(b))) || a.full_name.localeCompare(b.full_name))
  const perPage = Number(params.get('per_page') ?? 50)
  const page = Number(params.get('page') ?? 1)
  return { items: items.slice((page - 1) * perPage, page * perPage), total: items.length, page, per_page: perPage }
}

async function mockTeachers(page: Page) {
  const requests: URL[] = []
  await authenticateAdmin(page)
  await page.route('**/api/teachers?*', async (route) => {
    const url = new URL(route.request().url())
    requests.push(url)
    await route.fulfill({ json: respond(url) })
  })
  await page.route('**/api/teachers/professions', (route) => route.fulfill({ json: ['Bioquímico', 'Enfermero', 'Médico', 'Odontólogo'] }))
  return requests
}

test('the list comes in pages of 25 sorted by name', async ({ page }) => {
  const requests = await mockTeachers(page)
  await page.goto('/teachers')

  await expect(page.getByText('DOCENTE 01', { exact: true })).toBeVisible()
  await expect.poll(() => requests.at(-1)?.searchParams.get('per_page')).toBe('25')
  await expect(page.getByText('Página 1 de 3')).toBeVisible()
  await expect(page.getByRole('columnheader', { name: /nombre completo/i })).toHaveAttribute('aria-sort', 'ascending')
  await page.getByRole('button', { name: 'Siguiente' }).click()
  await expect(page.getByText('DOCENTE 26', { exact: true })).toBeVisible()
})

test('the name opens the teacher and the old link keeps working', async ({ page }) => {
  await mockTeachers(page)
  await page.route('**/api/teachers/CI-01', (route) => route.fulfill({ status: 404, json: { detail: 'x' } }))
  await page.goto('/teachers')

  const link = page.getByRole('link', { name: 'DOCENTE 01' })
  await expect(link).toHaveAttribute('href', '/teachers/CI-01')
  await expect(page.getByRole('row', { name: /DOCENTE 02/ }).getByRole('link', { name: /Ver más/ })).toBeVisible()
  await link.click()
  await expect(page).toHaveURL(/\/teachers\/CI-01$/)
})

test('a click on a header sorts on the server and starts again from the first page', async ({ page }) => {
  const requests = await mockTeachers(page)
  await page.goto('/teachers')
  await page.getByRole('button', { name: 'Siguiente' }).click()
  await expect(page.getByText('Página 2 de 3')).toBeVisible()

  const name = page.getByRole('columnheader', { name: /nombre completo/i })
  await name.getByRole('button').click()
  await expect(name).toHaveAttribute('aria-sort', 'descending')
  await expect.poll(() => requests.at(-1)?.searchParams.get('sort_by')).toBe('full_name')
  await expect.poll(() => requests.at(-1)?.searchParams.get('sort_dir')).toBe('desc')
  await expect.poll(() => requests.at(-1)?.searchParams.get('page')).toBe('1')
  await expect(page.getByText('DOCENTE 60', { exact: true })).toBeVisible()

  const profession = page.getByRole('columnheader', { name: /profesión/i })
  await profession.getByRole('button').click()
  await expect(profession).toHaveAttribute('aria-sort', 'ascending')
  await expect(name).toHaveAttribute('aria-sort', 'none')
  await expect.poll(() => requests.at(-1)?.searchParams.get('sort_by')).toBe('profession')
  await expect.poll(() => requests.at(-1)?.searchParams.get('sort_dir')).toBe('asc')

  await page.getByRole('columnheader', { name: /^tipo/i }).getByRole('button').click()
  await expect.poll(() => requests.at(-1)?.searchParams.get('sort_by')).toBe('type')
  await page.getByRole('columnheader', { name: /c\.i\./i }).getByRole('button').click()
  await expect.poll(() => requests.at(-1)?.searchParams.get('sort_by')).toBe('ci')
})

test('the type filter narrows the list on the server and «Todos los tipos» brings everyone back', async ({ page }) => {
  const requests = await mockTeachers(page)
  await page.goto('/teachers')
  await expect(page.getByText('Página 1 de 3')).toBeVisible()

  await page.getByLabel('Tipo', { exact: true }).click()
  await page.getByRole('option', { name: 'Titular', exact: true }).click()
  await expect(page.getByText('20 docentes')).toBeVisible()
  await expect.poll(() => requests.at(-1)?.searchParams.get('type')).toBe('TITULAR')
  await expect.poll(() => requests.at(-1)?.searchParams.get('page')).toBe('1')
  await expect(page.getByText('Página 1 de 1')).toHaveCount(0)

  await page.getByLabel('Tipo', { exact: true }).click()
  await page.getByRole('option', { name: 'Todos los tipos' }).click()
  await expect(page.getByText('60 docentes')).toBeVisible()
  // The unfiltered list is the one cached from the first load, so no new request is needed to show it.
  await expect(page.getByText('Página 1 de 3')).toBeVisible()
})

test('the profession field suggests the professions already in use', async ({ page }) => {
  await mockTeachers(page)
  await page.goto('/teachers')
  await page.getByRole('button', { name: 'Nuevo Docente' }).click()

  const dialog = page.getByRole('dialog', { name: 'Nuevo Docente' })
  const profession = dialog.getByLabel('Profesión')
  const listId = await profession.getAttribute('list')
  expect(listId).toBeTruthy()
  await expect(page.locator(`datalist#${listId} option`)).toHaveCount(4)
  await expect(page.locator(`datalist#${listId} option[value="Médico"]`)).toHaveCount(1)
})
