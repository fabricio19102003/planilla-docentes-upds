import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

import { authenticateAdmin } from './support/admin'

const settings = {
  active_academic_period: 'I/2026', company_name: 'UNIPANDO S.R.L.', company_nit: '456850023', hourly_rate: 70,
  practice_hourly_rate: 50, academic_hour_minutes: 45, docente_can_edit_profile: false, docente_can_edit_photo: false,
  whatsapp_billing_delivery: {
    requested_enabled: false, effective_enabled: false, can_enable: false, blocking_reasons: [], readiness: {}, worker_heartbeat_at: null,
  },
  contract_representative_name: 'Rep', contract_representative_ci: '1', contract_power_number: '1', contract_power_date: '2026-01-01',
  contract_notary_office: '1', contract_notary_name: 'N', contract_city: 'Cobija',
}

async function mockSettings(page: Page, putStatus = 200, putBody: unknown = null) {
  const puts: unknown[] = []
  await authenticateAdmin(page)
  await page.route('**/api/admin/settings', async (route) => {
    if (route.request().method() === 'PUT') {
      puts.push(route.request().postDataJSON())
      const body = (puts.at(-1) ?? {}) as Record<string, unknown>
      return route.fulfill({ status: putStatus, json: putBody ?? { ...settings, ...body } })
    }
    return route.fulfill({ json: settings })
  })
  return puts
}

test('an invalid period is stopped in the form with the expected format and nothing is sent', async ({ page }) => {
  const puts = await mockSettings(page)
  await page.goto('/settings')
  const period = page.getByLabel('Período Académico Activo')

  await period.fill('xx')
  await page.getByRole('button', { name: 'Guardar Cambios' }).click()

  await expect(period).toHaveAttribute('aria-invalid', 'true')
  await expect(page.getByText('El período debe tener el formato I/AAAA o II/AAAA, por ejemplo II/2026.').first()).toBeVisible()
  await expect(period).toBeFocused()
  expect(puts).toEqual([])
})

test('saving asks for confirmation with before → after, warns about a rate that jumps and only then sends', async ({ page }) => {
  const puts = await mockSettings(page)
  await page.goto('/settings')

  await page.getByLabel('Período Académico Activo').fill('II/2026')
  await page.getByLabel('Tarifa por Hora — Teoría (Bs)').fill('7000')
  await page.getByRole('button', { name: 'Guardar Cambios' }).click()

  const dialog = page.getByRole('alertdialog', { name: 'Confirmar cambios de configuración' })
  await expect(dialog.getByText('I/2026 → II/2026')).toBeVisible()
  await expect(dialog.getByText('Bs 70,00 → Bs 7.000,00')).toBeVisible()
  await expect(dialog.getByText(/pasa de Bs 70,00 a Bs 7.000,00 \(\+9\.900 %\)/)).toBeVisible()
  await expect(dialog.getByText('Afecta a todas las planillas y contratos nuevos.', { exact: false })).toBeVisible()
  expect(puts).toEqual([])

  await dialog.getByRole('button', { name: 'Cancelar' }).click()
  expect(puts).toEqual([])

  await page.getByRole('button', { name: 'Guardar Cambios' }).click()
  await dialog.getByRole('button', { name: 'Guardar cambios' }).click()
  await expect.poll(() => puts).toEqual([{ active_academic_period: 'II/2026', hourly_rate: 7000 }])
  await expect(page.getByText('Configuración guardada correctamente.')).toBeVisible()
})

test('a small change confirms without the rate warning and a server refusal shows its reason', async ({ page }) => {
  const puts = await mockSettings(page, 422, { detail: 'El período debe tener el formato I/AAAA o II/AAAA, por ejemplo II/2026.' })
  await page.goto('/settings')

  await page.getByLabel('Tarifa por Hora — Teoría (Bs)').fill('75')
  await page.getByRole('button', { name: 'Guardar Cambios' }).click()
  const dialog = page.getByRole('alertdialog', { name: 'Confirmar cambios de configuración' })
  await expect(dialog.getByText('Bs 70,00 → Bs 75,00')).toBeVisible()
  await expect(dialog.getByText('Revisá que no sea un error de tipeo.', { exact: false })).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Guardar cambios' }).click()

  await expect.poll(() => puts).toEqual([{ hourly_rate: 75 }])
  await expect(page.getByRole('alert').filter({ hasText: 'No se pudo guardar la configuración.' })).toContainText('El período debe tener el formato')
})
