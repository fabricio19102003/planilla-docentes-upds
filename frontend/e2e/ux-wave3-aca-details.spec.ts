import { expect, test } from '@playwright/test'
import type { Page, Route } from '@playwright/test'

import { mockAuthenticatedDocente } from './support/api'
import { collidingMondaySchedule } from './support/fixtures'
import { authenticateAdmin } from './support/admin'

const json = (route: Route, data: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) })

// Monday 8 March 2027, 08:00 in La Paz.
const MONDAY = new Date('2027-03-08T12:00:00Z')
const room = { id: 100, code: 'COB-ANTIGUO-P1-A1', name: 'Antiguo / Piso 1 / Aula 1', capacity: 54, classroom_type: 'classroom' }
const reservation = (id: number, start: string, end: string) => ({
  id, classroom: room, date: '2027-03-08', start_time: start, end_time: end, academic_periods: 2, status: 'confirmed', teacher_ci: '12345678', teacher_name: 'E2E Teacher',
})

async function mockPortalReservations(page: Page) {
  await page.clock.setFixedTime(MONDAY)
  await mockAuthenticatedDocente(page, collidingMondaySchedule)
  let mine = [reservation(1, '07:00', '08:30'), reservation(2, '09:00', '10:30')]
  await page.route((url) => url.pathname.startsWith('/api/portal/classroom-reservations'), async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname.replace('/api/portal/classroom-reservations', '')
    if (request.method() === 'POST' && path === '') {
      const body = request.postDataJSON() as { start_time: string }
      const created = reservation(3, body.start_time, '17:30')
      mine = [...mine, created]
      return json(route, created, 201)
    }
    if (path === '/mine') return json(route, mine)
    if (path === '/day') return json(route, { date: '2027-03-08', academic_hour_minutes: 45, day_start: '06:30', day_end: '23:05', rooms: [{ classroom: room, busy: [], free_minutes: 995 }] })
    return json(route, [])
  })
}

test.describe('B4 the «Reserva confirmada» notice never covers a «Cancelar» button', () => {
  test('after booking, the notice and every Cancelar of «Mis reservas» are apart', async ({ page }) => {
    await mockPortalReservations(page)
    await page.goto('/portal/classroom-reservations')

    await page.getByRole('button', { name: /Antiguo \/ Piso 1 \/ Aula 1/ }).first().click()
    await page.getByRole('group', { name: 'Hora de inicio' }).getByRole('button', { name: '16:00', exact: true }).click()
    await page.getByRole('button', { name: 'Reservar', exact: true }).click()

    const notice = page.getByText('Reserva confirmada', { exact: true })
    await expect(notice).toBeVisible()
    const list = page.getByRole('list').filter({ has: page.getByRole('button', { name: 'Cancelar' }) })
    await expect(list.getByRole('button', { name: 'Cancelar' })).toHaveCount(3)
    await list.evaluate((node) => node.scrollIntoView({ block: 'end' }))

    const toast = page.locator('[data-slot="toast-viewport"] [role="dialog"], [data-slot="toast-viewport"] > div').first()
    const toastBox = await toast.boundingBox()
    expect(toastBox, 'the notice has a box').not.toBeNull()
    for (const button of await list.getByRole('button', { name: 'Cancelar' }).all()) {
      const box = await button.boundingBox()
      const overlaps = Boolean(box && toastBox
        && box.x < toastBox.x + toastBox.width && box.x + box.width > toastBox.x
        && box.y < toastBox.y + toastBox.height && box.y + box.height > toastBox.y)
      expect(overlaps, `a Cancelar at ${JSON.stringify(box)} sits under the notice at ${JSON.stringify(toastBox)}`).toBe(false)
    }
  })

  test('cancelling a reservation still confirms it with its own notice', async ({ page }) => {
    await mockPortalReservations(page)
    await page.route((url) => url.pathname.endsWith('/cancel'), (route) => json(route, { id: 1, status: 'cancelled' }))
    await page.goto('/portal/classroom-reservations')

    await page.getByRole('button', { name: 'Cancelar' }).first().click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Sí, cancelar reserva' }).click()
    await expect(page.getByText('Reserva cancelada', { exact: true })).toBeVisible()
  })
})

const stamp = { active: true, created_at: '', updated_at: '' }
const windowRow = { id: 1, term_code: 'I/2027', starts_on: '2027-01-04', ends_on: '2027-02-05', is_open: true }
const openingRow = (semester: number, shift: string) => ({
  semester, shift, requests: 40, retakers: 2, suggested_groups: 1, existing_groups: 1, existing_capacity: 45,
  groups_without_capacity: 0, difference: 0, status: 'correcto', label: 'Correcto',
})

async function mockGroupOpening(page: Page) {
  await authenticateAdmin(page)
  await page.route((url) => url.pathname === '/api/admin/group-opening', (route) => json(route, {
    window: windowRow, group_size: 45, rows: [1, 2, 3, 4, 5].map((semester) => openingRow(semester, 'M')),
    totals: { requests: 200, retakers: 10, suggested_groups: 5, existing_groups: 5, existing_capacity: 225, groups_without_capacity: 0, missing_groups: 0, leftover_groups: 0 },
  }))
  await page.route((url) => url.pathname === '/api/admin/reenrollment/windows', (route) => json(route, [windowRow]))
  await page.route((url) => url.pathname.startsWith('/api/admin/academic-management'), (route) => json(route, []))
}

const roomNamed = (id: number, name: string) => ({ id, code: `A${id}`, name, capacity: 54, classroom_type: 'classroom' })

async function mockReservationsAdmin(page: Page) {
  await page.clock.setFixedTime(MONDAY)
  await authenticateAdmin(page)
  await page.route((url) => url.pathname.startsWith('/api/admin/classroom-reservations'), (route) => json(route, {
    classrooms: Array.from({ length: 8 }, (_, index) => roomNamed(100 + index, `Antiguo / Piso 1 / Aula ${index + 1}`)), reservations: [],
  }))
}

/** The one scroll-edge shadow of that side on the page (each screen under test has a single scrolling table). */
const edge = (page: Page, side: 'start' | 'end') => page.locator(`[data-scroll-edge="${side}"]`)

test.describe('B4 tables that scroll sideways say so with an edge shadow', () => {
  test('Apertura de grupos on a phone: a shadow on the right, one on the left once scrolled, none at the far end', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile-chromium', 'Only a narrow screen scrolls this table')
    await mockGroupOpening(page)
    await page.goto('/group-opening')
    const table = page.locator('[data-slot="table-container"]').first()
    await expect(table.getByRole('row', { name: /Semestre 1/ })).toBeVisible()

    await expect(edge(page, 'end')).toBeVisible()
    await expect(edge(page, 'start')).toBeHidden()
    await page.screenshot({ path: testInfo.outputPath('group-opening-390.png') })
    await table.evaluate((node) => { node.scrollLeft = 120 })
    await expect(edge(page, 'start')).toBeVisible()
    await expect(edge(page, 'end')).toBeVisible()
    await table.evaluate((node) => { node.scrollLeft = node.scrollWidth })
    await expect(edge(page, 'end')).toBeHidden()
    await expect(edge(page, 'start')).toBeVisible()
  })

  test('Apertura de grupos on a wide screen: the table fits and nothing is shaded', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-chromium', 'Wide screen')
    await mockGroupOpening(page)
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.goto('/group-opening')
    await expect(page.getByRole('row', { name: /Semestre 1/ })).toBeVisible()
    await expect(page.locator('[data-scroll-edge]:visible')).toHaveCount(0)
  })

  test('Reservas de aulas on a phone: the day grid is shaded on the right until it reaches the end', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile-chromium', 'Only a narrow screen scrolls this grid')
    await mockReservationsAdmin(page)
    await page.goto('/classroom-reservations')
    const grid = page.getByRole('region', { name: /Reservas del/ })
    await expect(grid).toBeVisible()

    await expect(edge(page, 'end')).toBeVisible()
    await expect(edge(page, 'start')).toBeHidden()
    await grid.evaluate((node) => { node.scrollLeft = node.scrollWidth })
    await expect(edge(page, 'end')).toBeHidden()
    await expect(edge(page, 'start')).toBeVisible()
  })
})
