import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

import { authenticateAdmin } from './support/admin'

// ux-wave3-polish S5: a confirmation for a destructive action is an alert dialog and opens with focus on the safe action.

const allowed = { allowed: true, reason: null }

function teacher(index: number) {
  return {
    ci: `CI-${index}`, full_name: `DOCENTE ${String(index).padStart(2, '0')}`, email: null, phone: null, gender: null,
    external_permanent: null, academic_level: null, profession: null, specialty: null, bank: null,
    account_number: null, nit: null, sap_code: null, invoice_retention: null, avatar_url: null, is_active: true,
    created_at: '2026-01-01T00:00:00', updated_at: null,
  }
}

const designation = {
  id: 1, teacher_ci: 'CI-E2E', teacher_name: 'ANA DOCENTE', subject: 'ANATOMIA HUMANA I', semester: 'PRIMERO',
  group_code: 'M-1', academic_period: 'II/2026', designation_type: 'regular',
  schedule_json: [{ dia: 'lunes', hora_inicio: '08:00', hora_fin: '09:30', duracion_minutos: 90, horas_academicas: 2 }],
  semester_hours: 40, monthly_hours: 8, weekly_hours: 2, weekly_hours_calculated: 2, schedule_raw: 'Lunes: 08:00-09:30',
  contract_start_date: '2026-08-10', contract_end_date: '2026-12-18', created_at: '2026-08-01T00:00:00',
  status: 'active', has_contract: false, attendance_count: 0,
  actions: { edit: allowed, edit_dates: allowed, finalize: allowed, delete: allowed },
}

async function mockTeachers(page: Page) {
  const calls: string[] = []
  await authenticateAdmin(page)
  await page.route('**/api/teachers?*', (route) => {
    const items = Array.from({ length: 15 }, (_, index) => teacher(index + 1))
    return route.fulfill({ json: { items, total: items.length, page: 1, per_page: 15 } })
  })
  await page.route('**/api/teachers/bulk-*', (route) => {
    calls.push(route.request().url())
    return route.fulfill({ json: { updated: 1, deleted: 1, unchanged: 0, errors: [], blocked: [] } })
  })
  return calls
}

test('«Dar de baja» is an alert dialog with the focus on «Cancelar»; Escape closes it without calling the server', async ({ page }) => {
  const calls = await mockTeachers(page)
  await page.goto('/teachers')
  await page.getByLabel('Seleccionar a DOCENTE 01').click()
  await page.getByRole('button', { name: 'Dar de baja' }).click()

  const dialog = page.getByRole('alertdialog', { name: 'Dar de baja a 1 docente' })
  await expect(dialog).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: 'Cancelar' })).toBeFocused()

  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  expect(calls).toEqual([])
})

test('the permanent deletion keeps the focus on «Cancelar» even though it asks for a typed number', async ({ page }) => {
  const calls = await mockTeachers(page)
  await page.goto('/teachers')
  await page.getByLabel('Seleccionar todos los docentes de la página').click()
  await page.getByRole('button', { name: 'Eliminar definitivamente' }).click()

  const dialog = page.getByRole('alertdialog', { name: 'Eliminar definitivamente 15 docentes' })
  await expect(dialog.getByRole('button', { name: 'Cancelar' })).toBeFocused()
  await expect(dialog.getByRole('button', { name: 'Eliminar definitivamente' })).toBeDisabled()

  await dialog.getByRole('button', { name: 'Cancelar' }).press('Enter')
  await expect(dialog).toBeHidden()
  expect(calls).toEqual([])
})

test('deleting a designation asks in an alert dialog that opens on «Cancelar»', async ({ page }) => {
  const deletes: string[] = []
  await authenticateAdmin(page)
  await page.route('**/api/config/active-period', (route) => route.fulfill({ json: { academic_period: 'II/2026' } }))
  await page.route('**/api/teachers?*', (route) => route.fulfill({ json: { items: [], total: 0, page: 1, per_page: 20 } }))
  await page.route('**/api/admin/designations?*', (route) => route.fulfill({
    json: { academic_period: 'II/2026', periods: ['II/2026'], items: [designation] },
  }))
  await page.route('**/api/admin/designations/1', (route) => {
    deletes.push(route.request().method())
    return route.fulfill({ json: { regenerate: [], warnings: [] } })
  })
  await page.goto('/designations')

  await page.getByRole('button', { name: 'Eliminar ANATOMIA HUMANA I M-1' }).click()
  const dialog = page.getByRole('alertdialog', { name: '¿Eliminar esta designación?' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Cancelar' })).toBeFocused()

  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  expect(deletes).toEqual([])
})

test('previous behaviour: confirming still runs the action', async ({ page }) => {
  const calls = await mockTeachers(page)
  await page.goto('/teachers')
  await page.getByLabel('Seleccionar a DOCENTE 01').click()
  await page.getByRole('button', { name: 'Dar de baja' }).click()
  await page.getByRole('alertdialog', { name: 'Dar de baja a 1 docente' }).getByRole('button', { name: 'Dar de baja' }).click()
  await expect.poll(() => calls.length).toBe(1)
})
