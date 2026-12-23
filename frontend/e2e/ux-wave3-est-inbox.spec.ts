import { expect, test, type Page } from '@playwright/test'

import { mockInbox } from './support/reenrollment-inbox'

// UX wave 3 (S4) · EST M-14 filters folded on a phone, the list height at 1024x768, B-4 overflow cues of the board and the table.

test.describe.configure({ timeout: 60_000 })
test.beforeEach(({ page }) => { page.on('pageerror', (error) => console.log(`PAGEERROR ${error.message}`)) })

const phoneOnly = (name: string) => name !== 'mobile-chromium'
const desktopOnly = (name: string) => name !== 'desktop-chromium'
const filtersToggle = (page: Page) => page.getByRole('button', { name: /^Filtros/ })
const listOf = (page: Page, view: string) => (view === 'Tabla'
  ? page.getByRole('region', { name: 'Solicitudes de rematrícula' }).locator('xpath=..')
  : page.getByRole('group', { name: 'Tablero de solicitudes' }))

// ── S4 · the list keeps 60 % of the screen at 1024x768 ───────────────────────────────────────────

for (const view of ['Tabla', 'Tablero']) {
  for (const theme of ['light', 'dark']) {
    test(`S4 the ${view.toLowerCase()} takes at least 60 % of the screen height at 1024x768 in the ${theme} theme`, async ({ page }, testInfo) => {
      test.skip(desktopOnly(testInfo.project.name), 'Desktop layout')
      await page.setViewportSize({ width: 1024, height: 768 })
      await mockInbox(page)
      await page.goto('/reenrollment')
      await page.evaluate((on) => document.documentElement.classList.toggle('dark', on), theme === 'dark')
      await page.getByRole('button', { name: view }).click()
      await expect(page.getByText('Estudiante 01 Mamani').first()).toBeVisible()
      expect((await listOf(page, view).boundingBox())!.height / 768).toBeGreaterThanOrEqual(0.6)
      expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1)).toBe(true)
    })
  }
}

test('S4 between lg and xl the filters sit behind a «Filtros» button that opens them and counts the ones in force', async ({ page }, testInfo) => {
  test.skip(desktopOnly(testInfo.project.name), 'Desktop layout')
  await page.setViewportSize({ width: 1024, height: 768 })
  await mockInbox(page)
  await page.goto('/reenrollment')
  await expect(page.getByText('Estudiante 01 Mamani').first()).toBeVisible()
  await expect(page.getByLabel('Semestre')).toBeHidden()
  await expect(filtersToggle(page)).toHaveAccessibleName('Filtros')
  await expect(filtersToggle(page)).toHaveAttribute('aria-expanded', 'false')

  await filtersToggle(page).click()
  await expect(filtersToggle(page)).toHaveAttribute('aria-expanded', 'true')
  for (const label of ['Semestre', 'Grupo', 'Nacionalidad', 'Responsable', 'Buscar']) await expect(page.getByLabel(label, { exact: true })).toBeVisible()
  await page.getByLabel('Buscar', { exact: true }).fill('Mamani')
  await expect(filtersToggle(page)).toHaveAccessibleName('Filtros (1)')
  await filtersToggle(page).click()
  await expect(page.getByLabel('Buscar', { exact: true })).toBeHidden()
  await expect(filtersToggle(page)).toHaveAccessibleName('Filtros (1)')
})

test('S4 previous behaviour: from 1280 px the filters are all in view with no «Filtros» button', async ({ page }, testInfo) => {
  test.skip(desktopOnly(testInfo.project.name), 'Desktop layout')
  await page.setViewportSize({ width: 1280, height: 720 })
  await mockInbox(page)
  await page.goto('/reenrollment')
  for (const label of ['Semestre', 'Grupo', 'Nacionalidad', 'Responsable', 'Buscar']) await expect(page.getByLabel(label, { exact: true })).toBeVisible()
  await expect(filtersToggle(page)).toBeHidden()
})

// ── M-14 · the inbox on a phone ──────────────────────────────────────────────────────────────────

test('M-14 on a phone the filters are folded, the header description is gone and the first request is in the first screen', async ({ page }, testInfo) => {
  test.skip(phoneOnly(testInfo.project.name), 'Phone layout')
  await mockInbox(page)
  await page.goto('/reenrollment')
  const first = page.getByRole('article', { name: /Solicitud 41 de Estudiante 01 Mamani/ })
  await expect(first).toBeVisible()
  await expect(page.getByText('Solicitudes enviadas desde el portal del estudiante')).toBeHidden()
  await expect(page.getByLabel('Semestre', { exact: true })).toBeHidden()
  const viewport = page.viewportSize()!
  // Before: the first card started at ~1008 px, in the second screen.
  expect((await first.boundingBox())!.y).toBeLessThan(viewport.height * 0.9)

  await expect(filtersToggle(page)).toHaveAccessibleName('Filtros')
  await filtersToggle(page).click()
  await page.getByLabel('Buscar', { exact: true }).fill('Mamani')
  await expect(filtersToggle(page)).toHaveAccessibleName('Filtros (1)')
  await expect(page.getByLabel('Semestre', { exact: true })).toBeVisible()
})

test('M-14 previous behaviour: the folded filters still filter the board (the search reaches the server)', async ({ page }, testInfo) => {
  test.skip(phoneOnly(testInfo.project.name), 'Phone layout')
  const mock = await mockInbox(page)
  await page.goto('/reenrollment')
  await expect(page.getByText('Estudiante 01 Mamani').first()).toBeVisible()
  await filtersToggle(page).click()
  await page.getByLabel('Buscar', { exact: true }).fill('Mamani')
  await expect.poll(() => mock.urls.some((url) => url.pathname.endsWith('/requests') && url.searchParams.get('search') === 'Mamani')).toBe(true)
})

// ── B-4 · the board and the table say when there is more to the side ─────────────────────────────

test('B-4 the board starts with three columns that fit at 1280 px; «Anuladas» brings the fourth', async ({ page }, testInfo) => {
  test.skip(desktopOnly(testInfo.project.name), 'Desktop layout')
  await page.setViewportSize({ width: 1280, height: 720 })
  await mockInbox(page)
  await page.goto('/reenrollment')
  const board = page.getByRole('group', { name: 'Tablero de solicitudes' })
  await expect(board.getByRole('region', { name: 'Columna Pendiente' })).toBeVisible()
  await expect(board.getByRole('region')).toHaveCount(3)
  await expect(board.getByRole('region', { name: 'Columna Anulada' })).toHaveCount(0)
  expect(await board.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)

  await page.getByRole('combobox', { name: 'Anuladas' }).click()
  await page.getByRole('option', { name: 'Mostrar' }).click()
  await expect(board.getByRole('region', { name: 'Columna Anulada' })).toBeVisible()
  await expect(board.getByRole('region')).toHaveCount(4)
})

test('B-4 a board wider than its area shows a fade at the edge with more content, and the fade leaves at the end', async ({ page }, testInfo) => {
  test.skip(desktopOnly(testInfo.project.name), 'Desktop layout')
  await page.setViewportSize({ width: 1024, height: 768 })
  await mockInbox(page)
  await page.goto('/reenrollment')
  const board = page.getByRole('group', { name: 'Tablero de solicitudes' })
  await filtersToggle(page).click()
  await page.getByRole('combobox', { name: 'Anuladas' }).click()
  await page.getByRole('option', { name: 'Mostrar' }).click()
  await expect(board.getByRole('region', { name: 'Columna Anulada' })).toBeAttached()
  const frame = board.locator('xpath=..')
  await expect(frame.locator('[data-scroll-edge="end"]')).toHaveCount(1)
  await expect(frame.locator('[data-scroll-edge="start"]')).toHaveCount(0)
  await board.evaluate((el) => { el.scrollLeft = el.scrollWidth })
  await expect(frame.locator('[data-scroll-edge="end"]')).toHaveCount(0)
  await expect(frame.locator('[data-scroll-edge="start"]')).toHaveCount(1)
})

test('B-4 the table of requests shows the same fade while it is wider than the screen', async ({ page }, testInfo) => {
  test.skip(desktopOnly(testInfo.project.name), 'Desktop layout')
  await page.setViewportSize({ width: 1024, height: 768 })
  await mockInbox(page)
  await page.goto('/reenrollment')
  await page.getByRole('button', { name: 'Tabla' }).click()
  const region = page.getByRole('region', { name: 'Solicitudes de rematrícula' })
  await expect(region.getByRole('columnheader', { name: 'Responsable' })).toBeAttached()
  const frame = region.locator('xpath=..')
  await expect(frame.locator('[data-scroll-edge="end"]')).toHaveCount(1)
  await region.evaluate((el) => { el.scrollLeft = el.scrollWidth })
  await expect(frame.locator('[data-scroll-edge="end"]')).toHaveCount(0)
  await expect(frame.locator('[data-scroll-edge="start"]')).toHaveCount(1)
})

test('B-4 previous behaviour: the table still sorts and opens a request while the fade is on, which never blocks a click', async ({ page }, testInfo) => {
  test.skip(desktopOnly(testInfo.project.name), 'Desktop layout')
  await page.setViewportSize({ width: 1024, height: 768 })
  const mock = await mockInbox(page)
  await page.goto('/reenrollment')
  await page.getByRole('button', { name: 'Tabla' }).click()
  await expect(page.getByRole('button', { name: /^Estudiante 01 Mamani$/ })).toBeVisible()
  await page.getByRole('button', { name: 'Enviada' }).click()
  await expect.poll(() => mock.urls.some((url) => url.pathname.endsWith('/requests') && url.searchParams.get('sort') === 'submitted')).toBe(true)
  await page.getByRole('button', { name: /^Estudiante 01 Mamani$/ }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
})
