import process from 'node:process'

import { expect, test, type Locator, type Page } from '@playwright/test'

import { authenticateAdmin } from './support/admin'

// intensive-tickets S1/S3/S4/S6: weekly blocks in the course dialog, closing below the minimum and the enrollment tickets.

test.describe.configure({ timeout: 60_000 })

const subject = (id: number, code: string, name: string) => ({ id, code, name })
const baseCourse = {
  capacity: 30, free: 27, is_full: false, enrollment_starts_on: '2027-01-10', enrollment_ends_on: '2027-01-20', theory_hours: 48, practice_hours: 16,
  teacher: { ci: '123', full_name: 'Ana Docente' }, teacher_pay: 2000, closed_at: null, classes_start_on: '2027-01-25', classes_end_on: '2027-02-26',
  min_enrolled: 5, payment_plantilla: 'VERANO 2027', cancel_reason: null,
}
const room = { id: 4, code: 'A-101', name: 'Aula 101' }
const makeCourses = () => [
  {
    ...baseCourse, id: 7, term_code: 'VER/2027', subject: subject(1, 'BIO 0100', 'Biología'), enrolled: 3, is_enrollment_open: true, status: 'open',
    below_minimum: true, price: { amount: 1600, is_final: false },
    blocks: [{ id: 1, weekday: 1, start_time: '08:00', end_time: '10:00', classroom: room }],
  },
  {
    ...baseCourse, id: 8, term_code: 'INV/2026', subject: subject(2, 'QUI 0200', 'Química'), enrolled: 6, is_enrollment_open: false, status: 'closed',
    below_minimum: false, price: { amount: 1250, is_final: true }, closed_at: '2026-07-20T12:00:00',
    blocks: [{ id: 2, weekday: 3, start_time: '14:00', end_time: '16:00', classroom: null }, { id: 3, weekday: 6, start_time: '08:00', end_time: '12:00', classroom: room }],
  },
]
const ticketRow = (id: number, courseId: number, name: string, document: string, payment: Record<string, unknown>, over: Record<string, unknown> = {}) => ({
  id, course: { id: courseId, term_code: courseId === 7 ? 'VER/2027' : 'INV/2026', subject: courseId === 7 ? subject(1, 'BIO 0100', 'Biología') : subject(2, 'QUI 0200', 'Química') },
  student: { id: id + 100, full_name: name, document_number: document }, status: 'pendiente', observation: null, payment, assignee: null,
  enrolled_at: '2027-01-12T14:00:00', handled_at: null, ...over,
})
const paid = { status: 'pagado', amount: 1250, plantilla: 'INVIERNO 2026', label: 'Pago registrado en el reporte', url: 'https://pagos.upds.edu.bo/' }
const owed = { status: 'pendiente', amount: 1250, plantilla: 'INVIERNO 2026', label: 'Te falta pagar 1.250 Bs', url: 'https://pagos.upds.edu.bo/' }
const uncontrolled = { status: 'sin_control', amount: null, plantilla: null, label: 'Sin control de pagos', url: 'https://pagos.upds.edu.bo/' }
const makeTickets = () => [
  ticketRow(40, 7, 'Lucía Vargas Rojas', '5551234', { status: 'pendiente', amount: 1600, plantilla: 'VERANO 2027', label: 'Paga cuando Registro cierre la inscripción', url: 'https://pagos.upds.edu.bo/' }),
  ticketRow(41, 8, 'Valeria Mamani Quispe', '7654321', paid),
  ticketRow(42, 8, 'Carlos Flores Rivero', '8123456', owed),
  ticketRow(43, 8, 'Marta Ríos Cruz', '9012345', uncontrolled),
]
const staff = [{ id: 1, full_name: 'E2E Admin' }, { id: 2, full_name: 'Rosa Registro' }]

interface Calls { method: string; path: string; search: URLSearchParams; body: unknown }

async function mockAdmin(page: Page, { atMinimum = false } = {}) {
  const calls: Calls[] = []
  const courses = makeCourses()
  if (atMinimum) Object.assign(courses[0], { enrolled: 6, below_minimum: false })
  const tickets = makeTickets()
  const events = new Map<number, unknown[]>()
  const eventsOf = (id: number) => events.get(id) ?? [{ id: 1, kind: 'submitted', actor_user_id: null, actor_name: 'Estudiante', message: null, details: null, created_at: '2027-01-12T14:00:00' }]
  const detail = (id: number) => ({ ...tickets.find((ticket) => ticket.id === id), events: eventsOf(id) })
  const addEvent = (id: number, kind: string, message: string | null, details: unknown = null) =>
    events.set(id, [...eventsOf(id), { id: eventsOf(id).length + 1, kind, actor_user_id: 1, actor_name: 'E2E Admin', message, details, created_at: '2027-01-15T10:00:00' }])
  await authenticateAdmin(page)
  await page.route((url) => /^\/api\/(admin\/(intensive-courses|academic-management|academic-records)|teachers)/.test(url.pathname), async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()
    const body = request.postDataJSON() as Record<string, unknown> | null
    calls.push({ method, path: url.pathname, search: url.searchParams, body })
    const json = (data: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) })
    const path = url.pathname.replace('/api/admin/intensive-courses', '')
    const ticketAction = /^\/enrollments\/(\d+)\/(complete|observe|reopen|assignee|notes)$/.exec(path)
    const courseMatch = /^\/(\d+)$/.exec(path)
    const course = courseMatch ? courses.find((candidate) => candidate.id === Number(courseMatch[1])) : undefined

    if (url.pathname === '/api/teachers') return json({ items: [{ ci: '123', full_name: 'Ana Docente' }], total: 1, page: 1, per_page: 500 })
    if (url.pathname === '/api/admin/academic-management/classrooms') {
      return json([{ ...room, id: 4, active: true, campus: 'Central', capacity: 40, classroom_type: 'aula', resources: [], created_at: '', updated_at: '' },
        { id: 5, code: 'LAB-2', name: 'Laboratorio 2', active: true, campus: 'Central', capacity: 25, classroom_type: 'laboratorio', resources: [], created_at: '', updated_at: '' }])
    }
    if (url.pathname === '/api/admin/academic-records/curricula') return json([{ id: 1, code: 'P1', name: 'Plan', program_code: 'P', total_semesters: 1 }])
    if (url.pathname === '/api/admin/academic-records/curricula/1') {
      return json({ id: 1, code: 'P1', name: 'Plan', program_code: 'P', total_semesters: 1, semesters: [{ semester: 1, subjects: [{ id: 1, subject_id: 1, code: 'BIO 0100', name: 'Biología', theory_hours: 48, practice_hours: 16, credits: 4, is_elective: false }] }] })
    }
    if (path === '/settings') return json({ theory_hourly_rate: 50, practice_hourly_rate: 40, margin_factor: 1.1, min_price: 1200, max_price: 1600, is_configured: true })
    if (path === '/staff') return json(staff)
    if (path === '' && method === 'GET') return json(courses)
    if (path === '' && method === 'POST') return json({ ...courses[0], students: [] }, 201)
    if (path === '/enrollments' && method === 'GET') {
      const status = url.searchParams.get('status')
      const payment = url.searchParams.get('payment')
      const page = Number(url.searchParams.get('page') ?? 1)
      const rows = tickets.filter((ticket) => (!status || ticket.status === status) && (!payment || ticket.payment.status === payment))
      // two per page so the pagination is reachable with four tickets
      return json({ items: rows.slice((page - 1) * 2, page * 2), total: rows.length, page, page_size: 2 })
    }
    if (courseMatch && method === 'GET') return json({ ...course, students: [] })
    if (courseMatch && method === 'PUT') return json({ ...course, students: [] })
    const closeMatch = /^\/(\d+)\/close$/.exec(path)
    if (closeMatch && method === 'POST') {
      const target = courses.find((candidate) => candidate.id === Number(closeMatch[1]))
      if (target && body?.decision === 'cancel') Object.assign(target, { status: 'cancelled', below_minimum: false, cancel_reason: 'Curso cancelado por no alcanzar el mínimo' })
      else if (target) Object.assign(target, { status: 'closed', is_enrollment_open: false, below_minimum: false, price: { amount: 1600, is_final: true } })
      return json({ ...target, students: [] })
    }
    const listMatch = /^\/(\d+)\/enrollments$/.exec(path)
    if (listMatch) {
      const rows = tickets.filter((ticket) => ticket.course.id === Number(listMatch[1]))
      return json({ items: rows, total: rows.length, page: 1, page_size: rows.length })
    }
    const ticketMatch = /^\/enrollments\/(\d+)$/.exec(path)
    if (ticketMatch) return json(detail(Number(ticketMatch[1])))
    if (ticketAction) {
      const id = Number(ticketAction[1])
      const ticket = tickets.find((candidate) => candidate.id === id)
      if (!ticket) return json({ detail: 'No existe' }, 404)
      if (ticketAction[2] === 'complete') {
        if (ticket.payment.status !== 'pagado') return json({ detail: 'La inscripción no tiene el pago registrado' }, 409)
        Object.assign(ticket, { status: 'realizada', handled_at: '2027-01-15T10:00:00' })
        addEvent(id, 'completed', null)
      }
      if (ticketAction[2] === 'observe') {
        Object.assign(ticket, { status: 'observada', observation: { reason: body?.reason, label: 'Pago pendiente', message: body?.message } })
        addEvent(id, 'observed', String(body?.message), { label: 'Pago pendiente' })
      }
      if (ticketAction[2] === 'reopen') { Object.assign(ticket, { status: 'pendiente', observation: null }); addEvent(id, 'reopened', null) }
      if (ticketAction[2] === 'assignee') {
        Object.assign(ticket, { assignee: body?.user_id ? staff.find((member) => member.id === body.user_id) : null })
        addEvent(id, 'assigned', null, { assignee_name: 'E2E Admin' })
      }
      if (ticketAction[2] === 'notes') { addEvent(id, 'note', String(body?.message)); return json({ id: 99, kind: 'note' }, 201) }
      return json(detail(id))
    }
    return json({ detail: `Unmocked E2E request: ${method} ${url.pathname}` }, 404)
  })
  return calls
}

/** Optional screenshots for design review: QA_SHOTS_DIR=/tmp/intensive-t2 npx playwright test admin-intensive. */
async function shot(page: Page, name: string, dark = false) {
  const dir = process.env.QA_SHOTS_DIR
  if (!dir) return
  const device = test.info().project.name.split('-')[0]
  await page.evaluate((on) => document.documentElement.classList.toggle('dark', on), dark)
  await page.screenshot({ path: `${dir}/${device}-${name}-${dark ? 'dark' : 'light'}.png` })
  await page.evaluate(() => document.documentElement.classList.remove('dark'))
}

test('the course list shows the minimum state and the cancelled filter', async ({ page }) => {
  await mockAdmin(page)
  await page.goto('/intensive-courses')
  const table = page.getByRole('table')
  await expect(table.getByRole('row', { name: /Biología/ })).toContainText('3 de mínimo 5 · Aún no alcanza el mínimo')
  await expect(table.getByRole('row', { name: /Química/ })).toContainText('6 de mínimo 5')
  await expect(table.getByRole('row', { name: /Química/ })).not.toContainText('Aún no alcanza el mínimo')
  await page.getByRole('combobox', { name: 'Estado' }).click()
  await expect(page.getByRole('option')).toHaveText(['Todos', 'Abiertos', 'Cerrados', 'Cancelados'])
  await shot(page, 'list')
  await shot(page, 'list', true)
})

test('the course dialog edits the weekly blocks with inline validation and sends them', async ({ page }) => {
  const calls = await mockAdmin(page)
  await page.goto('/intensive-courses')
  await page.getByRole('button', { name: 'Biología' }).click()
  await page.getByRole('button', { name: 'Editar curso' }).click()

  const dialog = page.getByRole('dialog').last()
  await expect(dialog.getByLabel('Clases desde')).toHaveValue('2027-01-25')
  await expect(dialog.getByLabel('Mínimo de inscritos')).toHaveValue('5')
  await expect(dialog.getByText('Nombre exacto de la plantilla en el portal de pagos')).toBeVisible()
  await expect(dialog.getByLabel('Plantilla de pago')).toHaveValue('VERANO 2027')
  await expect(dialog.getByLabel('Inicio del bloque 1')).toHaveValue('08:00')
  await expect(dialog.getByRole('combobox', { name: 'Aula del bloque 1' })).toContainText('A-101 · Aula 101')

  await dialog.getByRole('button', { name: 'Agregar bloque' }).click()
  await dialog.getByRole('combobox', { name: 'Día del bloque 2' }).click()
  await page.getByRole('option', { name: 'Lunes' }).click()
  await dialog.getByLabel('Inicio del bloque 2').fill('09:00')
  await dialog.getByLabel('Fin del bloque 2').fill('11:00')
  await expect(dialog.getByRole('alert').filter({ hasText: 'Se superpone con el bloque 1 (Lunes)' })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Guardar cambios' })).toBeDisabled()
  await shot(page, 'dialog-overlap')

  await dialog.getByLabel('Inicio del bloque 2').fill('10:00')
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  await dialog.getByLabel('Fin del bloque 2').fill('09:00')
  await expect(dialog.getByRole('alert')).toContainText('La hora de inicio debe ser anterior a la de fin')
  await dialog.getByLabel('Fin del bloque 2').fill('12:00')
  await dialog.getByRole('combobox', { name: 'Aula del bloque 2' }).click()
  await page.getByRole('option', { name: 'LAB-2 · Laboratorio 2' }).click()
  await dialog.getByLabel('Clases hasta').fill('2027-01-20')
  await expect(dialog.getByText('La fecha de fin de las clases debe ser igual o posterior a la de inicio')).toBeVisible()
  await dialog.getByLabel('Clases hasta').fill('2027-02-26')
  await shot(page, 'dialog-blocks')
  await shot(page, 'dialog-blocks', true)

  await dialog.getByRole('button', { name: 'Quitar bloque 1' }).click()
  await expect(dialog.getByLabel('Inicio del bloque 1')).toHaveValue('10:00')
  await dialog.getByRole('button', { name: 'Guardar cambios' }).click()
  await expect.poll(() => calls.find((call) => call.method === 'PUT')?.body).toMatchObject({
    classes_start_on: '2027-01-25', classes_end_on: '2027-02-26', min_enrolled: 5, payment_plantilla: 'VERANO 2027',
    blocks: [{ weekday: 1, start_time: '10:00', end_time: '12:00', classroom_id: 5 }],
  })
})

test('the weekly blocks fieldset is as wide as the other fields and its row labels do not wrap', async ({ page }) => {
  await mockAdmin(page)
  await page.goto('/intensive-courses')
  await page.getByRole('button', { name: 'Biología' }).click()
  await page.getByRole('button', { name: 'Editar curso' }).click()
  const dialog = page.getByRole('dialog').last()
  await dialog.getByRole('button', { name: 'Agregar bloque' }).click()
  await dialog.getByRole('combobox', { name: 'Día del bloque 2' }).click()
  await page.getByRole('option', { name: 'Miércoles' }).click()
  await dialog.getByRole('combobox', { name: 'Aula del bloque 2' }).click()
  await page.getByRole('option', { name: 'LAB-2 · Laboratorio 2' }).click()
  await expect(dialog.getByLabel('Inicio del bloque 2')).toBeVisible()

  const right = (locator: Locator) => locator.evaluate((node) => node.getBoundingClientRect().right)
  const fieldset = dialog.locator('fieldset', { has: page.getByText('Horario semanal') })
  // the input sits 1px inside its bordered wrapper, hence the 1px tolerance
  const reference = await right(dialog.getByLabel('Plantilla de pago'))
  expect(Math.abs((await right(fieldset)) - reference)).toBeLessThanOrEqual(1)

  const labels = await dialog.locator('label[for^="block-"]').evaluateAll((nodes) => nodes.map((node) => ({
    text: node.textContent, lines: node.getBoundingClientRect().height / parseFloat(getComputedStyle(node).lineHeight),
  })))
  expect(labels).toHaveLength(8)
  for (const label of labels) expect(label.lines, label.text ?? '').toBeLessThan(1.5)
  await shot(page, 'dialog-blocks-layout')
})

test('a new course starts with a minimum of 5 and blocks one row at a time', async ({ page }) => {
  await mockAdmin(page)
  await page.goto('/intensive-courses')
  await page.getByRole('button', { name: 'Abrir curso' }).first().click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel('Mínimo de inscritos')).toHaveValue('5')
  await expect(dialog.getByLabel('Inicio del bloque 1')).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Agregar bloque' }).click()
  await expect(dialog.getByLabel('Inicio del bloque 1')).toBeVisible()
  await expect(dialog.getByRole('alert')).toContainText('Elegí el día')
  await dialog.getByRole('button', { name: 'Quitar bloque 1' }).click()
  await expect(dialog.getByLabel('Inicio del bloque 1')).toHaveCount(0)
})

test('closing below the minimum requires confirming or cancelling the course', async ({ page }) => {
  const calls = await mockAdmin(page)
  await page.goto('/intensive-courses')
  await page.getByRole('button', { name: 'Biología' }).click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByText('Aún no alcanza el mínimo').first()).toBeVisible()
  await expect(sheet.getByText('3 de mínimo 5').first()).toBeVisible()
  await sheet.getByRole('button', { name: 'Cerrar inscripción' }).click()

  const close = page.getByRole('dialog', { name: 'Cerrar por debajo del mínimo' })
  const submit = close.getByRole('button', { name: 'Cerrar inscripción' })
  await expect(close.getByRole('radio')).toHaveCount(2)
  await expect(close.getByRole('radio', { name: /Cancelar el curso/ })).toContainText('Curso cancelado por no alcanzar el mínimo')
  await expect(submit).toBeDisabled()
  await shot(page, 'close-below-minimum')
  await shot(page, 'close-below-minimum', true)
  await close.getByRole('radio', { name: /Cancelar el curso/ }).click()
  await expect(close.getByRole('radio', { name: /Cancelar el curso/ })).toHaveAttribute('aria-checked', 'true')
  await submit.click()
  await expect.poll(() => calls.find((call) => call.method === 'POST' && call.path.endsWith('/7/close'))?.body).toEqual({ decision: 'cancel' })
  await expect(page.getByRole('dialog', { name: 'Cerrar por debajo del mínimo' })).toHaveCount(0)
  await expect(sheet.getByRole('alert').filter({ hasText: 'Curso cancelado por no alcanzar el mínimo' })).toBeVisible()
  await expect(sheet.getByText('Cancelado', { exact: true })).toBeVisible()
  await shot(page, 'course-cancelled')
})

test('closing at the minimum is a plain confirmation without a decision', async ({ page }) => {
  const calls = await mockAdmin(page, { atMinimum: true })
  await page.goto('/intensive-courses')
  await page.getByRole('button', { name: 'Biología' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Cerrar inscripción' }).click()
  const confirm = page.getByRole('alertdialog')
  await expect(confirm.getByRole('radio')).toHaveCount(0)
  await confirm.getByRole('button', { name: 'Cerrar inscripción' }).click()
  await expect.poll(() => calls.find((call) => call.path.endsWith('/7/close'))?.body).toEqual({})
})

test('the course sheet lists its tickets and realizar works once the payment is paid', async ({ page }) => {
  const calls = await mockAdmin(page)
  await page.goto('/intensive-courses')
  await page.getByRole('button', { name: 'Química' }).click()
  const list = page.getByRole('list', { name: 'Inscripciones del curso' })
  await expect(list.getByRole('listitem')).toHaveCount(3)
  await expect(list.getByRole('listitem').filter({ hasText: 'Valeria Mamani Quispe' })).toContainText('Pagado')
  await expect(list.getByRole('listitem').filter({ hasText: 'Valeria Mamani Quispe' })).toContainText('1.250 Bs')
  await expect(list.getByRole('listitem').filter({ hasText: 'Carlos Flores Rivero' })).toContainText('Pendiente')
  await expect(list.getByRole('listitem').filter({ hasText: 'Marta Ríos Cruz' })).toContainText('Sin control')
  await shot(page, 'course-sheet-tickets')
  await shot(page, 'course-sheet-tickets', true)

  await list.getByRole('button', { name: 'Abrir solicitud de Valeria Mamani Quispe' }).click()
  const ticket = page.getByRole('dialog').last()
  await expect(ticket.locator('[data-slot="sheet-header"]')).toHaveAttribute('data-status', 'pendiente')
  await expect(ticket.getByRole('list', { name: 'Datos clave' })).toContainText('Pagado')
  await expect(ticket.getByRole('list', { name: 'Historial' })).toContainText('Envió la solicitud')
  await expect(ticket.getByRole('link', { name: 'Portal de pagos' })).toHaveAttribute('href', 'https://pagos.upds.edu.bo/')
  await shot(page, 'ticket-pendiente')
  await shot(page, 'ticket-pendiente', true)

  await ticket.getByRole('button', { name: 'Tomar' }).click()
  await expect.poll(() => calls.find((call) => call.method === 'PUT' && call.path.endsWith('/41/assignee'))?.body).toEqual({ user_id: 1 })
  await ticket.getByLabel('Nota interna').fill('Pago verificado en caja')
  await ticket.getByRole('button', { name: 'Agregar nota' }).click()
  await expect.poll(() => calls.find((call) => call.path.endsWith('/41/notes'))?.body).toEqual({ message: 'Pago verificado en caja' })
  await expect(ticket.getByRole('list', { name: 'Historial' })).toContainText('Pago verificado en caja')

  await ticket.getByRole('button', { name: 'Marcar como realizada' }).click()
  await expect.poll(() => calls.some((call) => call.method === 'POST' && call.path.endsWith('/41/complete'))).toBe(true)
  await expect(ticket.locator('[data-slot="sheet-header"]')).toHaveAttribute('data-status', 'realizada')
  await expect(ticket.getByRole('button', { name: 'Reabrir como pendiente' })).toBeVisible()
  await shot(page, 'ticket-realizada')
  await shot(page, 'ticket-realizada', true)
})

test('realizar is disabled with its reason when unpaid, and observar sends reason and message', async ({ page }) => {
  const calls = await mockAdmin(page)
  await page.goto('/intensive-courses')
  await page.getByRole('button', { name: 'Química' }).click()
  await page.getByRole('button', { name: 'Abrir solicitud de Carlos Flores Rivero' }).click()
  const ticket = page.getByRole('dialog').last()
  const complete = ticket.getByRole('button', { name: 'Marcar como realizada' })
  await expect(complete).toBeDisabled()
  await expect(ticket.getByRole('status').filter({ hasText: 'Falta el pago' })).toBeVisible()
  await expect(ticket.getByText('Te falta pagar 1.250 Bs')).toBeVisible()
  await shot(page, 'ticket-unpaid')

  await ticket.getByRole('button', { name: 'Observar', exact: true }).click()
  const send = ticket.getByRole('button', { name: 'Enviar observación' })
  await expect(send).toBeDisabled()
  await ticket.getByRole('combobox', { name: 'Motivo' }).click()
  await expect(page.getByRole('option')).toHaveText(['Documentos', 'Pago pendiente', 'Otro'])
  await page.getByRole('option', { name: 'Pago pendiente' }).click()
  await ticket.getByLabel('Mensaje para el estudiante').fill('Falta pagar la cuota del curso.')
  await shot(page, 'ticket-observing')
  await shot(page, 'ticket-observing', true)
  await send.click()
  await expect.poll(() => calls.find((call) => call.path.endsWith('/42/observe'))?.body).toEqual({ reason: 'pago_pendiente', message: 'Falta pagar la cuota del curso.' })
  await expect(ticket.locator('[data-slot="sheet-header"]')).toHaveAttribute('data-status', 'observada')
  await expect(ticket.getByRole('alert').filter({ hasText: 'Falta pagar la cuota del curso.' })).toBeVisible()
  await ticket.getByRole('button', { name: 'Reabrir como pendiente' }).click()
  await expect(ticket.locator('[data-slot="sheet-header"]')).toHaveAttribute('data-status', 'pendiente')
})

test('the server reason of a rejected realizar is shown in the sheet', async ({ page }) => {
  await mockAdmin(page)
  await page.goto('/intensive-courses')
  await page.getByRole('tab', { name: 'Solicitudes' }).click()
  await page.getByRole('button', { name: 'Abrir solicitud de Valeria Mamani Quispe' }).click()
  // the payment changes between loading the ticket and pressing the button
  await page.route('**/api/admin/intensive-courses/enrollments/41/complete', (route) => route.fulfill({ status: 409, json: { detail: 'El curso sigue abierto: cerrá la inscripción para fijar el precio final' } }))
  const ticket = page.getByRole('dialog')
  await ticket.getByRole('button', { name: 'Marcar como realizada' }).click()
  await expect(ticket.getByRole('alert').filter({ hasText: 'El curso sigue abierto' })).toBeVisible()
})

test('the Solicitudes tab filters by period, course, status and payment and paginates', async ({ page }) => {
  const calls = await mockAdmin(page)
  await page.goto('/intensive-courses')
  await page.getByRole('tab', { name: 'Solicitudes' }).click()
  const table = page.getByRole('table')
  await expect(table.getByRole('row')).toHaveCount(3)
  await expect(page.getByRole('status').filter({ hasText: '4 solicitud(es) · Página 1 de 2' })).toBeVisible()
  await shot(page, 'tickets-list')
  await shot(page, 'tickets-list', true)

  await page.getByRole('button', { name: 'Siguiente' }).click()
  await expect.poll(() => calls.some((call) => call.path.endsWith('/enrollments') && call.search.get('page') === '2' && call.search.get('page_size') === '25')).toBe(true)
  await expect(page.getByRole('status').filter({ hasText: 'Página 2 de 2' })).toBeVisible()

  await page.getByRole('combobox', { name: 'Pago' }).click()
  await page.getByRole('option', { name: 'Pagado' }).click()
  await expect.poll(() => calls.some((call) => call.path.endsWith('/enrollments') && call.search.get('payment') === 'pagado' && call.search.get('page') === '1')).toBe(true)
  await expect(table.getByRole('row')).toHaveCount(2)

  await page.getByRole('combobox', { name: 'Estado' }).click()
  await page.getByRole('option', { name: 'Realizadas' }).click()
  await expect.poll(() => calls.some((call) => call.search.get('status') === 'realizada' && call.search.get('payment') === 'pagado')).toBe(true)
  await expect(page.getByText('No hay solicitudes con estos filtros')).toBeVisible()

  await page.getByRole('combobox', { name: 'Estado' }).click()
  await page.getByRole('option', { name: 'Todos' }).click()
  await expect(page.getByRole('option')).toHaveCount(0)
  await page.getByRole('combobox', { name: 'Pago' }).click()
  await page.getByRole('option', { name: 'Todos' }).click()
  await expect(page.getByRole('option')).toHaveCount(0)
  await page.getByRole('combobox', { name: 'Curso' }).click()
  await expect(page.getByRole('option')).toHaveText(['Todos los cursos', 'BIO 0100 · VER/2027', 'QUI 0200 · INV/2026'])
  await page.getByRole('option', { name: 'QUI 0200 · INV/2026' }).click()
  await expect.poll(() => calls.some((call) => call.path.endsWith('/enrollments') && call.search.get('course_id') === '8')).toBe(true)
  await page.getByLabel('Período').fill('ver/2027')
  await expect.poll(() => calls.some((call) => call.search.get('term_code') === 'VER/2027' && !call.search.has('course_id'))).toBe(true)
})

test('the sheet and the tickets fit a phone without horizontal scroll', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile-chromium', 'Phone layout')
  await mockAdmin(page)
  await page.goto('/intensive-courses')
  await page.getByRole('button', { name: 'Química' }).click()
  await page.getByRole('button', { name: 'Abrir solicitud de Valeria Mamani Quispe' }).click()
  const ticket = page.getByRole('dialog').last()
  await expect(ticket.getByRole('button', { name: 'Marcar como realizada' })).toBeVisible()
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(1)
  await shot(page, 'phone-ticket')
})
