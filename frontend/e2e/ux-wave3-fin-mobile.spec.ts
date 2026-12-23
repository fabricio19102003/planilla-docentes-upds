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

// ── Contratos ───────────────────────────────────────────────────────────────────────────────────────────

function contractDocument(ci: string, name: string) {
  return {
    id: Number(ci.slice(2)), public_id: `${ci}-1`, teacher_ci: ci, teacher_name: name, academic_period: 'II/2026',
    document_kind: 'original', amendment_sequence: 0, version: 1, effective_date: '2026-08-10', issued_at: '2026-10-30T10:00:00',
    source_digest: 'a'.repeat(64), artifact_sha256: 'b'.repeat(64), artifact_size: 1000, filename: `${ci}.pdf`,
    download_url: `/api/contracts/documents/${ci}/download`, status: 'issued',
    lines: [{
      line_number: 1, activity_kind: 'theory', rate_class: 'regular', hourly_rate: 70, hours: 8, hour_basis: 'weekly', subject_label: 'ANATOMIA',
      group_label: 'M-1', semester_label: 'I', schedule_label: 'Lunes', effective_from: '2026-08-01', effective_to: '2026-12-18',
      source_kind: 'legacy', source_id: 1, change_kind: 'full', previous_hours: null, previous_hourly_rate: null,
    }],
  }
}

test('FIN H21: on a phone the contract figures are two columns with their titles whole and the first teacher is in the first screen', async ({ page }) => {
  await page.setViewportSize(PHONE)
  await authenticateAdmin(page)
  const documents = [contractDocument('T-01', 'TEACHER 01'), contractDocument('T-02', 'TEACHER 02')]
  await page.route('**/api/contracts/history*', (route) => route.fulfill({
    json: {
      items: documents, page: 1, per_page: 15, total_teachers: 2, total_documents: 2,
      kind_counts: { all: 2, original: 2, amendment: 0 }, periods: ['II/2026'],
      summary: { documents: 416, originals: 162, amendments: 254, teachers: 162, hours: 2456, amount: 164800 },
    },
  }))
  await page.route('**/api/admin/settings', (route) => route.fulfill({
    json: { active_academic_period: 'II/2026', hourly_rate: 70, practice_hourly_rate: 50, company_name: 'X', company_nit: '1' },
  }))
  await page.route('**/api/teachers?*', (route) => route.fulfill({ json: { items: [], total: 0, page: 1, per_page: 500 } }))
  await page.goto('/contracts')

  const strip = page.getByRole('region', { name: 'Resumen del historial' })
  await expect(strip).toContainText('Documentos emitidos')
  const titles = await strip.locator('dt').evaluateAll((nodes) => nodes.map((node) => ({ text: node.textContent, cut: node.scrollWidth > node.clientWidth })))
  expect(titles.filter((title) => title.cut)).toEqual([])
  expect((await strip.boundingBox())!.height).toBeLessThan(200)
  const firstTeacher = page.getByRole('heading', { level: 4 }).first()
  await expect(firstTeacher).toBeVisible()
  const box = (await firstTeacher.boundingBox())!
  expect(box.y + box.height).toBeLessThanOrEqual(PHONE.height)
})
