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
