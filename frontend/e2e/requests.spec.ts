import { expect, test } from '@playwright/test'

import { authenticateAdmin } from './support/admin'
import { mockAuthenticatedDocente } from './support/api'
import { collidingMondaySchedule } from './support/fixtures'

test('responded request shows the historical resolution separately from admin observations', async ({ page }) => {
  await mockAuthenticatedDocente(page, collidingMondaySchedule, [
    {
      id: 7,
      teacher_ci: '12345678',
      month: 4,
      year: 2026,
      request_type: 'schedule_detail',
      message: 'Please confirm my Monday schedule.',
      status: 'approved',
      admin_response: 'Verified against the active assignment.',
      responded_at: '2026-04-10T12:00:00',
      created_at: '2026-04-09T12:00:00',
      resolution_snapshot: {
        kind: 'schedule_detail',
        academic_period: 'I/2026',
        designations: collidingMondaySchedule.designations,
      },
    },
  ])

  await page.goto('/portal/requests')
  await page.getByRole('button', { name: 'Ver detalle' }).click()

  await expect(page.getByRole('heading', { name: 'Información resuelta' })).toBeVisible()
  const anatomy = page.getByRole('article').filter({ hasText: 'Anatomy I (M1)' })
  await expect(anatomy).toBeVisible()
  await expect(anatomy.getByText('Lunes: 08:00–09:30 · 2h')).toBeVisible()
  await expect(page.getByText('Observaciones del administrador', { exact: true })).toBeVisible()
  await expect(page.getByText('Verified against the active assignment.')).toBeVisible()
})

// UX wave 2 (S6): the dialog of a resolved request never borrows the previous read of another request.
test('consecutive «Ver detalle» of resolved requests each show their own teacher and period, with no live billing and no planilla read', async ({ page }) => {
  const resolved = (id: number, teacher: string, ci: string, month: number) => ({
    id, teacher_ci: ci, teacher_name: teacher, month, year: 2026, request_type: 'hours_summary', message: `Mensaje ${id}`, status: 'approved',
    admin_response: `Respuesta ${id}`, responded_at: '2026-04-10T12:00:00', created_at: '2026-04-09T12:00:00', resolution_snapshot: null,
  })
  const planillaReads: string[] = []
  page.on('request', (request) => { if (new URL(request.url()).pathname.startsWith('/api/planilla/')) planillaReads.push(request.url()) })
  await authenticateAdmin(page)
  await page.route('**/api/detail-requests', (route) => route.fulfill({ json: [resolved(1, 'ANA ALFA', 'CI-A', 3), resolved(2, 'BEATRIZ BETA', 'CI-B', 7)] }))
  await page.goto('/requests')

  const dialog = page.getByRole('dialog', { name: 'Detalle de Solicitud' })
  for (const [row, teacher, period] of [['ANA ALFA', 'ANA ALFA', 'Marzo 2026'], ['BEATRIZ BETA', 'BEATRIZ BETA', 'Julio 2026'], ['ANA ALFA', 'ANA ALFA', 'Marzo 2026']]) {
    await page.getByRole('row').filter({ hasText: row }).getByRole('button', { name: 'Ver detalle' }).click()
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText(`Docente: ${teacher}`)
    await expect(dialog).toContainText(`Período: ${period}`)
    await expect(dialog.getByText('Total a facturar')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  }
  expect(planillaReads).toEqual([])
})
