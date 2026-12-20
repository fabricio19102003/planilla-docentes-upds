import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

import { authenticateAdmin } from './support/admin'

const summary = (overrides: Record<string, unknown> = {}) => ({
  recent_uploads: [], latest_attendance_summary: null, billing_period_month: 11, billing_period_year: 2026,
  teacher_count: 3, designation_count: 4, attendance_distribution: [], top_earners: [], group_distribution: [],
  semester_distribution: [], total_monthly_payment: 632928.4, total_regular_payment: 610978.9, total_practice_payment: 21949.5,
  pending_requests: 0, ...overrides,
})

async function mockDashboard(page: Page, data: Record<string, unknown>, planillaStatus = 'approved') {
  await authenticateAdmin(page)
  await page.route('**/api/dashboard/summary', (route) => route.fulfill({ json: data }))
  await page.route('**/api/admin/settings', (route) => route.fulfill({
    json: { active_academic_period: 'II/2026', hourly_rate: 70, practice_hourly_rate: 50, company_name: 'X', company_nit: '1' },
  }))
  await page.route('**/api/planilla/history', (route) => route.fulfill({
    json: [{
      id: 1, month: 11, year: 2026, generated_at: '2026-11-21T10:00:00', file_path: 'x.xlsx', total_teachers: 3, total_hours: 60,
      total_payment: '632928.40', data_status: 'available', status: planillaStatus, start_date: null, end_date: null, discount_mode: 'attendance',
    }],
  }))
  await page.route('**/api/billing/publication/*/*', (route) => route.fulfill({
    json: { id: 1, month: 11, year: 2026, status: 'published', version: 1, total_teachers: 3, total_payment: 632928.4, published_by: 1, published_at: '2026-11-25T10:00:00', unpublished_at: null, notes: null },
  }))
}

test('a published month with no biometric and no attendance shows «Sin datos» on those steps, not a green check', async ({ page }) => {
  await mockDashboard(page, summary())
  await page.goto('/')

  const steps = page.getByRole('list').filter({ has: page.getByRole('link', { name: /Biométrico/ }) })
  const biometric = steps.getByRole('link', { name: /Biométrico/ })
  const attendance = steps.getByRole('link', { name: /Asistencia/ })
  await expect(biometric).toContainText('Sin datos')
  await expect(attendance).toContainText('Sin datos')
  await expect(steps.getByRole('link', { name: /Planilla/ })).toContainText('Completado')
  await expect(steps.getByRole('link', { name: /Publicación/ })).toContainText('Publicada')
})

test('steps with data show what backs them', async ({ page }) => {
  await mockDashboard(page, summary({
    recent_uploads: [
      { id: 2, filename: 'b.xls', upload_date: '2026-12-05T10:00:00', month: 11, year: 2026, total_records: 100, total_teachers: 3, status: 'PROCESSED' },
      { id: 1, filename: 'a.xls', upload_date: '2026-11-20T10:00:00', month: 11, year: 2026, total_records: 100, total_teachers: 3, status: 'PROCESSED' },
    ],
    latest_attendance_summary: { total_slots: 915, attendance_rate: 91.5 },
  }))
  await page.goto('/')

  const steps = page.getByRole('list').filter({ has: page.getByRole('link', { name: /Biométrico/ }) })
  await expect(steps.getByRole('link', { name: /Biométrico/ })).toContainText('2 cargas, última 05/12')
  await expect(steps.getByRole('link', { name: /Asistencia/ })).toContainText('915 horarios procesados')
})

test('the dashboard total says it is net of the retention', async ({ page }) => {
  await mockDashboard(page, summary())
  await page.goto('/')

  await expect(page.getByText('Total neto a pagar (teoría + asistencial, después de retención)')).toBeVisible()
})
