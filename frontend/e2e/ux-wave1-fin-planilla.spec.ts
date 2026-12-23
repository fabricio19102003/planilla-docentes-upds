import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

import { authenticateAdmin } from './support/admin'

const NOW = new Date()
const MONTH = NOW.getMonth() + 1
const YEAR = NOW.getFullYear()

const ANA = {
  teacher_ci: 'T-1', teacher_name: 'ANA PEREZ', total_base_hours: 40, total_absent_hours: 0, total_payable_hours: 40,
  total_payment: 11970, designation_count: 1, has_biometric: true, has_retention: true, retention_amount: 1530, final_payment: 11970,
}
const BRUNO = {
  teacher_ci: 'T-2', teacher_name: 'BRUNO ROJAS', total_base_hours: 20, total_absent_hours: 0, total_payable_hours: 20,
  total_payment: 500, designation_count: 1, has_biometric: true, has_retention: false, retention_amount: 0, final_payment: 500,
}

function detail() {
  return {
    month: MONTH, year: YEAR, total_teachers: 2, total_designations: 2, total_payment: 12470,
    detail: [], teacher_totals: [ANA, BRUNO], warnings: [], has_stored_planilla: false,
  }
}

function historyItem(overrides: Record<string, unknown> = {}) {
  return {
    id: 1, month: MONTH, year: YEAR, generated_at: '2026-11-21T10:00:00', file_path: 'planilla.xlsx', total_teachers: 2,
    total_hours: 60, total_payment: '12470.00', data_status: 'available', status: 'generated', start_date: `${YEAR}-01-21`,
    end_date: `${YEAR}-02-20`, discount_mode: 'attendance', excluded_days_json: null, ...overrides,
  }
}

interface Mocks {
  history?: unknown[]
  publication?: unknown
}

async function mockPlanilla(page: Page, { history = [], publication = null }: Mocks = {}) {
  const calls: Record<string, unknown[]> = { generate: [], emails: [] }
  await authenticateAdmin(page)
  await page.route('**/api/planilla/history', (route) => route.fulfill({ json: history }))
  await page.route('**/api/uploads/biometric/date-range*', (route) => route.fulfill({
    json: { has_data: true, suggested_start: `${YEAR}-01-21`, suggested_end: `${YEAR}-02-20` },
  }))
  await page.route('**/api/planilla/*/*/detail*', (route) => route.fulfill({ json: detail() }))
  await page.route('**/api/billing/publication/*/*', (route) => (
    publication
      ? route.fulfill({ json: publication })
      : route.fulfill({ status: 404, json: { detail: 'No hay publicación' } })
  ))
  await page.route('**/api/planilla/generate', async (route) => {
    calls.generate.push(route.request().postDataJSON())
    await route.fulfill({
      json: {
        planilla_id: 5, month: MONTH, year: YEAR, file_path: 'x.xlsx', total_teachers: 2, total_hours: 60,
        total_payment: '12470.00', warnings: [], discount_mode: 'attendance',
      },
    })
  })
  await page.route('**/api/billing/send-emails', async (route) => {
    calls.emails.push(route.request().postDataJSON())
    await route.fulfill({ json: { sent: 0, failed: 0, skipped: 2 } })
  })
  return calls
}

async function chooseMode(page: Page) {
  await page.getByRole('radio', { name: /Con descuentos por asistencia/ }).click()
  // «Se generará…» appears when the dates and the preview settled; before that the detail table may reload.
  await expect(page.getByText(/Se generará: Teóricas/)).toBeVisible()
}

test('a manual adjustment cannot be negative, needs a reason and is listed in the confirmation', async ({ page }) => {
  const calls = await mockPlanilla(page)
  await page.goto('/planilla')
  await chooseMode(page)
  await expect(page.getByText('ANA PEREZ')).toBeVisible()

  await page.getByRole('button', { name: 'Ajustar monto de ANA PEREZ' }).click()
  const amount = page.getByLabel('Monto del ajuste de ANA PEREZ')
  await amount.fill('-5')
  await page.getByRole('button', { name: 'Confirmar ajuste' }).click()
  await expect(page.getByText('El ajuste no puede ser negativo; el mínimo es Bs 0,00.')).toBeVisible()
  await expect(page.getByText('Escribe el motivo del ajuste.')).toBeVisible()
  await expect(amount).toHaveAttribute('aria-invalid', 'true')

  await amount.fill('11850')
  await page.getByLabel('Motivo del ajuste de ANA PEREZ').fill('Reemplazo del 3 al 7')
  await page.getByRole('button', { name: 'Confirmar ajuste' }).click()

  await expect(page.getByText('−Bs 120,00').first()).toBeVisible()
  await expect(page.getByText('Reemplazo del 3 al 7').first()).toBeVisible()
  await expect(page.getByText('1 ajuste(s) de monto pendiente(s)')).toBeVisible()

  await page.getByRole('button', { name: 'Generar Planilla' }).click()
  const dialog = page.getByRole('alertdialog', { name: /Generar planilla de Teóricas/ })
  await expect(dialog.getByText('Ajustes manuales')).toBeVisible()
  await expect(dialog.getByText('1 (Δ −Bs 120,00)')).toBeVisible()
  await expect(dialog.getByText('ANA PEREZ: Bs 11.970,00 → Bs 11.850,00 (−Bs 120,00) · Reemplazo del 3 al 7')).toBeVisible()
  await dialog.getByRole('button', { name: 'Generar' }).click()

  await expect.poll(() => calls.generate).toHaveLength(1)
  expect(calls.generate[0]).toMatchObject({
    payment_overrides: { 'T-1': 11850 },
    payment_override_reasons: { 'T-1': 'Reemplazo del 3 al 7' },
  })
})

test('generating without adjustments keeps the confirmation as it was and sends no reasons', async ({ page }) => {
  const calls = await mockPlanilla(page)
  await page.goto('/planilla')
  await chooseMode(page)
  await expect(page.getByText('ANA PEREZ')).toBeVisible()

  await page.getByRole('button', { name: 'Generar Planilla' }).click()
  const dialog = page.getByRole('alertdialog', { name: /Generar planilla de Teóricas/ })
  await expect(dialog.getByText('Ajustes manuales')).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Generar' }).click()

  await expect.poll(() => calls.generate).toHaveLength(1)
  expect(calls.generate[0]).toMatchObject({ payment_overrides: {}, payment_override_reasons: {} })
})

test('a failed Excel download tells the reason of the server and keeps working', async ({ page }) => {
  await mockPlanilla(page, { history: [historyItem()] })
  await page.route('**/api/planilla/1/download', (route) => route.fulfill({
    status: 404, contentType: 'application/json', body: JSON.stringify({ detail: 'Archivo de planilla no encontrado' }),
  }))
  await page.goto('/planilla')

  await page.getByRole('button', { name: 'Excel' }).click()

  await expect(page.getByText('No se pudo descargar el archivo')).toBeVisible()
  await expect(page.getByText('Archivo de planilla no encontrado')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Excel' })).toBeEnabled()
})

test('a failed salary report download also says why', async ({ page }) => {
  await mockPlanilla(page, { history: [historyItem()] })
  await page.route('**/api/planilla/salary-report', (route) => route.fulfill({
    status: 409, contentType: 'application/json', body: JSON.stringify({ detail: 'La planilla no tiene datos para el período' }),
  }))
  await page.goto('/planilla')

  await page.getByRole('button', { name: 'Salarios' }).click()

  await expect(page.getByText('No se pudo descargar el archivo')).toBeVisible()
  await expect(page.getByText('La planilla no tiene datos para el período')).toBeVisible()
})

test('a failed generation shows the reason of the server instead of a generic hint', async ({ page }) => {
  await mockPlanilla(page)
  await page.route('**/api/planilla/generate', (route) => route.fulfill({
    status: 409, json: { detail: { code: 'payroll_data_error', message: 'Falta procesar la asistencia de octubre.' } },
  }))
  await page.goto('/planilla')
  await chooseMode(page)
  await expect(page.getByText('ANA PEREZ')).toBeVisible()

  await page.getByRole('button', { name: 'Generar Planilla' }).click()
  await page.getByRole('alertdialog', { name: /Generar planilla de Teóricas/ }).getByRole('button', { name: 'Generar' }).click()

  await expect(page.getByText('Falta procesar la asistencia de octubre.')).toBeVisible()
  await expect(page.getByText('Verifica que la asistencia esté procesada')).toHaveCount(0)
})

const PUBLISHED = {
  id: 1, month: MONTH, year: YEAR, status: 'published', published_at: '2026-11-25T10:00:00', total_teachers: 2, total_payment: 12000,
}

test('sending e-mails asks first and always reports sent, failed and skipped', async ({ page }) => {
  const calls = await mockPlanilla(page, { history: [historyItem({ status: 'approved' })], publication: PUBLISHED })
  await page.route('**/api/billing/notifications/readiness*', (route) => route.fulfill({ json: { ready: false } }))
  await page.goto('/planilla')
  // The planilla of the month exists, so its stored mode is used and the generator stays folded (wave 2, FIN H14).
  await expect(page.getByText('ANA PEREZ')).toBeVisible()
  await page.getByText('Seleccionar todos').click()

  await page.getByRole('button', { name: 'Enviar correo' }).click()
  const dialog = page.getByRole('alertdialog', { name: 'Enviar correos de facturación' })
  await expect(dialog.getByText('Docentes')).toBeVisible()
  await expect(dialog.getByText('2', { exact: true })).toBeVisible()
  await expect(dialog.getByText('Canal')).toBeVisible()
  await expect(dialog.getByText('Correo electrónico')).toBeVisible()
  expect(calls.emails).toEqual([])
  await dialog.getByRole('button', { name: 'Enviar correos' }).click()

  await expect.poll(() => calls.emails).toEqual([{ month: MONTH, year: YEAR, teacher_cis: ['T-1', 'T-2'] }])
  const result = page.getByRole('status').filter({ hasText: 'Resultado del envío de correos' })
  await expect(result).toContainText('0 enviado(s)')
  await expect(result).toContainText('0 fallido(s)')
  await expect(result).toContainText('2 omitido(s)')
  await expect(result).toContainText('No se envió ningún correo')
})

test('the planilla shows one status path and never says ready to publish once it is published', async ({ page }) => {
  await mockPlanilla(page, { history: [historyItem({ status: 'approved' })], publication: PUBLISHED })
  await page.route('**/api/billing/notifications/readiness*', (route) => route.fulfill({ json: { ready: false } }))
  await page.goto('/planilla')

  const path = page.getByRole('list', { name: 'Estado de la planilla' })
  await expect(path.getByRole('listitem')).toHaveText([/Generada/, /Aprobada/, /Publicada/])
  await expect(path.getByRole('listitem').nth(2)).toHaveAttribute('aria-current', 'step')
  await expect(page.getByText('Aprobada — lista para publicar')).toHaveCount(0)
  await expect(page.getByText('Lista para publicar')).toHaveCount(0)
})

test('an approved planilla not yet published is ready to publish', async ({ page }) => {
  await mockPlanilla(page, { history: [historyItem({ status: 'approved' })] })
  await page.goto('/planilla')

  const path = page.getByRole('list', { name: 'Estado de la planilla' })
  await expect(path.getByRole('listitem').nth(1)).toHaveAttribute('aria-current', 'step')
  await expect(page.getByText('Lista para publicar').first()).toBeVisible()
})

test('the totals say what they include: net after retention, gross and retention', async ({ page }) => {
  await mockPlanilla(page)
  await page.goto('/planilla')
  await chooseMode(page)

  await expect(page.getByText('Total neto a pagar (después de retención)')).toBeVisible()
  await expect(page.getByText('Bs 12.470,00').first()).toBeVisible()
  await expect(page.getByText('Total bruto')).toBeVisible()
  await expect(page.getByText('Bs 14.000,00').first()).toBeVisible()
  await expect(page.getByText('Retención 13%', { exact: false }).first()).toBeVisible()
  await expect(page.getByText('Bs 1.530,00').first()).toBeVisible()
})

const PRACTICE_ROW = {
  teacher_ci: 'P-1', teacher_name: 'ELSA ESPINOZA', subject: 'Clínica Médica', group_code: 'P1', semester: '6',
  source_kind: 'legacy', source_key: 'legacy:9', activity_kind: 'practice', effective_from: null, effective_to: null,
  base_monthly_hours: 24, absent_hours: 6, payable_hours: 18, rate_per_hour: 50, calculated_payment: 900,
  retention_rate: 0.13, retention_amount: 117, final_payment: 783, has_retention: true, observation: '',
}

test('practice planilla: adjustments also need a reason, and the stored ones can be completed in one step', async ({ page }) => {
  const generated: unknown[] = []
  await authenticateAdmin(page)
  await page.route('**/api/practice-planilla/history', (route) => route.fulfill({
    json: [historyItem({ id: 7, status: 'generated', payment_overrides_json: { 'P-1': 700 } })],
  }))
  await page.route('**/api/uploads/biometric/date-range*', (route) => route.fulfill({
    json: { has_data: true, suggested_start: `${YEAR}-01-21`, suggested_end: `${YEAR}-02-20` },
  }))
  await page.route('**/api/practice-planilla/*/*/detail*', (route) => route.fulfill({
    json: { month: MONTH, year: YEAR, rows: [PRACTICE_ROW], total_gross: 900, total_retention: 117, total_net: 783, total_teachers: 1, warnings: [] },
  }))
  await page.route('**/api/billing/publication/*/*', (route) => route.fulfill({ status: 404, json: { detail: 'No hay publicación' } }))
  await page.route('**/api/practice-planilla/generate', async (route) => {
    generated.push(route.request().postDataJSON())
    await route.fulfill({
      json: { planilla_id: 8, month: MONTH, year: YEAR, file_path: 'x.xlsx', total_teachers: 1, total_hours: 18, total_payment: '700.00', warnings: [], discount_mode: 'attendance' },
    })
  })
  await page.goto('/planilla?tab=practicas')
  await page.getByRole('radio', { name: /Con descuentos por asistencia/ }).click()

  // The adjustment stored with the planilla comes back without a reason: generating waits until it has one.
  await expect(page.getByText('1 ajuste(s) sin motivo: no se puede generar hasta completarlo.')).toBeVisible()
  await expect(page.getByText('Falta el motivo de 1 ajuste(s) de monto')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Generar Planilla' })).toBeDisabled()

  await page.getByLabel('Motivo para los ajustes sin motivo').fill('Ajuste acordado con decanato')
  await page.getByRole('button', { name: 'Aplicar a los 1 sin motivo' }).click()
  await expect(page.getByText(/Se generará: Prácticas/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Generar Planilla' })).toBeEnabled()

  await page.getByRole('button', { name: 'Ajustar monto de ELSA ESPINOZA' }).click()
  await page.getByLabel('Monto del ajuste de ELSA ESPINOZA').fill('-1')
  await page.getByRole('button', { name: 'Confirmar ajuste' }).click()
  await expect(page.getByText('El ajuste no puede ser negativo; el mínimo es Bs 0,00.')).toBeVisible()
  await page.getByRole('button', { name: 'Cancelar ajuste' }).click()

  await page.getByRole('button', { name: 'Generar Planilla' }).click()
  const dialog = page.getByRole('alertdialog', { name: /Generar planilla de Prácticas/ })
  await expect(dialog.getByText('ELSA ESPINOZA: Bs 783,00 → Bs 700,00 (−Bs 83,00) · Ajuste acordado con decanato')).toBeVisible()
  await dialog.getByRole('button', { name: 'Generar' }).click()

  await expect.poll(() => generated).toHaveLength(1)
  expect(generated[0]).toMatchObject({
    payment_overrides: { 'P-1': 700 },
    payment_override_reasons: { 'P-1': 'Ajuste acordado con decanato' },
  })
})
