import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

import { adminUser, authenticateAdmin } from './support/admin'

const PHONE = { width: 390, height: 844 }
const DESKTOP = { width: 1280, height: 720 }

function teacher(index: number) {
  const n = String(index).padStart(2, '0')
  return {
    ci: `CI-${n}`, full_name: `DOCENTE ${n}`, email: `docente${n}@universidad.example.com`, phone: null, gender: null,
    external_permanent: 'TITULAR', academic_level: null, profession: 'Médico cirujano', specialty: null, bank: null,
    account_number: null, nit: null, sap_code: null, invoice_retention: null, avatar_url: null, is_active: true,
    created_at: '2026-01-01T00:00:00', updated_at: null,
  }
}

async function mockTeachers(page: Page) {
  await authenticateAdmin(page)
  await page.route('**/api/teachers?*', (route) => route.fulfill({
    json: { items: [teacher(1), teacher(2), teacher(3)], total: 3, page: 1, per_page: 25 },
  }))
  await page.route('**/api/teachers/professions', (route) => route.fulfill({ json: [] }))
}

async function mockUsers(page: Page) {
  await authenticateAdmin(page)
  await page.route('**/api/users**', (route) => route.fulfill({
    json: {
      items: [
        { ...adminUser, id: 2, ci: 'DOC-1', full_name: 'Ana Docente', email: 'ana@example.com', role: 'docente', teacher_ci: 'T-77', last_login: '2026-12-20T14:30:00' },
        { ...adminUser, id: 3, ci: 'ADM-2', full_name: 'Beto Admin', role: 'admin', teacher_ci: null, is_active: false, last_login: null },
      ],
      total: 2, page: 1, per_page: 15, summary: { total: 2, admins: 1, docentes: 1, active: 1 },
    },
  }))
  await page.route('**/api/teachers**', (route) => route.fulfill({ json: { items: [], total: 0, page: 1, per_page: 200 } }))
}

async function insideViewport(page: Page, locator: ReturnType<Page['locator']>) {
  const box = await locator.boundingBox()
  const width = page.viewportSize()!.width
  return box !== null && box.x >= 0 && box.x + box.width <= width
}

// ── Docentes ────────────────────────────────────────────────────────────────────────────────────────────

test('FIN H21: on a phone each teacher is a card with every datum in view, no table to scroll sideways', async ({ page }) => {
  await page.setViewportSize(PHONE)
  await mockTeachers(page)
  await page.goto('/teachers')

  const card = page.getByRole('listitem').filter({ hasText: 'DOCENTE 02' })
  await expect(card).toBeVisible()
  await expect(page.getByRole('table')).toHaveCount(0)
  for (const text of ['CI-02', 'docente02@universidad.example.com', 'Médico cirujano', 'Titular']) {
    const element = card.getByText(text, { exact: true })
    await expect(element, text).toBeVisible()
    expect(await insideViewport(page, element), text).toBe(true)
  }
  await expect(card.getByRole('link', { name: 'DOCENTE 02' })).toHaveAttribute('href', '/teachers/CI-02')
  await expect(card.getByRole('link', { name: /Ver más/ })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
})

test('FIN H21: the cards keep the selection and its bulk actions', async ({ page }) => {
  await page.setViewportSize(PHONE)
  await mockTeachers(page)
  await page.goto('/teachers')

  await page.getByRole('checkbox', { name: 'Seleccionar a DOCENTE 01' }).click()
  await expect(page.getByText('1 docente seleccionado')).toBeVisible()
  await page.getByRole('button', { name: 'Dar de baja' }).click()
  await expect(page.getByRole('dialog').or(page.getByRole('alertdialog')).first()).toBeVisible()
})

test('the teachers table is still the layout on a wide screen', async ({ page }) => {
  await page.setViewportSize(DESKTOP)
  await mockTeachers(page)
  await page.goto('/teachers')

  await expect(page.getByRole('table')).toBeVisible()
  await expect(page.getByRole('row', { name: /DOCENTE 02/ }).getByRole('link', { name: /Ver más/ })).toBeVisible()
  await expect(page.getByRole('listitem').filter({ hasText: 'DOCENTE 02' })).toHaveCount(0)
})

// ── Usuarios ────────────────────────────────────────────────────────────────────────────────────────────

test('FIN H21: on a phone each user is a card with its data and actions in view', async ({ page }) => {
  await page.setViewportSize(PHONE)
  await mockUsers(page)
  await page.goto('/users')

  const card = page.getByRole('listitem').filter({ hasText: 'Ana Docente' })
  await expect(card).toBeVisible()
  await expect(page.getByRole('table')).toHaveCount(0)
  for (const text of ['DOC-1', 'Docente', 'Activo', 'T-77']) {
    const element = card.getByText(text, { exact: true }).first()
    await expect(element, text).toBeVisible()
    expect(await insideViewport(page, element), text).toBe(true)
  }
  const reset = card.getByRole('button', { name: 'Resetear contraseña de Ana Docente' })
  const deactivate = card.getByRole('button', { name: 'Desactivar a Ana Docente' })
  await expect(reset).toBeVisible()
  expect(await insideViewport(page, reset)).toBe(true)
  expect(await insideViewport(page, deactivate)).toBe(true)
  await expect(page.getByRole('listitem').filter({ hasText: 'Beto Admin' }).getByRole('button', { name: 'Activar a Beto Admin' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
})

test('FIN H21: a user card acts like the row did', async ({ page }) => {
  await page.setViewportSize(PHONE)
  await mockUsers(page)
  await page.goto('/users')

  await page.getByRole('listitem').filter({ hasText: 'Ana Docente' }).getByRole('button', { name: 'Desactivar a Ana Docente' }).click()
  await expect(page.getByRole('dialog').or(page.getByRole('alertdialog')).first()).toContainText('Desactivar usuario')
})

test('the users table is still the layout on a wide screen', async ({ page }) => {
  await page.setViewportSize(DESKTOP)
  await mockUsers(page)
  await page.goto('/users')

  await expect(page.getByRole('table')).toBeVisible()
  await expect(page.getByRole('row', { name: /Ana Docente/ }).getByRole('button', { name: 'Resetear contraseña de Ana Docente' })).toBeVisible()
  await expect(page.getByRole('listitem').filter({ hasText: 'Ana Docente' })).toHaveCount(0)
})
