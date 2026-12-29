import { expect, test, type Page, type Route } from '@playwright/test'

import { es } from '../src/i18n/student/es'
import { authenticateAdmin } from './support/admin'

// student-first-access F1, F2, F5, F6, F8: the first entry with the birth date and Registro's reset.

const profile = {
  id: 7, document_number: '7485000', document_type: 'CI', first_names: 'Valeria', last_names: 'Mamani',
  full_name: 'Valeria Mamani', is_foreign: false, must_change_password: false,
}

const answer = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

/** The server of a first access: nothing but the flag until the password is chosen. */
async function mockFirstAccess(page: Page, birthDateAccess = true) {
  let chosen = false
  const sent: unknown[] = []
  await page.route((url) => url.pathname.startsWith('/api/'), (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api/student-portal', '')
    if (path === '/auth/options') return answer(route, 200, { birth_date_access: birthDateAccess })
    if (path === '/auth/login') {
      const { password } = route.request().postDataJSON() as { password: string }
      return password === '05032001'
        ? answer(route, 200, { access_token: 'first', token_type: 'bearer', must_change_password: true })
        : answer(route, 401, { detail: 'Documento o contraseña incorrectos' })
    }
    if (path === '/auth/change-password') {
      sent.push(route.request().postDataJSON())
      chosen = true
      return answer(route, 200, { access_token: 'chosen', token_type: 'bearer', must_change_password: false })
    }
    if (path === '/me') return answer(route, 200, chosen ? profile : { must_change_password: true, first_access: true })
    return answer(route, 404, { detail: 'Unmocked E2E request' })
  })
  return sent
}

const HELP = 'Si fallaste varias veces, espera 15 minutos o acércate a Registro'
const HINT = 'La primera vez, o si Registro restableció tu acceso, tu contraseña es tu fecha de nacimiento'

async function failLogin(page: Page) {
  await page.getByLabel(es['login.document']).fill('7485000')
  await page.locator('#student-password').fill('01012001')
  await page.getByRole('button', { name: es['login.submit'] }).click()
  await expect(page.getByRole('alert')).toContainText('Documento o contraseña incorrectos')
}

test('the login explains the birth date and, after a failure, where to go, once', async ({ page }) => {
  await mockFirstAccess(page)
  await page.goto('/estudiante/login')

  await expect(page.getByText(HINT)).toBeVisible()
  await expect(page.getByText('05032001')).toBeVisible()
  await expect(page.getByText(HELP)).toHaveCount(0)
  await failLogin(page)

  await expect(page.getByRole('alert')).toContainText(HELP)
  await expect(page.getByText('cércate a Registro')).toHaveCount(1)
})

test('with the birth date access off the login never mentions it', async ({ page }) => {
  await mockFirstAccess(page, false)
  await page.goto('/estudiante/login')

  await expect(page.getByText('La primera vez usa la clave temporal que te dio Registro.')).toBeVisible()
  await failLogin(page)

  await expect(page.locator('main')).not.toContainText(/nacimiento|naciste|05032001|15 minutos/)
  await expect(page.getByText('cércate a Registro')).toHaveCount(1)
})

test('the birth date only leads to choosing a password, and then the portal opens', async ({ page }) => {
  const sent = await mockFirstAccess(page)
  await page.goto('/estudiante/login')
  await page.getByLabel(es['login.document']).fill('7485000')
  await page.locator('#student-password').fill('05032001')
  await page.getByRole('button', { name: es['login.submit'] }).click()

  await expect(page).toHaveURL('/estudiante/cambiar-clave')
  await expect(page.getByText(es['pw.leadFirst'])).toBeVisible()
  await expect(page.getByText(es['pw.current'], { exact: true })).toHaveCount(0)
  await page.getByLabel(es['pw.birth']).fill('05032001')
  await page.locator('#student-new').fill('NuevaClave2026')
  await page.locator('#student-confirm').fill('NuevaClave2026')
  await page.getByRole('button', { name: es['pw.submit'] }).click()

  await expect(page).toHaveURL('/estudiante')
  await expect(page.getByRole('button', { name: 'Cuenta de Valeria Mamani' })).toBeVisible()
  expect(sent).toEqual([{ current_password: '05032001', new_password: 'NuevaClave2026' }])
})

test('Registro reads the access state and resets it after confirming', async ({ page }) => {
  await authenticateAdmin(page)
  const posted: string[] = []
  const account = { is_active: true, must_change_password: false, temporary_issued_at: null, last_login: '2026-12-10T10:00:00' }
  await page.route((url) => url.pathname.startsWith('/api/admin/academic-records/students/100'), (route) => {
    if (route.request().method() === 'POST') {
      posted.push(new URL(route.request().url()).pathname)
      return answer(route, 200, { account: { ...account, must_change_password: true, birth_date_access: true } })
    }
    return answer(route, 200, {
      student: { ...profile, id: 100, must_change_password: undefined },
      history: [], birth_date_access_available: true,
      account: posted.length ? { ...account, must_change_password: true, birth_date_access: true } : account,
    })
  })
  await page.goto('/students/100')

  await page.getByRole('button', { name: 'Restablecer acceso' }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText('Confirma la identidad del estudiante. Volverá a entrar con su fecha de nacimiento.')
  expect(posted).toEqual([])
  await dialog.getByRole('button', { name: 'Restablecer acceso' }).click()

  await expect(page.getByText('pendiente de elegir su contraseña: entra con su fecha de nacimiento')).toBeVisible()
  await expect(page.getByText('Por elegir contraseña').first()).toBeVisible()
  expect(posted).toEqual(['/api/admin/academic-records/students/100/account/reset-to-birth-date'])
})

/** The record of a student who never entered, closed by failed attempts until Registro opens it. */
async function mockRecord(page: Page) {
  const state = { birthDate: '2001-03-05', closedUntil: '2026-12-29T15:15:00' as string | null }
  const sent: { method: string; path: string; body: unknown }[] = []
  await page.route((url) => url.pathname.startsWith('/api/admin/academic-records/students/100'), (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname.replace('/api/admin/academic-records/students/100', '')
    if (request.method() !== 'GET') sent.push({ method: request.method(), path, body: request.postDataJSON() })
    if (path === '/account/unblock-first-access') {
      state.closedUntil = null
      return answer(route, 200, { first_access_closed_until: null })
    }
    if (path === '/birth-date') {
      state.birthDate = (request.postDataJSON() as { birth_date: string }).birth_date
      return answer(route, 200, { birth_date: state.birthDate })
    }
    return answer(route, 200, {
      student: { ...profile, id: 100, must_change_password: undefined, birth_date: state.birthDate },
      history: [], account: null, birth_date_access_available: true, first_access_closed_until: state.closedUntil,
    })
  })
  return sent
}

test('Registro sees the closed access of who never entered and opens it at once', async ({ page }) => {
  await authenticateAdmin(page)
  const sent = await mockRecord(page)
  await page.goto('/students/100')

  await expect(page.getByText('Todavía no entró: su primera contraseña es su fecha de nacimiento')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Restablecer acceso' })).toHaveCount(0)
  await expect(page.getByText('Ingreso cerrado por intentos errados hasta el 29/12/2026 11:15')).toBeVisible()
  await page.getByRole('button', { name: 'Abrir el acceso ahora' }).click()

  await expect(page.getByText('Ingreso cerrado por intentos errados')).toHaveCount(0)
  expect(sent).toEqual([{ method: 'POST', path: '/account/unblock-first-access', body: null }])
})

test('Registro corrects the birth date with a reason, using the keyboard', async ({ page }) => {
  await authenticateAdmin(page)
  const sent = await mockRecord(page)
  await page.goto('/students/100')

  await page.getByRole('button', { name: 'Corregir fecha de nacimiento' }).press('Enter')
  const dialog = page.getByRole('dialog')
  const save = dialog.getByRole('button', { name: 'Guardar fecha' })
  await dialog.getByLabel('Fecha correcta').fill('2001-04-05')
  await expect(save).toBeDisabled()
  await dialog.getByLabel('Motivo').fill('Revisada contra su cédula')
  await save.click()

  await expect(dialog).toHaveCount(0)
  await expect(page.getByText('05/04/2001')).toBeVisible()
  expect(sent).toEqual([
    { method: 'PUT', path: '/birth-date', body: { birth_date: '2001-04-05', reason: 'Revisada contra su cédula' } },
  ])
})

test('Configuración says the switch is enabled for students', async ({ page }) => {
  await authenticateAdmin(page)
  await page.route((url) => url.pathname === '/api/admin/settings', (route) => answer(route, 200, {
    active_academic_period: 'II/2026', company_name: 'UPDS', hourly_rate: 100, active_hourly_rate: 100,
    academic_hour_minutes: 45, docente_can_edit_profile: false, docente_can_edit_photo: false,
    medicine_schedule_assistant_enabled: false, student_birth_date_access_enabled: true,
    whatsapp_billing_delivery: {
      requested_enabled: false, effective_enabled: false, environment_enabled: false, provider_configured: false,
      webhook_configured: false, template_approved: false, worker_healthy: false, blocking_reasons: [],
    },
    contract_representative_name: '', contract_representative_ci: '', contract_power_number: '',
    contract_power_date: '', contract_notary_office: '', contract_notary_name: '', contract_city: '',
  }))
  await page.goto('/settings')

  await expect(page.getByRole('switch', { name: /Primer ingreso con la fecha de nacimiento/ }))
    .toContainText('Habilitado para estudiantes')
})
