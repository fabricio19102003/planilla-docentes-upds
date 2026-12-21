import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

import { authenticateAdmin, teacherDetail } from './support/admin'

const PREFERENCE = {
  teacher_ci: 'CI-E2E', exists: false, phone_masked: null, is_verified: false, eligible: false, consent_revision: 0,
  consent_source: null, consented_at: null, opted_out: false, opted_out_at: null, has_consent_evidence: false, has_opt_out_evidence: false,
}

const WORKLOAD = {
  source_kind: 'legacy', source_id: 1, source_key: 'legacy:1', designation_id: 1, publication_id: null, published_block_id: null,
  published_assignment_id: null, activity_kind: 'theory', subject: 'ANATOMIA HUMANA I', semester: 'PRIMERO', group_code: 'M-1',
  schedule_json: [], monthly_hours: 8, weekly_hours: 2, effective_from: '2026-08-10', effective_to: '2026-12-18',
}

interface Profile {
  designations?: unknown[]
  finalized?: number
  contracts?: { count: number; latest_period: string | null }
  payments?: unknown[]
}

async function mockProfile(page: Page, { designations = [], finalized = 3, contracts = { count: 2, latest_period: 'II/2026' }, payments = [] }: Profile = {}) {
  await authenticateAdmin(page)
  await page.route('**/api/teachers/CI-E2E', (route) => route.fulfill({
    json: {
      ...teacherDetail(null), full_name: 'ABNER FLORES', designations,
      designation_summary: { academic_period: 'II/2026', finalized }, contracts_summary: contracts,
    },
  }))
  await page.route('**/api/teachers/CI-E2E/recent-payments*', (route) => route.fulfill({ json: payments }))
  await page.route('**/api/teachers/CI-E2E/whatsapp-preference', (route) => route.fulfill({ json: PREFERENCE }))
  await page.route('**/api/teachers/professions', (route) => route.fulfill({ json: ['Médico', 'Odontólogo'] }))
}

const PAYMENTS = [
  { month: 11, year: 2026, planilla_type: 'regular', published_at: '2026-11-28T10:00:00', total_hours: 40, gross_payment: 3000, net_payment: 2610 },
  { month: 11, year: 2026, planilla_type: 'practice', published_at: '2026-11-28T10:00:00', total_hours: 10, gross_payment: 500, net_payment: 435 },
  { month: 10, year: 2026, planilla_type: 'regular', published_at: '2026-10-28T10:00:00', total_hours: 40, gross_payment: 3000, net_payment: 2610 },
]

test('a teacher whose designations already ended is not said to have none', async ({ page }) => {
  await mockProfile(page)
  await page.goto('/teachers/CI-E2E')

  await expect(page.getByText('Sin designaciones vigentes en II/2026 · 3 finalizadas')).toBeVisible()
  await expect(page.getByText('Este docente no tiene designaciones registradas')).toHaveCount(0)
  const link = page.getByRole('link', { name: 'Ver las 3 designaciones finalizadas' })
  await expect(link).toHaveAttribute('href', '/designations?teacher=CI-E2E&status=finalized')
  await expect(page.getByRole('heading', { name: 'Designaciones vigentes (0)' })).toBeVisible()
})

test('the current designations keep their table and mention the finalized ones', async ({ page }) => {
  await mockProfile(page, { designations: [WORKLOAD], finalized: 1 })
  await page.goto('/teachers/CI-E2E')

  await expect(page.getByRole('heading', { name: 'Designaciones vigentes (1)' })).toBeVisible()
  await expect(page.getByText('ANATOMIA HUMANA I')).toBeVisible()
  await expect(page.getByText('1 vigente en II/2026 · 1 finalizada')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Ver la designación finalizada' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Gestionar designaciones' })).toHaveAttribute('href', '/designations?teacher=CI-E2E')
})

test('with nothing finalized the line says so without a link', async ({ page }) => {
  await mockProfile(page, { finalized: 0 })
  await page.goto('/teachers/CI-E2E')

  await expect(page.getByText('Sin designaciones vigentes en II/2026', { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: /finalizada/ })).toHaveCount(0)
})

test('the profile links the contracts and lists the last payments', async ({ page }) => {
  await mockProfile(page, { payments: PAYMENTS })
  await page.goto('/teachers/CI-E2E')

  const contracts = page.getByRole('region', { name: 'Contratos' })
  await expect(contracts).toContainText('2 documentos emitidos')
  await expect(contracts).toContainText('II/2026')
  await expect(contracts.getByRole('link', { name: 'Ver contratos' })).toHaveAttribute('href', '/contracts?q=CI-E2E')

  const payments = page.getByRole('region', { name: 'Últimos pagos' })
  await expect(payments.getByRole('listitem')).toHaveCount(3)
  await expect(payments.getByRole('listitem').first()).toContainText('Noviembre 2026')
  await expect(payments.getByRole('listitem').first()).toContainText('Teóricas')
  await expect(payments.getByRole('listitem').first()).toContainText('Bs 2.610,00')
  await expect(payments.getByRole('listitem').nth(1)).toContainText('Prácticas')
  await expect(payments.getByRole('link', { name: 'Ver planilla' })).toHaveAttribute('href', '/planilla')
})

test('without contracts or payments the cards say so', async ({ page }) => {
  await mockProfile(page, { contracts: { count: 0, latest_period: null }, payments: [] })
  await page.goto('/teachers/CI-E2E')

  await expect(page.getByRole('region', { name: 'Contratos' })).toContainText('Todavía no tiene contratos emitidos')
  await expect(page.getByRole('region', { name: 'Últimos pagos' })).toContainText('Todavía no hay pagos publicados')
})

test('the WhatsApp card shows its status and folds the forms until they are needed', async ({ page }) => {
  await mockProfile(page)
  await page.goto('/teachers/CI-E2E')

  const card = page.getByRole('region', { name: 'Preferencia de WhatsApp' })
  await expect(card).toContainText('Sin preferencia registrada')
  await expect(page.getByLabel('Número de WhatsApp en formato internacional')).toHaveCount(0)
  const unfold = card.getByRole('button', { name: 'Registrar consentimiento o baja' })
  await expect(unfold).toHaveAttribute('aria-expanded', 'false')
  await unfold.click()
  await expect(page.getByLabel('Número de WhatsApp en formato internacional')).toBeVisible()
  await expect(unfold).toHaveAttribute('aria-expanded', 'true')
})

test('editing the teacher suggests the professions already in use', async ({ page }) => {
  await mockProfile(page)
  await page.goto('/teachers/CI-E2E')
  await page.getByRole('button', { name: 'Editar' }).click()

  const listId = await page.getByLabel('Profesión').getAttribute('list')
  expect(listId).toBeTruthy()
  await expect(page.locator(`datalist#${listId} option`)).toHaveCount(2)
})
