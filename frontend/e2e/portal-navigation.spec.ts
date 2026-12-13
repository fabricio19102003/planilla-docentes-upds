import { expect, test } from '@playwright/test'

import { mockAuthenticatedDocente } from './support/api'
import { collidingMondaySchedule } from './support/fixtures'

test('desktop portal keeps the sidebar visible while navigating', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Desktop navigation behavior')
  await mockAuthenticatedDocente(page, collidingMondaySchedule)
  await page.goto('/portal/notifications')

  const sidebar = page.getByRole('complementary').filter({ visible: true })
  await expect(sidebar).toBeVisible()
  await expect(page.getByRole('button', { name: 'Abrir menú de navegación' })).toBeHidden()
  await sidebar.getByRole('link', { name: 'Mi horario' }).click()

  await expect(page).toHaveURL('/portal/schedule')
  await expect(page.getByRole('heading', { name: 'Mi Horario Semanal' })).toBeVisible()
  await expect(sidebar).toBeVisible()
})

test('mobile portal drawer opens and closes after navigation', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile-chromium', 'Mobile navigation behavior')
  await mockAuthenticatedDocente(page, collidingMondaySchedule)
  await page.goto('/portal/notifications')

  await page.getByRole('button', { name: 'Abrir menú de navegación' }).click()
  const drawer = page.getByRole('dialog', { name: 'Navegación principal' })
  await expect(drawer).toBeVisible()
  await drawer.getByRole('link', { name: 'Mi horario' }).click()

  await expect(page).toHaveURL('/portal/schedule')
  await expect(page.getByRole('heading', { name: 'Mi Horario Semanal' })).toBeVisible()
  await expect(drawer).toBeHidden()
})

test('desktop sidebar groups the portal by job and marks the current page', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Desktop navigation behavior')
  await mockAuthenticatedDocente(page, collidingMondaySchedule)
  await page.goto('/portal/asistencia')

  const sidebar = page.getByRole('complementary').filter({ visible: true })
  const nav = sidebar.getByRole('navigation', { name: 'Secciones' })
  for (const group of ['Mi dictado', 'Mis pagos', 'Comunicación', 'Cuenta']) {
    await expect(nav.getByRole('button', { name: new RegExp(`^${group}`) })).toBeVisible()
  }
  await expect(nav.getByRole('link', { name: 'Inicio' })).toBeVisible()
  await expect(nav.getByRole('link', { name: 'Mi asistencia' })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('heading', { level: 1, name: 'Mi asistencia' })).toBeVisible()

  // A group collapses on its own and opens again when its page is visited.
  const dictado = nav.getByRole('button', { name: /^Mi dictado/ })
  await dictado.click()
  await expect(dictado).toHaveAttribute('aria-expanded', 'false')
  await nav.getByRole('link', { name: 'Planilla del mes' }).click()
  await expect(page).toHaveURL('/portal/planilla')
  await expect(page.getByRole('heading', { level: 1, name: 'Planilla del mes' })).toBeVisible()
})

test('the retention letter entry only shows for teachers with retention', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Desktop navigation behavior')
  await mockAuthenticatedDocente(page, collidingMondaySchedule, [], { hasRetention: false })
  await page.goto('/portal')

  const nav = page.getByRole('complementary').filter({ visible: true }).getByRole('navigation', { name: 'Secciones' })
  await expect(nav.getByRole('link', { name: 'Planilla del mes' })).toBeVisible()
  await expect(nav.getByRole('link', { name: 'Carta de retención' })).toHaveCount(0)
})

test('mobile drawer shows the groups and opens Mi asistencia', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile-chromium', 'Mobile navigation behavior')
  await mockAuthenticatedDocente(page, collidingMondaySchedule)
  await page.goto('/portal')

  await page.getByRole('button', { name: 'Abrir menú de navegación' }).click()
  const drawer = page.getByRole('dialog', { name: 'Navegación principal' })
  for (const group of ['Mi dictado', 'Mis pagos', 'Comunicación', 'Cuenta']) {
    await expect(drawer.getByRole('button', { name: new RegExp(`^${group}`) })).toBeVisible()
  }
  await drawer.getByRole('link', { name: 'Mi asistencia' }).click()
  await expect(page).toHaveURL('/portal/asistencia')
  await expect(drawer).toBeHidden()
})
