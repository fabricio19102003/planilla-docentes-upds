import { expect, test } from '@playwright/test'

import type { WhatsAppPreferenceAdminResponse } from '../src/api/types'
import { authenticateAdmin, teacherDetail } from './support/admin'
import { FIRST_RENDER_MS } from './support/timing'

const preference: WhatsAppPreferenceAdminResponse = {
  teacher_ci: 'CI-E2E',
  exists: false,
  phone_masked: null,
  is_verified: false,
  eligible: false,
  consent_revision: 0,
  consent_source: null,
  consented_at: null,
  opted_out: false,
  opted_out_at: null,
  has_consent_evidence: false,
  has_opt_out_evidence: false,
}

test('admin creates, opts out, and re-consents a masked WhatsApp preference', async ({ page }) => {
  await authenticateAdmin(page)
  await page.route('**/api/teachers/CI-E2E', (route) => route.fulfill({ json: teacherDetail(null) }))
  await page.route('**/api/teachers/CI-E2E/whatsapp-preference', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: preference })
    const body = route.request().postDataJSON() as Record<string, unknown>
    expect(body).toMatchObject({ phone_e164: '+59170000000', is_verified: true, consent_source: 'written_record' })
    preference.exists = true
    preference.phone_masked = '+591 70•• ••••'
    preference.is_verified = true
    preference.eligible = true
    preference.consent_revision += 1
    preference.consented_at = body.consented_at as string
    preference.consent_source = body.consent_source as WhatsAppPreferenceAdminResponse['consent_source']
    preference.has_consent_evidence = true
    preference.opted_out = false
    return route.fulfill({ json: preference })
  })
  let optOutCalls = 0
  await page.route('**/api/teachers/CI-E2E/whatsapp-preference/opt-out', async (route) => {
    optOutCalls += 1
    const body = route.request().postDataJSON() as Record<string, unknown>
    expect(body).toEqual({ opt_out_evidence_reference: 'Solicitud firmada' })
    preference.eligible = false
    preference.opted_out = true
    preference.opted_out_at = '2026-01-02T00:00:00Z'
    preference.has_opt_out_evidence = true
    preference.consent_revision += 1
    return route.fulfill({ json: preference })
  })

  await page.goto('/teachers/CI-E2E')
  await expect(page.getByRole('region', { name: 'Preferencia de WhatsApp' })).toContainText('Sin preferencia registrada')
  // The forms are folded until a consent or a baja has to be recorded (wave 2, FIN H16).
  await page.getByRole('button', { name: 'Registrar consentimiento o baja' }).click()

  await page.getByLabel('Número de WhatsApp en formato internacional').fill('+59170000000')
  await page.getByLabel('Referencia de evidencia de consentimiento').fill('Formulario firmado')
  await page.getByLabel('Fecha y hora del consentimiento').fill('2026-01-01T00:00')
  await page.getByLabel('Fuente del consentimiento').click()
  await page.getByRole('option', { name: 'Registro escrito', exact: true }).click()
  await page.getByRole('button', { name: 'Guardar consentimiento' }).click()
  await expect(page.getByRole('status')).toContainText('actualizada')
  await expect(page.getByLabel('Número de WhatsApp en formato internacional')).toHaveValue('')
  await expect(page.getByLabel('Referencia de evidencia de consentimiento')).toHaveValue('')
  await expect(page.getByText('+591 70•• ••••')).toBeVisible()

  await page.getByLabel('Referencia de evidencia de baja').fill('Solicitud firmada')
  await page.getByRole('button', { name: 'Registrar baja' }).press('Enter')
  const confirmation = page.getByRole('alertdialog')
  await expect(confirmation).toContainText('No recibirá avisos de facturación por WhatsApp hasta registrar un nuevo consentimiento')
  await expect(confirmation).toContainText('+591 70•• ••••')
  await confirmation.getByRole('button', { name: 'Cancelar' }).click()
  await expect(confirmation).toHaveCount(0)
  expect(optOutCalls).toBe(0)
  await expect(page.getByLabel('Referencia de evidencia de baja')).toHaveValue('Solicitud firmada')

  await page.getByRole('button', { name: 'Registrar baja' }).press('Enter')
  await page.getByRole('alertdialog').getByRole('button', { name: 'Registrar baja' }).click()
  await expect(page.getByRole('status')).toContainText('baja')
  expect(optOutCalls).toBe(1)
  await expect(page.getByLabel('Referencia de evidencia de baja')).toHaveCount(0)

  await page.getByLabel('Número de WhatsApp en formato internacional').fill('+59170000000')
  await page.getByLabel('Referencia de evidencia de consentimiento').fill('Nueva autorización')
  await page.getByLabel('Fecha y hora del consentimiento').fill('2026-01-03T00:00')
  await page.getByRole('button', { name: 'Guardar consentimiento' }).click()
  await expect(page.getByText('Número verificado')).toBeVisible()
  await expect(page.getByText('Revisión de consentimiento: 3')).toBeVisible()
  await expect(page.getByText('Fuente: Registro escrito')).toBeVisible()
  await expect(page.getByText('Fecha de consentimiento:')).toBeVisible()
})

test('admin sees an ineligible verified preference and its revision', async ({ page }) => {
  await authenticateAdmin(page)
  await page.route('**/api/teachers/CI-E2E', (route) => route.fulfill({ json: teacherDetail(null) }))
  await page.route('**/api/teachers/CI-E2E/whatsapp-preference', (route) => route.fulfill({ json: { ...preference, exists: true, phone_masked: '+591 70•• ••••', is_verified: true, eligible: false, consent_revision: 7 } }))
  await page.goto('/teachers/CI-E2E')
  await expect(page.getByText('Número verificado')).toBeVisible()
  await expect(page.getByText('No habilitado para envíos')).toBeVisible()
  await expect(page.getByText('Revisión de consentimiento: 7')).toBeVisible()
})

test('admin sees a preference load failure instead of an empty state', async ({ page }) => {
  await authenticateAdmin(page)
  await page.route('**/api/teachers/CI-E2E', (route) => route.fulfill({ json: teacherDetail(null) }))
  await page.route('**/api/teachers/CI-E2E/whatsapp-preference', (route) => route.fulfill({ status: 500, json: { detail: 'protected' } }))
  await page.goto('/teachers/CI-E2E')
  await expect(page.getByRole('alert')).toContainText('No se pudo cargar la preferencia de WhatsApp.', { timeout: FIRST_RENDER_MS })
  await expect(page.getByText('Sin preferencia registrada')).toHaveCount(0)
})

test('admin sees an opt-out backend error inside the confirmation dialog', async ({ page }) => {
  await authenticateAdmin(page)
  await page.route('**/api/teachers/CI-E2E', (route) => route.fulfill({ json: teacherDetail(null) }))
  await page.route('**/api/teachers/CI-E2E/whatsapp-preference', (route) => route.fulfill({ json: { ...preference, exists: true, phone_masked: '+591 70•• ••••', is_verified: true, eligible: true, consent_revision: 1 } }))
  await page.route('**/api/teachers/CI-E2E/whatsapp-preference/opt-out', (route) => route.fulfill({ status: 422, json: { detail: 'Evidencia inválida' } }))
  await page.goto('/teachers/CI-E2E')
  await page.getByRole('button', { name: 'Registrar consentimiento o baja' }).click()
  await page.getByLabel('Referencia de evidencia de baja').fill('Solicitud firmada')
  await page.getByRole('button', { name: 'Registrar baja' }).click()
  const confirmation = page.getByRole('alertdialog')
  await confirmation.getByRole('button', { name: 'Registrar baja' }).click()
  await expect(confirmation).toContainText('Evidencia inválida')
})
