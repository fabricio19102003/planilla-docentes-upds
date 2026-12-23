import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

import { adminUser, authenticateAdmin } from './support/admin'

const allowed = { allowed: true, reason: null }
const USED_REASON = 'Tiene asistencia registrada; usa Finalizar.'
const MIN_TARGET = 32

function designation(overrides: Record<string, unknown> = {}) {
  return {
    id: 1, teacher_ci: 'CI-E2E', teacher_name: 'ANA DOCENTE', subject: 'ANATOMIA HUMANA I', semester: 'PRIMERO',
    group_code: 'M-1', academic_period: 'II/2026', designation_type: 'regular',
    schedule_json: [{ dia: 'lunes', hora_inicio: '08:00', hora_fin: '09:30', duracion_minutos: 90, horas_academicas: 2 }],
    semester_hours: 40, monthly_hours: 8, weekly_hours: 2, weekly_hours_calculated: 2, schedule_raw: 'Lunes: 08:00-09:30',
    contract_start_date: '2026-08-10', contract_end_date: '2026-12-18', created_at: '2026-08-01T00:00:00',
    status: 'active', has_contract: false, attendance_count: 0,
    actions: { edit: allowed, edit_dates: allowed, finalize: allowed, delete: allowed },
    ...overrides,
  }
}

const used = designation({
  id: 2, teacher_ci: 'CI-2', teacher_name: 'BRUNO ROJAS', subject: 'PRACTICA CLINICA', designation_type: 'practice',
  attendance_count: 12, has_contract: true,
  actions: { edit: allowed, edit_dates: allowed, finalize: allowed, delete: { allowed: false, reason: USED_REASON } },
})

async function mockDesignations(page: Page) {
  await authenticateAdmin(page)
  await page.route('**/api/config/active-period', (route) => route.fulfill({ json: { academic_period: 'II/2026' } }))
  await page.route('**/api/teachers?*', (route) => route.fulfill({ json: { items: [{ ci: 'CI-E2E', full_name: 'ANA DOCENTE' }], total: 1, page: 1, per_page: 20 } }))
  await page.route('**/api/admin/designations?*', (route) => route.fulfill({
    json: { academic_period: 'II/2026', periods: ['II/2026'], items: [designation(), used] },
  }))
}

async function size(locator: ReturnType<Page['locator']>) {
  const box = await locator.boundingBox()
  return { width: box?.width ?? 0, height: box?.height ?? 0 }
}

// ── Designations: «Eliminar» is blocked like «Finalizar», with its reason ───────────────────────────────

test('FIN H25: a designation that cannot be deleted has Eliminar disabled with the reason, not a dialog that says so', async ({ page }) => {
  await mockDesignations(page)
  await page.goto('/designations')

  const blocked = page.getByRole('button', { name: 'Eliminar PRACTICA CLINICA M-1' })
  await expect(blocked).toBeDisabled()
  await expect(blocked).toHaveAccessibleDescription(USED_REASON)
  await blocked.click({ force: true })
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('FIN H25: on a phone the reason of a blocked Eliminar is visible text under the actions', async ({ page }, testInfo) => {
  test.skip(!testInfo.project.name.startsWith('mobile'), 'The card layout is the phone one; the table shows the reason on hover.')
  await mockDesignations(page)
  await page.goto('/designations')

  await expect(page.getByText(USED_REASON)).toBeVisible()
})

test('a designation that can be deleted still opens the confirmation and only that one is blocked', async ({ page }) => {
  await mockDesignations(page)
  await page.goto('/designations')

  const open = page.getByRole('button', { name: 'Eliminar ANATOMIA HUMANA I M-1' })
  await expect(open).toBeEnabled()
  await expect(page.getByRole('button', { name: 'Finalizar' }).first()).toBeEnabled()
  await open.click()
  await expect(page.getByRole('alertdialog', { name: '¿Eliminar esta designación?' })).toBeVisible()
})

test('FIN H25: the delete icon of the table is a comfortable target', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name.startsWith('mobile'), 'The icon-only action belongs to the table.')
  await mockDesignations(page)
  await page.goto('/designations')

  const { width, height } = await size(page.getByRole('button', { name: 'Eliminar ANATOMIA HUMANA I M-1' }))
  expect(Math.min(width, height)).toBeGreaterThanOrEqual(MIN_TARGET)
})

// ── Users: the row actions ──────────────────────────────────────────────────────────────────────────────

test('FIN H25: the actions of a user are at least 32 px and still work', async ({ page }) => {
  await authenticateAdmin(page)
  await page.route('**/api/users**', (route) => route.fulfill({
    json: {
      items: [{ ...adminUser, id: 2, ci: 'DOC-1', full_name: 'Ana Docente', role: 'docente', teacher_ci: 'DOC-1' }],
      total: 1, page: 1, per_page: 15, summary: { total: 1, admins: 0, docentes: 1, active: 1 },
    },
  }))
  await page.route('**/api/teachers**', (route) => route.fulfill({ json: { items: [], total: 0, page: 1, per_page: 200 } }))
  await page.goto('/users')

  for (const name of ['Resetear contraseña de Ana Docente', 'Desactivar a Ana Docente']) {
    const { width, height } = await size(page.getByRole('button', { name }))
    expect(Math.min(width, height), name).toBeGreaterThanOrEqual(MIN_TARGET)
  }
  await page.getByRole('button', { name: 'Desactivar a Ana Docente' }).click()
  await expect(page.getByRole('alertdialog').or(page.getByRole('dialog')).first()).toBeVisible()
})

// ── Teachers: the selection checkbox ────────────────────────────────────────────────────────────────────

test('FIN H25: the checkbox of a teacher is reachable a few pixels around it', async ({ page }) => {
  await authenticateAdmin(page)
  await page.route('**/api/teachers?*', (route) => route.fulfill({
    json: {
      items: [{
        ci: 'CI-01', full_name: 'DOCENTE 01', email: 'd@example.com', phone: null, gender: null, external_permanent: 'TITULAR',
        academic_level: null, profession: 'Médico', specialty: null, bank: null, account_number: null, nit: null, sap_code: null,
        invoice_retention: null, avatar_url: null, is_active: true, created_at: '2026-01-01T00:00:00', updated_at: null,
      }],
      total: 1, page: 1, per_page: 25,
    },
  }))
  await page.route('**/api/teachers/professions', (route) => route.fulfill({ json: [] }))
  await page.goto('/teachers')

  const checkbox = page.getByRole('checkbox', { name: 'Seleccionar a DOCENTE 01' })
  await expect(checkbox).toBeVisible()
  const box = (await checkbox.boundingBox())!
  const reach = MIN_TARGET / 2 - 1
  const hit = await page.evaluate(({ x, y }) => {
    const element = document.elementFromPoint(x, y)
    return element?.closest('[role=checkbox]') !== null
  }, { x: box.x - (reach - box.width / 2), y: box.y + box.height / 2 })
  expect(hit).toBe(true)
  await checkbox.click()
  await expect(checkbox).toBeChecked()
})

// ── Planilla: the adjust pencil ─────────────────────────────────────────────────────────────────────────

test('FIN H25: the adjust pencil of the planilla is at least 32 px and still opens the editor', async ({ page }) => {
  const now = new Date()
  const month = now.getMonth() + 1
  const year = now.getFullYear()
  await authenticateAdmin(page)
  await page.route('**/api/planilla/history', (route) => route.fulfill({
    json: [{
      id: 1, month, year, generated_at: '2026-11-21T10:00:00', file_path: 'planilla.xlsx', total_teachers: 1, total_hours: 40,
      total_payment: '1000.00', data_status: 'available', status: 'generated', start_date: `${year}-01-21`, end_date: `${year}-02-20`,
      discount_mode: 'attendance', excluded_days_json: null,
    }],
  }))
  await page.route('**/api/uploads/biometric/date-range*', (route) => route.fulfill({
    json: { has_data: true, suggested_start: `${year}-01-21`, suggested_end: `${year}-02-20` },
  }))
  await page.route('**/api/planilla/*/*/detail*', (route) => route.fulfill({
    json: {
      month, year, total_teachers: 1, total_designations: 1, total_payment: 1000, warnings: [], has_stored_planilla: true,
      detail: [{
        teacher_ci: 'T-01', teacher_name: 'DOCENTE 01', subject: 'ANATOMIA', semester: 'PRIMERO', group_code: 'M-1',
        source_kind: 'legacy', source_key: 'T-01-0', activity_kind: 'theory', effective_from: null, effective_to: null,
        base_monthly_hours: 12, absent_hours: 0, payable_hours: 12, rate_per_hour: 70, calculated_payment: 840, has_biometric: true,
        late_count: 0, absent_count: 0, observations: [],
      }],
      teacher_totals: [{
        teacher_ci: 'T-01', teacher_name: 'DOCENTE 01', total_base_hours: 40, total_absent_hours: 0, total_payable_hours: 40,
        total_payment: 1000, designation_count: 1, has_biometric: true, has_retention: false, retention_amount: 0, final_payment: 1000,
      }],
    },
  }))
  await page.route('**/api/billing/publication/*/*', (route) => route.fulfill({ status: 404, json: { detail: 'No hay publicación' } }))
  await page.goto('/planilla')

  const pencil = page.getByRole('button', { name: 'Ajustar monto de DOCENTE 01' })
  await expect(pencil).toBeVisible()
  const { width, height } = await size(pencil)
  expect(Math.min(width, height)).toBeGreaterThanOrEqual(MIN_TARGET)
  await pencil.click()
  await expect(page.getByRole('spinbutton').or(page.getByLabel(/monto/i)).first()).toBeVisible()
})
