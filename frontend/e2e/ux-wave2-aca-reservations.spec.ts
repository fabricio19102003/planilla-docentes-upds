import { expect, test } from '@playwright/test'
import type { Page, Route } from '@playwright/test'

import { mockAuthenticatedDocente } from './support/api'
import { authenticateAdmin } from './support/admin'
import { collidingMondaySchedule } from './support/fixtures'

// Sunday 7 March 2027, 12:00 in La Paz: rooms cannot be booked today, so the page must open on Monday the 8th.
const SUNDAY = new Date('2027-03-07T16:00:00Z')

const room = (id: number, code: string, name: string, classroom_type = 'classroom') => ({ id, code, name, capacity: 54, classroom_type })
const rooms = [
  ...Array.from({ length: 12 }, (_, index) => room(100 + index, `COB-ANTIGUO-P1-A${index + 1}`, `Antiguo / Piso 1 / Aula ${index + 1}`)),
  ...Array.from({ length: 12 }, (_, index) => room(200 + index, `COB-NUEVO-P2-A${index + 20}`, `Nuevo / Piso 2 / Aula ${index + 20}`)),
  room(300, 'LAB-ANAT', 'Laboratorio de Anatomía', 'laboratory'),
]

interface Reservation {
  id: number
  classroom: ReturnType<typeof room>
  date: string
  start_time: string
  end_time: string
  academic_periods: number
  status: 'confirmed'
  teacher_ci: string
  teacher_name: string
}

const reservation = (id: number, classroom: ReturnType<typeof room>, teacher_name: string, teacher_ci: string, start = '08:00', end = '09:30'): Reservation => ({
  id, classroom, date: '2027-03-08', start_time: start, end_time: end, academic_periods: 2, status: 'confirmed', teacher_ci, teacher_name,
})

const json = (route: Route, data: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) })

interface Mock {
  listed: string[]
  posts: Array<{ path: string; body: unknown }>
  reservations: Reservation[]
}

async function mockAdmin(page: Page, { createError }: { createError?: string } = {}): Promise<Mock> {
  const mock: Mock = {
    listed: [],
    posts: [],
    reservations: [reservation(1, rooms[0], 'Ana Pérez', '111'), reservation(2, rooms[14], 'Luis Rojas', '222', '10:00', '11:30')],
  }
  await page.clock.setFixedTime(SUNDAY)
  await authenticateAdmin(page)
  await page.route((url) => url.pathname === '/api/teachers', (route) => json(route, {
    items: [{ ci: '333', full_name: 'Marta Quiroga' }, { ci: '111', full_name: 'Ana Pérez' }], total: 2, page: 1, per_page: 20,
  }))
  await page.route((url) => url.pathname.startsWith('/api/admin/classroom-reservations'), async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname.replace('/api/admin/classroom-reservations', '')
    if (request.method() === 'GET') {
      mock.listed.push(new URL(request.url()).searchParams.get('date_from') ?? '')
      return json(route, { classrooms: rooms, reservations: mock.reservations })
    }
    const body = request.postDataJSON()
    mock.posts.push({ path, body })
    const cancel = /^\/(\d+)\/cancel$/.exec(path)
    if (cancel) {
      mock.reservations = mock.reservations.filter((item) => item.id !== Number(cancel[1]))
      return json(route, { id: Number(cancel[1]), status: 'cancelled' })
    }
    if (createError) return json(route, { detail: createError }, 409)
    const created = reservation(9, rooms.find((item) => item.id === body.classroom_id)!, 'Marta Quiroga', body.teacher_ci, body.start_time, '11:30')
    mock.reservations = [...mock.reservations, created]
    return json(route, created, 201)
  })
  return mock
}

test('the page opens on the next day rooms can be booked, not on an empty Sunday', async ({ page }) => {
  const mock = await mockAdmin(page)
  await page.goto('/classroom-reservations')

  await expect(page.getByLabel('Fecha')).toHaveValue('2027-03-08')
  await expect.poll(() => mock.listed.at(0)).toBe('2027-03-08')
  await expect(page.getByText('2 reservas en 25 espacios')).toBeVisible()
})

test('the grid header groups rooms by building and floor and names each one briefly', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Header layout is checked on desktop')
  await mockAdmin(page)
  await page.goto('/classroom-reservations')

  const grid = page.getByRole('region', { name: /Reservas del/ })
  await expect(grid.getByText('Antiguo · Piso 1', { exact: true })).toHaveCount(1)
  await expect(grid.getByText('Nuevo · Piso 2', { exact: true })).toHaveCount(1)
  await expect(grid.getByText('Aula 1', { exact: true })).toHaveCount(1)
  await expect(grid.getByText('Aula 25', { exact: true })).toHaveCount(1)
  // The long name that was cut off 31 times is not repeated in the header any more.
  await expect(grid.getByText(/Antiguo \/ Piso 1/i)).toHaveCount(0)
  const first = await grid.getByText('Aula 1', { exact: true }).boundingBox()
  const second = await grid.getByText('Aula 2', { exact: true }).boundingBox()
  expect(first && second && second.x > first.x).toBe(true)
  await page.screenshot({ path: testInfo.outputPath('reservations-grid.png') })
})

test('rooms can be narrowed by building and reached with «Ir a aula…»', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Scrolling the grid is checked on desktop')
  await mockAdmin(page)
  await page.goto('/classroom-reservations')
  const grid = page.getByRole('region', { name: /Reservas del/ })

  await page.getByRole('combobox', { name: 'Ir a aula…' }).click()
  await page.getByRole('option', { name: 'Nuevo · Piso 2 · Aula 31' }).click()
  await expect.poll(async () => {
    const container = await grid.boundingBox()
    const target = await grid.getByText('Aula 31', { exact: true }).boundingBox()
    return Boolean(container && target && target.x >= container.x && target.x + target.width <= container.x + container.width)
  }).toBe(true)

  await page.getByRole('combobox', { name: 'Edificio' }).click()
  await page.getByRole('option', { name: 'Edificio Nuevo' }).click()
  await expect(grid.getByText('Aula 25', { exact: true })).toBeVisible()
  await expect(grid.getByText('Aula 1', { exact: true })).toHaveCount(0)
  await expect(page.getByText('1 reserva en 12 espacios')).toBeVisible()
})

test('administration cancels a reservation only after confirming, and keeping it changes nothing', async ({ page }) => {
  const mock = await mockAdmin(page)
  await page.goto('/classroom-reservations')
  const list = page.getByRole('list', { name: 'Reservas del día' })

  await list.getByRole('button', { name: 'Cancelar reserva de Ana Pérez' }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog.getByText('Cancelar reserva', { exact: true })).toBeVisible()
  await expect(dialog).toContainText('Ana Pérez')
  await expect(dialog).toContainText('Antiguo / Piso 1 / Aula 1')
  await expect(dialog).toContainText('08:00 – 09:30')
  await expect(dialog).toContainText('Queda registrado en la auditoría')

  await dialog.getByRole('button', { name: 'Conservar reserva' }).click()
  await expect(dialog).toHaveCount(0)
  expect(mock.posts).toHaveLength(0)
  await expect(list).toContainText('Ana Pérez')

  await list.getByRole('button', { name: 'Cancelar reserva de Ana Pérez' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Sí, cancelar reserva' }).click()
  await expect.poll(() => mock.posts.map((post) => post.path)).toEqual(['/1/cancel'])
  await expect(list).not.toContainText('Ana Pérez')
  await expect(list).toContainText('Luis Rojas')
})

test('administration reserves a room on behalf of a teacher after a summary, and a refusal is shown without changing the list', async ({ page }) => {
  const mock = await mockAdmin(page)
  await page.goto('/classroom-reservations')

  await page.getByRole('button', { name: 'Reservar a nombre de un docente' }).click()
  const form = page.getByRole('dialog')
  await form.getByRole('combobox', { name: 'Docente' }).click()
  await page.getByRole('option', { name: /Marta Quiroga/ }).click()
  await form.getByRole('combobox', { name: 'Aula o laboratorio' }).click()
  await page.getByRole('option', { name: 'Antiguo · Piso 1 · Aula 2' }).click()
  await form.getByLabel('Hora de inicio').fill('10:00')
  await form.getByRole('button', { name: 'Un período más' }).click()
  await form.getByRole('button', { name: 'Revisar reserva' }).click()

  const summary = page.getByRole('alertdialog')
  await expect(summary.getByText('Reservar a nombre de un docente')).toBeVisible()
  await expect(summary).toContainText('Marta Quiroga')
  await expect(summary).toContainText('Antiguo / Piso 1 / Aula 2')
  await expect(summary).toContainText('10:00 – 11:30')
  expect(mock.posts).toHaveLength(0)
  await summary.getByRole('button', { name: 'Reservar' }).click()

  await expect.poll(() => mock.posts).toEqual([{
    path: '', body: { classroom_id: 101, date: '2027-03-08', start_time: '10:00', periods: 2, teacher_ci: '333' },
  }])
  await expect(page.getByRole('list', { name: 'Reservas del día' })).toContainText('Marta Quiroga')
})

test('a refused reservation on behalf keeps the form open with the server reason', async ({ page }) => {
  const reason = 'El aula ya está reservada de 10:00 a 10:45.'
  const mock = await mockAdmin(page, { createError: reason })
  await page.goto('/classroom-reservations')

  await page.getByRole('button', { name: 'Reservar a nombre de un docente' }).click()
  const form = page.getByRole('dialog')
  await form.getByRole('combobox', { name: 'Docente' }).click()
  await page.getByRole('option', { name: /Marta Quiroga/ }).click()
  await form.getByRole('combobox', { name: 'Aula o laboratorio' }).click()
  await page.getByRole('option', { name: 'Antiguo · Piso 1 · Aula 2' }).click()
  await form.getByLabel('Hora de inicio').fill('10:00')
  await form.getByRole('button', { name: 'Revisar reserva' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Reservar' }).click()

  await expect(page.getByRole('alertdialog')).toContainText(reason)
  expect(mock.posts).toHaveLength(1)
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancelar' }).click()
  await expect(form.getByLabel('Hora de inicio')).toHaveValue('10:00')
  await form.getByRole('button', { name: 'Cancelar' }).click()
  await expect(page.getByRole('list', { name: 'Reservas del día' })).not.toContainText('Marta Quiroga')
})

test('a teacher still cancels their own reservation from «Mis reservas» through the portal endpoint', async ({ page }) => {
  await mockAuthenticatedDocente(page, collidingMondaySchedule)
  const posts: string[] = []
  let reservations = [{
    id: 5, classroom: room(100, 'COB-ANTIGUO-P1-A1', 'Antiguo / Piso 1 / Aula 1'), date: '2027-03-09', start_time: '08:00',
    end_time: '09:30', academic_periods: 2, status: 'confirmed', teacher_ci: '12345678', teacher_name: 'E2E Teacher',
  }]
  await page.route((url) => url.pathname.startsWith('/api/portal/classroom-reservations'), async (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api/portal/classroom-reservations', '')
    if (route.request().method() === 'POST') {
      posts.push(path)
      reservations = []
      return json(route, { id: 5, status: 'cancelled' })
    }
    if (path === '/mine') return json(route, reservations)
    if (path === '/day') return json(route, { date: '2027-03-09', academic_hour_minutes: 45, day_start: '06:30', day_end: '23:05', rooms: [] })
    return json(route, [])
  })
  await page.goto('/portal/classroom-reservations')

  await page.getByRole('button', { name: 'Cancelar' }).first().click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Sí, cancelar reserva' }).click()
  await expect.poll(() => posts).toEqual(['/5/cancel'])
})
