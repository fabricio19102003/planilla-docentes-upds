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
async function mockFirstAccess(page: Page) {
  let chosen = false
  const sent: unknown[] = []
  await page.route((url) => url.pathname.startsWith('/api/'), (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api/student-portal', '')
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

test('the login explains the birth date and where to go when it does not work', async ({ page }) => {
  await mockFirstAccess(page)
  await page.goto('/estudiante/login')

  await expect(page.getByText(es['login.lead'])).toBeVisible()
  await expect(page.getByText(es['login.forgot'])).toBeVisible()
  await expect(page.getByText(es['login.help'])).toHaveCount(0)
  await page.getByLabel(es['login.document']).fill('7485000')
  await page.locator('#student-password').fill('01012001')
  await page.getByRole('button', { name: es['login.submit'] }).click()

  const alert = page.getByRole('alert')
  await expect(alert).toContainText('Documento o contraseña incorrectos')
  await expect(alert).toContainText(es['login.help'])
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
  await expect(dialog).toContainText('Confirma antes quién es')
  expect(posted).toEqual([])
  await dialog.getByRole('button', { name: 'Restablecer acceso' }).click()

  await expect(page.getByText('pendiente de elegir su contraseña: entra con su fecha de nacimiento')).toBeVisible()
  await expect(page.getByText('Por elegir contraseña').first()).toBeVisible()
  expect(posted).toEqual(['/api/admin/academic-records/students/100/account/reset-to-birth-date'])
})
