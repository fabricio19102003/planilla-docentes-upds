import { expect, test, type Page } from '@playwright/test'

import { es } from '../src/i18n/student/es'
import { mockStudent, reenrollment, request } from './support/student-reenrollment'

// UX wave 2 (S3, S5) · EST M-1 portal bars and tabs, M-2 read-only summary while Registro reviews, M-3 compact group rows,
// M-4 an observation with the reason «Otro» leads with the message.

test.describe.configure({ timeout: 60_000 })
test.beforeEach(({ page }) => { page.on('pageerror', (error) => console.log(`PAGEERROR ${error.message}`)) })

const phoneOnly = (name: string) => name !== 'mobile-chromium'
const noHorizontalOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

// ── M-1 · two floating bars ─────────────────────────────────────────────────────────────────────

test('M-1 the phone tab bar has five tabs wide enough not to touch, and Exámenes lives in the account menu', async ({ page }, testInfo) => {
  test.skip(phoneOnly(testInfo.project.name), 'Phone layout')
  await page.setViewportSize({ width: 390, height: 844 })
  await mockStudent(page)
  await page.goto('/estudiante')

  const bar = page.getByRole('navigation', { name: 'Navegación' })
  await expect(bar.getByRole('link')).toHaveText(['Inicio', 'Horario', 'Rematrícula', 'Historial', 'Cursos'])
  const boxes = await Promise.all((await bar.getByRole('link').all()).map((link) => link.boundingBox()))
  for (const box of boxes) expect(box!.width).toBeGreaterThanOrEqual(62)
  for (let i = 1; i < boxes.length; i += 1) expect(boxes[i]!.x).toBeGreaterThanOrEqual(boxes[i - 1]!.x + boxes[i - 1]!.width - 1)

  await page.getByRole('button', { name: 'Cuenta de Valeria Mamani' }).click()
  await page.getByRole('menuitem', { name: 'Exámenes' }).click()
  await expect(page).toHaveURL('/estudiante/examenes')
  expect(await noHorizontalOverflow(page)).toBe(true)
})

test('M-1 previous behaviour: the desktop top navigation keeps its six destinations and the account menu does not repeat Exámenes', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Desktop layout')
  await mockStudent(page)
  await page.goto('/estudiante')
  await expect(page.getByRole('navigation', { name: 'Principal' }).getByRole('link')).toHaveCount(6)
  await page.getByRole('button', { name: 'Cuenta de Valeria Mamani' }).click()
  await expect(page.getByRole('menuitem', { name: 'Salir' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Exámenes' })).toHaveCount(0)
})

test('M-1 the reason that explains the disabled send button is never cut off', async ({ page }, testInfo) => {
  test.skip(phoneOnly(testInfo.project.name), 'Phone layout')
  await page.setViewportSize({ width: 390, height: 844 })
  await mockStudent(page)
  await page.goto('/estudiante/rematricula')
  const reason = page.locator('.rm-sbar-state span')
  await expect(reason).toHaveText(es['sub.pickGroup'])
  const clipped = await reason.evaluate((el) => el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1)
  expect(clipped).toBe(false)
  await expect(page.locator('.rm-sbar').getByRole('button', { name: /Confirmar elección/ })).toBeDisabled()
})

// ── M-2 · a request under review is a summary, not a form ───────────────────────────────────────

test('M-2 while Registro reviews the request the page shows «Tu solicitud» with the group, the subjects and the plan, and no group list', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await mockStudent(page, { '/api/student-portal/reenrollment': { ...reenrollment, request: request() } })
  await page.goto('/estudiante/rematricula')

  await expect(page.locator('.rm-lock')).toContainText('Solo lectura')
  const summary = page.getByRole('region', { name: 'Tu solicitud', exact: true })
  await expect(summary).toContainText('M-01 · Mañana')
  await expect(summary).toContainText('Lingüística')
  await expect(summary).toContainText('Fisiología II')
  await expect(summary).toContainText('Plan diferenciado 20%')
  await expect(page.getByRole('main').getByRole('radio')).toHaveCount(0)
  await expect(page.getByRole('main').getByRole('checkbox')).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Semestre 4: elige tu grupo' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Confirmar elección' })).toHaveCount(0)
  // S25: once sent, only Registro can annul it.
  await expect(page.getByRole('button', { name: es['rm.cancelButton'] })).toHaveCount(0)
  expect(await noHorizontalOverflow(page)).toBe(true)
})

test('M-2 an observed request is a summary too, and a request that is not under review keeps the group picker', async ({ page }) => {
  await mockStudent(page, { '/api/student-portal/reenrollment': { ...reenrollment, request: request({ status: 'observada', observation_reason: 'pago_pendiente', observation_label: 'Pago pendiente', observation_message: 'Falta la cuota 5.' }) } })
  await page.goto('/estudiante/rematricula')
  await expect(page.getByRole('region', { name: 'Tu solicitud', exact: true })).toBeVisible()
  await expect(page.getByRole('main').getByRole('radio')).toHaveCount(0)

  // PRESERVE: with no request (or a cancelled one) the student still picks a group.
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await mockStudent(page)
  await page.reload()
  await expect(page.getByRole('radio', { name: /M-01/ })).toBeEnabled()
  await expect(page.getByRole('region', { name: 'Tu solicitud', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Confirmar elección' })).toBeVisible()
})

// ── M-3 · compact group rows on a phone ─────────────────────────────────────────────────────────

test('M-3 on a phone every group is a compact row, and the special group goes last with a clear note', async ({ page }, testInfo) => {
  test.skip(phoneOnly(testInfo.project.name), 'Phone layout')
  await page.setViewportSize({ width: 390, height: 844 })
  await mockStudent(page)
  await page.goto('/estudiante/rematricula')

  const rows = page.locator('.rm-group')
  await expect(rows).toHaveCount(11)
  const heights = await rows.evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().height)))
  // ~60px a row (the special one also carries its note); the card they replace measured ~200px.
  expect(heights.slice(0, -1).every((height) => height <= 72), `row heights ${heights.join(', ')}`).toBe(true)
  expect(heights.at(-1)!).toBeLessThanOrEqual(96)
  await expect(rows.first()).toContainText('M-01')
  await expect(rows.first()).toContainText('Turno mañana')
  await expect(rows.first()).toContainText('48 de 80 libres')
  await expect(rows.last()).toContainText('EXTRA')
  await expect(rows.last()).toContainText('Solo si Registro te lo indicó')
  // The student reaches «materias» without crossing a wall of cards.
  const subjects = page.getByRole('heading', { name: /materias/i }).first()
  await subjects.scrollIntoViewIfNeeded()
  const last = (await rows.last().boundingBox())!
  const first = (await rows.first().boundingBox())!
  expect(last.y + last.height - first.y).toBeLessThanOrEqual(10 * 72 + 96 + 10 * 8 + 2)
  // Still a radio group the keyboard can use.
  await page.getByRole('radio', { name: /M-02/ }).check()
  await expect(page.getByRole('radio', { name: /M-02/ })).toBeChecked()
  expect(await noHorizontalOverflow(page)).toBe(true)
})

test('M-3 previous behaviour: on a desktop the group cards keep their full layout', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Desktop layout')
  await mockStudent(page)
  await page.goto('/estudiante/rematricula')
  const first = (await page.locator('.rm-group').first().boundingBox())!
  expect(first.height).toBeGreaterThan(120)
  await expect(page.locator('.rm-group').first().locator('.rm-group-tile')).toBeVisible()
})

// ── M-4 · the observation «Otro» ────────────────────────────────────────────────────────────────

const observed = (over: Record<string, unknown>) => ({ ...reenrollment, request: request({ status: 'observada', ...over }) })

test('M-4 an observation with the reason «Otro» leads with Registro’s message instead of the word «Otro»', async ({ page }) => {
  await mockStudent(page, { '/api/student-portal/reenrollment': observed({ observation_reason: 'otro', observation_label: 'Otro', observation_message: 'Falta tu firma en el formulario.' }) })
  await page.goto('/estudiante/rematricula')
  const alert = page.getByRole('alert', { name: 'Qué sigue' })
  await expect(alert).toContainText('Registro tiene una observación para ti')
  await expect(alert).not.toContainText('Otro')
  await expect(alert.locator('.rm-observation-message')).toHaveText('Falta tu firma en el formulario.')
  await expect(alert).toContainText('Corrige lo indicado')
  // The tracker says what Registro said, not «Otro: …».
  await expect(page.getByRole('list', { name: 'Pasos para tu rematrícula' })).not.toContainText('Otro')
})

test('M-4 previous behaviour: documents and payment observations keep their title and guidance', async ({ page }) => {
  await mockStudent(page, { '/api/student-portal/reenrollment': observed({ observation_reason: 'pago_pendiente', observation_label: 'Pago pendiente', observation_message: 'Falta la cuota 5.' }) })
  await page.goto('/estudiante/rematricula')
  const alert = page.getByRole('alert', { name: 'Qué sigue' })
  await expect(alert).toContainText('Registro observó tu solicitud: Pago pendiente.')
  await expect(alert).toContainText('Falta la cuota 5. Paga lo pendiente en pagos.upds.edu.bo.')
  await expect(alert.locator('.rm-observation-message')).toHaveCount(0)
})
