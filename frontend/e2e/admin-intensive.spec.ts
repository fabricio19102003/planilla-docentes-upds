import process from 'node:process'

import { expect, test, type Locator, type Page } from '@playwright/test'

import { authenticateAdmin } from './support/admin'
import { column, moveWithKeyboard, moveWithMouse, pageOverflow, sheetOf } from './support/board'
import { reviewShots } from './support/shots'
import { FIRST_RENDER_MS } from './support/timing'

// intensive-tickets S1/S4/S6 and enrollment-order S7-S13: weekly blocks in the course dialog, the confirm or not-open decision
// and the enrollment tickets.
// qa-feedback-dec14 S1/S6/S7: the «Solicitudes» list scrolls inside its container, dependent filters and the redesigned course sheet.

test.describe.configure({ timeout: 60_000 })

const subject = (id: number, code: string, name: string) => ({ id, code, name })
const baseCourse = {
  price: 1650, enrollment_starts_on: '2027-01-10', enrollment_ends_on: '2027-01-20', payment_ends_on: '2099-01-23', theory_hours: 51, practice_hours: 34,
  teacher: { ci: '123', full_name: 'Ana Docente' }, teacher_pay: 6120, closed_at: null, covered_at: null, classes_start_on: '2027-01-25', classes_end_on: '2027-02-26',
  payment_plantilla: 'VERANO 2027', payment_warning: null as string | null, cancel_reason: null, room_capacity: 40, over_room_capacity: false, final_enrolled: null,
  required_enrolled: 4,
}
const room = { id: 4, code: 'A-101', name: 'Aula 101' }
const makeCourses = () => [
  {
    ...baseCourse, id: 7, term_code: 'VER/2027', subject: subject(1, 'BIO 0100', 'Biología'), paid_enrolled: 1, missing_enrolled: 3, is_covered: false,
    requested: 1, waiting_document_paid: 0, free_enrolled: 0, is_enrollment_open: true, status: 'open',
    blocks: [{ id: 1, weekday: 1, start_time: '08:00', end_time: '10:00', classroom: room }],
  },
  {
    ...baseCourse, id: 8, term_code: 'INV/2026', subject: subject(2, 'QUI 0200', 'Química'), paid_enrolled: 6, missing_enrolled: 0, is_covered: true,
    requested: 0, waiting_document_paid: 0, free_enrolled: 0, is_enrollment_open: false, status: 'closed', closed_at: '2026-07-20T12:00:00', final_enrolled: 6, payment_plantilla: 'INVIERNO 2026',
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
const waitingRow = () => ticketRow(44, 7, 'Pedro Quisbert Lima', '6677889', { status: 'pendiente', amount: 1650, plantilla: 'VERANO 2027', label: 'Te falta pagar 1650 Bs' }, { status: 'por_pagar' })
const settings = {
  theory_hourly_rate: 80, practice_hourly_rate: 60, price: 1650, enrollment_starts_on: '2027-01-04', enrollment_ends_on: '2027-01-10', payment_days: 3, is_configured: true,
}
const staff = [{ id: 1, full_name: 'E2E Admin' }, { id: 2, full_name: 'Rosa Registro' }]

interface Calls { method: string; path: string; search: URLSearchParams; body: unknown }

async function mockAdmin(page: Page, { extraTickets = 0, course7 = {} as Record<string, unknown>, heldPaid = false, view = 'table' as 'table' | 'board' } = {}) {
  const calls: Calls[] = []
  if (view === 'table') await page.addInitScript(() => window.localStorage.setItem('intensive-tickets-view', 'table'))
  const courses = makeCourses()
  Object.assign(courses[0], course7)
  const tickets = [
    ...makeTickets(), heldPaid ? { ...waitingRow(), payment: { ...paid, label: 'Pago registrado' }, held_by_document: true } : waitingRow(),
    ...Array.from({ length: extraTickets }, (_, index) => ticketRow(100 + index, 8, `Inscrito de prueba ${index + 1}`, String(2000000 + index), paid)),
  ]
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
    const ticketAction = /^\/enrollments\/(\d+)\/(complete|observe|reopen|assignee|notes|annul)$/.exec(path)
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
    if (path === '/settings') return json(method === 'PUT' ? { ...settings, ...body } : settings)
    if (path === '/staff') return json(staff)
    if (path === '' && method === 'GET') return json(courses)
    if (path === '' && method === 'POST') return json({ ...courses[0], students: [] }, 201)
    if (path === '/enrollments' && method === 'GET') {
      const status = url.searchParams.get('status')
      const payment = url.searchParams.get('payment')
      const page = Number(url.searchParams.get('page') ?? 1)
      const courseId = Number(url.searchParams.get('course_id') ?? 0)
      // as the server: a request waiting for its payment only shows when asked by status
      const rows = tickets.filter((ticket) => (status ? ticket.status === status : ticket.status !== 'por_pagar')
        && (!payment || ticket.payment.status === payment) && (!courseId || ticket.course.id === courseId))
      // two per page so the pagination is reachable with four tickets; a long list takes the real page size
      const size = extraTickets > 0 ? 25 : 2
      return json({ items: rows.slice((page - 1) * size, page * size), total: rows.length, page, page_size: size })
    }
    if (courseMatch && method === 'GET') return json({ ...course, students: [] })
    if (courseMatch && method === 'PUT') return json({ ...course, students: [] })
    const closingMatch = /^\/(\d+)\/closing$/.exec(path)
    if (closingMatch && method === 'GET') {
      const target = courses.find((candidate) => candidate.id === Number(closingMatch[1]))!
      return json({ paid: target.paid_enrolled, free: target.free_enrolled, held_by_document: target.waiting_document_paid, unpaid: target.requested, paid_late: 0, tickets_on_confirm: 0, tickets_on_not_open: target.paid_enrolled })
    }
    const closeMatch = /^\/(\d+)\/close$/.exec(path)
    if (closeMatch && method === 'POST') {
      const target = courses.find((candidate) => candidate.id === Number(closeMatch[1]))
      if (target && body?.decision === 'not_open') Object.assign(target, { status: 'cancelled', is_enrollment_open: false, requested: 0, cancel_reason: 'El curso no se abrió por falta de inscritos' })
      else if (target) Object.assign(target, { status: 'closed', is_enrollment_open: false, is_covered: true, final_enrolled: target.paid_enrolled })
      return json({ ...target, students: [] })
    }
    const listMatch = /^\/(\d+)\/enrollments$/.exec(path)
    if (listMatch) {
      const rows = tickets.filter((ticket) => ticket.course.id === Number(listMatch[1]) && ticket.status !== 'por_pagar')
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
      if (ticketAction[2] === 'annul') {
        Object.assign(ticket, { status: 'anulada', observation: { reason: 'otro', label: 'Otro', message: body?.reason } })
        addEvent(id, 'cancelled', String(body?.reason))
      }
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
  await page.waitForTimeout(350) // let sheets and dialogs finish their entrance
  const device = test.info().project.name.split('-')[0]
  await page.evaluate((on) => document.documentElement.classList.toggle('dark', on), dark)
  await page.screenshot({ path: `${dir}/${device}-${name}-${dark ? 'dark' : 'light'}.png` })
  await page.evaluate(() => document.documentElement.classList.remove('dark'))
}

/** On phones the page filters are folded behind one button. */
async function openFilters(page: Page) {
  if (page.viewportSize()!.width < 640) await page.getByRole('button', { name: /^Filtros/ }).click()
}

test('the course list says what each course needs to open and the not-opened filter', async ({ page }) => {
  await mockAdmin(page)
  await page.goto('/intensive-courses')
  const table = page.getByRole('table')
  const biology = table.getByRole('row', { name: /Biología/ })
  await expect(biology).toContainText('Faltan 3 inscritos para abrir el curso')
  await expect(biology).toContainText('1 de 4 pagados · 1 esperando pago')
  await expect(biology).toContainText('1.650 Bs')
  await expect(table.getByRole('row', { name: /Química/ })).toContainText('Curso confirmado')
  await expect(page.getByRole('columnheader', { name: 'Inscritos para abrir' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Pagos' }).last()).toHaveAttribute('href', '/payments')
  await page.getByRole('combobox', { name: 'Estado' }).click()
  await expect(page.getByRole('option')).toHaveText(['Todos', 'Abiertos', 'Cerrados', 'No abiertos'])
  await page.keyboard.press('Escape')
  await reviewShots(page, 'intensive-list', { fullPage: true })
})

test('the course dialog edits the weekly blocks with inline validation and sends them', async ({ page }) => {
  const calls = await mockAdmin(page)
  await page.goto('/intensive-courses')
  await page.getByRole('button', { name: 'Biología' }).click()
  await page.getByRole('button', { name: 'Editar curso' }).click()

  const dialog = page.getByRole('dialog').last()
  await expect(dialog.getByLabel('Clases desde')).toHaveValue('2027-01-25')
  await expect(dialog.getByLabel('Se puede pagar hasta')).toHaveValue('2099-01-23')
  await expect(dialog.getByLabel('Precio por estudiante (Bs)')).toHaveValue('1650')
  await expect(dialog.getByLabel('Mínimo de inscritos')).toHaveCount(0)
  await expect(dialog.getByLabel('Cupos')).toHaveCount(0)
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
    classes_start_on: '2027-01-25', classes_end_on: '2027-02-26', payment_ends_on: '2099-01-23', price: 1650, payment_plantilla: 'VERANO 2027',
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
  const reference = await right(dialog.getByLabel('Horas de práctica'))
  expect(Math.abs((await right(fieldset)) - reference)).toBeLessThanOrEqual(1)

  const labels = await dialog.locator('label[for^="block-"]').evaluateAll((nodes) => nodes.map((node) => ({
    text: node.textContent, lines: node.getBoundingClientRect().height / parseFloat(getComputedStyle(node).lineHeight),
  })))
  expect(labels).toHaveLength(8)
  for (const label of labels) expect(label.lines, label.text ?? '').toBeLessThan(1.5)
  await shot(page, 'dialog-blocks-layout')
})

test('a new course starts with the dates of the settings, no capacity or minimum, and one block row at a time', async ({ page }) => {
  await mockAdmin(page)
  await page.goto('/intensive-courses')
  await page.getByRole('button', { name: 'Abrir curso' }).first().click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel('Inscripción desde')).toHaveValue('2027-01-04')
  await expect(dialog.getByLabel('Inscripción hasta')).toHaveValue('2027-01-10')
  await expect(dialog.getByLabel('Se puede pagar hasta')).toHaveValue('2027-01-13')
  await dialog.getByLabel('Inscripción hasta').fill('2027-01-12')
  await expect(dialog.getByLabel('Se puede pagar hasta')).toHaveValue('2027-01-15')
  await expect(dialog.getByLabel('Mínimo de inscritos')).toHaveCount(0)
  await expect(dialog.getByLabel('Cupos')).toHaveCount(0)
  await expect(dialog.getByText('Precio por estudiante: 1.650 Bs.')).toBeVisible()
  await reviewShots(page, 'intensive-new-course')
  await expect(dialog.getByLabel('Inicio del bloque 1')).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Agregar bloque' }).click()
  await expect(dialog.getByLabel('Inicio del bloque 1')).toBeVisible()
  await expect(dialog.getByRole('alert')).toContainText('Elige el día')
  await dialog.getByRole('button', { name: 'Quitar bloque 1' }).click()
  await expect(dialog.getByLabel('Inicio del bloque 1')).toHaveCount(0)
})

test('the settings hold one fixed price, the dates and the payment days, without margin or limits', async ({ page }) => {
  const calls = await mockAdmin(page)
  await page.goto('/intensive-courses')
  await page.getByRole('button', { name: 'Cambiar montos' }).click()
  await expect(page.getByLabel('Precio por materia (Bs)')).toHaveValue('1650')
  await expect(page.getByLabel(/margen|mínimo|máximo/i)).toHaveCount(0)
  await page.getByLabel('Precio por materia (Bs)').fill('1700')
  await page.getByLabel('Días para pagar tras el cierre').fill('4')
  await reviewShots(page, 'intensive-settings', { fullPage: true })
  await page.getByRole('button', { name: 'Guardar montos' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Guardar' }).click()
  await expect.poll(() => calls.find((call) => call.method === 'PUT' && call.path.endsWith('/settings'))?.body).toEqual({
    theory_hourly_rate: 80, practice_hourly_rate: 60, price: 1700, enrollment_starts_on: '2027-01-04', enrollment_ends_on: '2027-01-10', payment_days: 4,
  })
})

test('before the payment deadline neither decision is open and the footer says why', async ({ page }) => {
  await mockAdmin(page)
  await page.goto('/intensive-courses')
  await page.getByRole('button', { name: 'Biología' }).click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByRole('button', { name: 'Confirmar curso' })).toBeDisabled()
  await expect(sheet.getByRole('button', { name: 'No abrir' })).toBeDisabled()
  await expect(sheet.getByRole('button', { name: 'Confirmar curso' })).toHaveAccessibleDescription(/cuando venza el plazo de pago \(23\/01\/2099\)/)
})

test('a course already covered can be confirmed early, after reading what it does', async ({ page }) => {
  const calls = await mockAdmin(page, { course7: { paid_enrolled: 4, missing_enrolled: 0, is_covered: true } })
  await page.goto('/intensive-courses')
  await page.getByRole('button', { name: 'Biología' }).click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByRole('button', { name: 'No abrir' })).toBeDisabled()
  await sheet.getByRole('button', { name: 'Confirmar curso' }).click()
  const confirm = page.getByRole('alertdialog')
  await expect(confirm).toContainText('El curso se dicta con 4 inscritos pagados.')
  await confirm.getByRole('button', { name: 'Confirmar curso' }).click()
  await expect.poll(() => calls.find((call) => call.path.endsWith('/7/close'))?.body).toEqual({ decision: 'confirm', early: true })
})

test('«No abrir» warns of the tickets and notices before accepting', async ({ page }) => {
  const calls = await mockAdmin(page, { course7: { payment_ends_on: '2020-01-23' } })
  await page.goto('/intensive-courses')
  await page.getByRole('button', { name: 'Biología' }).click()
  const sheet = page.getByRole('dialog')
  await sheet.getByRole('button', { name: 'No abrir' }).click()
  const confirm = page.getByRole('alertdialog')
  await expect(confirm).toContainText('Se abre 1 ticket financiero «Curso no abierto»')
  await expect(confirm).toContainText('1 solicitud sin pagar se anula.')
  await expect(confirm).toContainText('Cada estudiante recibe un aviso en su portal.')
  await reviewShots(page, 'intensive-close-not-open')
  await confirm.getByRole('button', { name: 'Cancelar' }).click()
  expect(calls.some((call) => call.path.endsWith('/7/close'))).toBe(false)
  await sheet.getByRole('button', { name: 'No abrir' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'No abrir' }).click()
  await expect.poll(() => calls.find((call) => call.path.endsWith('/7/close'))?.body).toEqual({ decision: 'not_open', early: false })
  await expect(sheet.getByRole('alert').filter({ hasText: 'El curso no se abrió por falta de inscritos' })).toBeVisible()
  await expect(sheet.getByText('No abierto', { exact: true })).toBeVisible()
  await shot(page, 'course-not-open')
})

test('the sheet warns about the room and the missing plantilla and lists the requests waiting for payment', async ({ page }) => {
  await mockAdmin(page, { course7: { over_room_capacity: true, room_capacity: 30, paid_enrolled: 31, missing_enrolled: 0, payment_plantilla: null, payment_warning: 'El curso no tiene plantilla de pago: nadie puede pagarlo ni quedar inscrito' } })
  await page.goto('/intensive-courses')
  await expect(page.getByRole('row', { name: /Biología/ })).toContainText('Supera el aula')
  await expect(page.getByRole('row', { name: /Biología/ })).toContainText('Sin plantilla de pago')
  await page.getByRole('button', { name: 'Biología' }).click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByRole('status').filter({ hasText: 'Hay 31 inscritos y el aula más pequeña del horario tiene 30 lugares.' })).toBeVisible()
  await expect(sheet.getByRole('status').filter({ hasText: 'El curso no tiene plantilla de pago' })).toBeVisible()
  await expect(sheet.getByRole('list', { name: 'Solicitudes esperando pago' })).toContainText('Pedro Quisbert Lima')
  await expect(sheet.getByRole('list', { name: 'Inscripciones del curso' })).not.toContainText('Pedro Quisbert Lima')
  await reviewShots(page, 'intensive-course-warnings')
  await sheet.getByRole('heading', { name: 'Horario', level: 3 }).scrollIntoViewIfNeeded()
  await reviewShots(page, 'intensive-course-schedule')
})

test('a plantilla another course uses is refused with the server reason', async ({ page }) => {
  await mockAdmin(page)
  const detail = 'La plantilla «INVIERNO 2026» ya la usa otro curso'
  const concept = 'La plantilla «MED SIN BECA» cobra un concepto de pago'
  await page.route('**/api/admin/intensive-courses/7', (route) => route.request().method() === 'PUT'
    ? route.fulfill({ status: 409, json: { detail: (route.request().postDataJSON() as { payment_plantilla: string }).payment_plantilla === 'MED SIN BECA' ? concept : detail } })
    : route.fallback())
  await page.goto('/intensive-courses')
  await page.getByRole('button', { name: 'Biología' }).click()
  await page.getByRole('button', { name: 'Editar curso' }).click()
  const dialog = page.getByRole('dialog').last()
  await dialog.getByLabel('Plantilla de pago').fill('INVIERNO 2026')
  await dialog.getByRole('button', { name: 'Guardar cambios' }).click()
  await expect(dialog.getByRole('alert').filter({ hasText: detail })).toBeVisible()
  await expect(dialog.getByLabel('Plantilla de pago')).toHaveAttribute('aria-invalid', 'true')
  await expect(dialog.getByLabel('Plantilla de pago')).toHaveAccessibleDescription(new RegExp(detail))
  await dialog.getByLabel('Plantilla de pago').fill('MED SIN BECA')
  await dialog.getByRole('button', { name: 'Guardar cambios' }).click()
  await expect(dialog.getByLabel('Plantilla de pago')).toHaveAccessibleDescription(new RegExp(concept))
  await shot(page, 'course-plantilla-refused')
})

test('S50 a plantilla re-enrolling students paid in says how many and asks before the course takes it', async ({ page }) => {
  await mockAdmin(page)
  const bodies: { confirm?: boolean }[] = []
  await page.route('**/api/admin/intensive-courses/7', (route) => {
    if (route.request().method() !== 'PUT') return route.fallback()
    const body = route.request().postDataJSON() as { confirm?: boolean }
    bodies.push(body)
    return body.confirm
      ? route.fallback()
      : route.fulfill({ status: 409, json: { message: '1 estudiante en espera ya pagó en esta plantilla', affected_waiting: 1, paid_waiting: 1 } })
  })
  await page.goto('/intensive-courses')
  await page.getByRole('button', { name: 'Biología' }).click()
  await page.getByRole('button', { name: 'Editar curso' }).click()
  const dialog = page.getByRole('dialog').last()
  await dialog.getByLabel('Plantilla de pago').fill('MED CARNET 2')
  await dialog.getByRole('button', { name: 'Guardar cambios' }).click()
  const confirm = page.getByRole('alertdialog')
  await expect(confirm).toContainText('Usar en un curso una plantilla con pagos')
  await expect(confirm).toContainText('MED CARNET 2')
  await expect(confirm).toContainText('Su lugar no se libera solo')
  await confirm.getByRole('button', { name: 'Cancelar' }).click()
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Guardar cambios' }).click()
  await confirm.getByRole('button', { name: 'Usar en el curso' }).click()
  await expect(page.getByLabel('Plantilla de pago')).toHaveCount(0)
  expect(bodies.map((body) => body.confirm)).toEqual([undefined, undefined, true])
})

test('a plantilla with payments cannot be changed: it says so before and beside the field when refused', async ({ page }) => {
  await mockAdmin(page, { course7: { paid_enrolled: 3 } })
  const detail = 'No se puede cambiar la plantilla: el curso ya tiene pagos en ella'
  await page.route('**/api/admin/intensive-courses/7', (route) => (
    route.request().method() === 'PUT' ? route.fulfill({ status: 409, json: { detail } }) : route.fallback()
  ))
  await page.goto('/intensive-courses')
  await page.getByRole('button', { name: 'Biología' }).click()
  await page.getByRole('button', { name: 'Editar curso' }).click()
  const dialog = page.getByRole('dialog').last()
  const field = dialog.getByLabel('Plantilla de pago')
  await expect(field).toHaveAccessibleDescription(/Este curso ya tiene pagos: el sistema no deja cambiarla/)
  await field.fill('OTRA PLANTILLA')
  await dialog.getByRole('button', { name: 'Guardar cambios' }).click()
  await expect(dialog.getByRole('alert').filter({ hasText: detail })).toBeVisible()
  await expect(field).toHaveAccessibleDescription(new RegExp(detail))
  await reviewShots(page, 'course-plantilla-paid', { show: field })
})

test('a ticket without an enrollment links to its course', async ({ page }) => {
  await mockAdmin(page)
  await page.goto('/intensive-courses?course=7')
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'Biología', level: 2 })).toBeVisible({ timeout: FIRST_RENDER_MS })
  await page.keyboard.press('Escape')
  await expect(page).not.toHaveURL(/course=/)
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('a paid enrollment is annulled with a reason, told that a financial ticket opens', async ({ page }) => {
  const calls = await mockAdmin(page)
  await page.goto('/intensive-courses?enrollment=41')
  const ticket = page.getByRole('dialog')
  await ticket.getByRole('button', { name: 'Anular', exact: true }).click()
  for (const text of ['se abre un ticket financiero «Pago sin inscripción»', 'recibe un aviso', 'no podrá volver a pedir este curso por su cuenta']) {
    await expect(ticket.getByRole('note')).toContainText(text)
  }
  const submit = ticket.getByRole('button', { name: 'Anular', exact: true })
  await expect(submit).toBeDisabled()
  await ticket.getByLabel('Motivo de la anulación').fill('Pidió la devolución')
  await reviewShots(page, 'intensive-annul')
  await submit.click()
  await expect.poll(() => calls.find((call) => call.path.endsWith('/41/annul'))?.body).toEqual({ reason: 'Pidió la devolución' })
  await expect(ticket.locator('[data-slot="sheet-header"]')).toHaveAttribute('data-status', 'anulada')
  await page.keyboard.press('Escape')
  await expect(page).not.toHaveURL(/enrollment=/)
})

test('a paid enrollment Registro annulled can be reopened, and a refusal shows the server reason', async ({ page }) => {
  const calls = await mockAdmin(page)
  const annulled = { status: 'anulada', observation: { reason: 'otro', label: 'Otro', message: 'Pidió la baja' }, handled_at: '2027-01-15T10:00:00' }
  await page.route('**/api/admin/intensive-courses/enrollments/41', (route) => route.fulfill({
    json: { ...ticketRow(41, 8, 'Valeria Mamani Quispe', '7654321', paid, annulled), events: [] },
  }))
  await page.route('**/api/admin/intensive-courses/enrollments/41/reopen', (route) => route.fulfill({ status: 409, json: { detail: 'La inscripción fue anulada' } }))
  await page.goto('/intensive-courses?enrollment=41')
  const ticket = page.getByRole('dialog')
  await ticket.getByRole('button', { name: 'Reabrir', exact: true }).click()
  await expect(ticket.getByRole('alert').filter({ hasText: 'La inscripción fue anulada' })).toBeVisible()
  expect(calls.length).toBeGreaterThan(0)
})

test('an annulled enrollment without a payment offers no reopening', async ({ page }) => {
  await mockAdmin(page)
  await page.route('**/api/admin/intensive-courses/enrollments/42', (route) => route.fulfill({
    json: { ...ticketRow(42, 8, 'Carlos Flores Rivero', '8123456', owed, { status: 'anulada', handled_at: '2027-01-15T10:00:00' }), events: [] },
  }))
  await page.goto('/intensive-courses?enrollment=42')
  const ticket = page.getByRole('dialog')
  await expect(ticket.locator('[data-slot="sheet-header"]')).toHaveAttribute('data-status', 'anulada')
  await expect(ticket.getByRole('button', { name: /^Reabrir/ })).toHaveCount(0)
  await expect(ticket.getByRole('button', { name: 'Anular' })).toHaveCount(0)
})

test('S35 a cancelled enrollment with its payment offers «Reabrir» and shows what the server answers', async ({ page }) => {
  await mockAdmin(page)
  await page.route('**/api/admin/intensive-courses/enrollments/41', (route) => route.fulfill({
    json: { ...ticketRow(41, 8, 'Valeria Mamani Quispe', '7654321', paid, { status: 'anulada', handled_at: null }), events: [] },
  }))
  const detail = 'Se reabre solo con un pago que Registro pueda usar: cierra el ticket del pago como utilizable'
  await page.route('**/api/admin/intensive-courses/enrollments/41/reopen', (route) => route.fulfill({ status: 409, json: { detail } }))
  await page.goto('/intensive-courses?enrollment=41')
  const ticket = page.getByRole('dialog')
  await ticket.getByRole('button', { name: 'Reabrir', exact: true }).click()
  await expect(ticket.getByRole('alert').filter({ hasText: detail })).toBeVisible()
  await reviewShots(page, 'course-reopen-refused', { show: ticket.getByRole('alert').filter({ hasText: detail }) })
})

test('S37 the close dialog shows the numbers of the server, after loading them, and recovers from a failure', async ({ page }) => {
  await mockAdmin(page, { course7: { payment_ends_on: '2020-01-23' } })
  let release = () => {}
  const held = new Promise<void>((resolve) => { release = resolve })
  let fail = true
  await page.route('**/api/admin/intensive-courses/7/closing', async (route) => {
    await held
    if (fail) return route.fulfill({ status: 500, json: { detail: 'No se pudo calcular ahora' } })
    await route.fulfill({ json: { paid: 2, held_by_document: 1, unpaid: 0, paid_late: 0, tickets_on_confirm: 1, tickets_on_not_open: 3 } })
  })
  await page.goto('/intensive-courses')
  await page.getByRole('button', { name: 'Biología' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'No abrir' }).click()
  const confirm = page.getByRole('alertdialog')
  const accept = confirm.getByRole('button', { name: 'No abrir' })
  await expect(confirm.getByRole('status')).toContainText('Calculando lo que pasará…')
  await expect(accept).toBeDisabled()
  release()
  // the query retries once before it says it failed
  await expect(confirm.getByRole('alert')).toContainText('No se pudo calcular ahora', { timeout: 15_000 })
  await expect(accept).toBeDisabled()
  await expect(confirm).not.toContainText('ticket')
  fail = false
  await confirm.getByRole('button', { name: 'Reintentar' }).click()
  await expect(confirm.getByText('Pagaron, frenados por su documento')).toBeVisible()
  await expect(confirm).toContainText('Se abren 3 tickets financieros «Curso no abierto»')
  await expect(confirm).not.toContainText('solicitud sin pagar')
  await expect(accept).toBeEnabled()
  await reviewShots(page, 'closing-not-open', { show: confirm.getByRole('button', { name: 'Cancelar' }) })
})

test('S37 paid requests held by their document are counted apart and keep the waiting list on screen', async ({ page }) => {
  await mockAdmin(page, { course7: { requested: 0, waiting_document_paid: 1 } })
  await page.goto('/intensive-courses')
  await expect(page.getByRole('row', { name: /Biología/ })).toContainText('1 de 4 pagados · 1 pagó, frenado por su documento')
  await expect(page.getByRole('row', { name: /Biología/ })).not.toContainText('esperando pago')
  await page.getByRole('button', { name: 'Biología' }).click()
  const sheet = page.getByRole('dialog')
  const counts = sheet.getByRole('list', { name: 'Inscritos para abrir' })
  await expect(counts.getByRole('listitem').filter({ hasText: 'Esperando pago' })).toContainText('0')
  await expect(counts.getByRole('listitem').filter({ hasText: 'Pagaron, falta documento' })).toContainText('1')
  await expect(sheet.getByRole('heading', { name: 'Solicitudes en espera' })).toBeVisible()
  await expect(sheet).toContainText('Pedro Quisbert Lima')
  await reviewShots(page, 'course-held-by-document', { show: sheet.getByRole('heading', { name: 'Solicitudes en espera' }) })
})

test('S30 a student held by their document reads «En espera» beside «Pagado», never «Esperando pago»', async ({ page }) => {
  await mockAdmin(page, { course7: { requested: 0, waiting_document_paid: 1 }, heldPaid: true })
  await page.goto('/intensive-courses')
  await page.getByRole('button', { name: 'Biología' }).click()
  const sheet = page.getByRole('dialog')
  const row = sheet.getByRole('button', { name: 'Abrir solicitud de Pedro Quisbert Lima' })
  await expect(row).toContainText('En espera')
  await expect(row).toContainText('Pagado')
  await expect(row).not.toContainText('Esperando pago')
  await reviewShots(page, 'course-held-paid', { show: row })
  await row.click()
  await expect(page.getByRole('dialog').last()).not.toContainText('Esperando pago')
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
  await expect.poll(() => calls.find((call) => call.method === 'PUT' && call.path.endsWith('/41/assignee'))?.body).toEqual({ user_id: 1, expected_user_id: null })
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
  await page.route('**/api/admin/intensive-courses/enrollments/41/complete', (route) => route.fulfill({ status: 409, json: { detail: 'El curso sigue abierto: confírmalo antes de marcarla' } }))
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

  await openFilters(page)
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
  await page.getByRole('combobox', { name: 'Período' }).click()
  await page.getByRole('option', { name: 'Verano 2027' }).click()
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

// ── qa-feedback-dec14 S1 · the «Solicitudes» list scrolls inside its container ───────────────────

for (const size of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) test(`the Solicitudes list scrolls inside its container at ${size.width}x${size.height}: header, tabs and filters stay put`, async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Desktop layout')
  await page.setViewportSize(size)
  await mockAdmin(page, { extraTickets: 24 })
  await page.goto('/intensive-courses')
  await page.getByRole('tab', { name: 'Solicitudes' }).click()

  const region = page.getByRole('region', { name: 'Solicitudes de cursos intensivos' })
  await expect(region.getByRole('row')).toHaveCount(26)
  const box = (await region.boundingBox())!
  expect(box.y + box.height).toBeLessThanOrEqual(size.height)
  expect(await region.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1)).toBe(true)
  const filters = (await page.getByRole('search').boundingBox())!

  await shot(page, `tickets-scroll-top-${size.height}`)
  await region.hover()
  await page.mouse.wheel(0, 800)
  await expect.poll(() => region.evaluate((el) => el.scrollTop)).toBeGreaterThan(300)
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
  expect((await page.getByRole('search').boundingBox())!.y).toBe(filters.y)
  const head = region.getByRole('columnheader', { name: 'Estudiante' })
  expect((await head.boundingBox())!.y).toBeLessThanOrEqual(box.y + 2)
  await expect(page.getByRole('button', { name: 'Siguiente' })).toBeInViewport()
  await shot(page, `tickets-scroll-bottom-${size.height}`)
  await shot(page, `tickets-scroll-bottom-${size.height}`, true)

  // keyboard: the region takes focus and a row reached with Tab scrolls into view
  await region.focus()
  await expect(region).toBeFocused()
  await expect(region.getByRole('button', { name: 'Abrir solicitud de Inscrito de prueba 21' })).toHaveCount(1)
  await region.getByRole('button', { name: 'Abrir solicitud de Inscrito de prueba 21' }).focus()
  await expect(region.getByRole('button', { name: 'Abrir solicitud de Inscrito de prueba 21' })).toBeInViewport()
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
})

test('on a phone the Solicitudes list does not trap the scroll', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile-chromium', 'Phone layout')
  await mockAdmin(page, { extraTickets: 24 })
  await page.goto('/intensive-courses')
  await page.getByRole('tab', { name: 'Solicitudes' }).click()
  const region = page.getByRole('region', { name: 'Solicitudes de cursos intensivos' })
  await expect(region.getByRole('row')).toHaveCount(26)
  expect(await region.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1)
  expect(await page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight)).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
  await shot(page, 'tickets-mobile')
})

// ── qa-feedback-dec14 S7 · the course options follow the period ─────────────────────────────────

test('the Curso filter lists only the courses of the chosen period and drops a course of another period', async ({ page }) => {
  const calls = await mockAdmin(page)
  await page.goto('/intensive-courses')
  await page.getByRole('tab', { name: 'Solicitudes' }).click()
  const course = page.getByRole('combobox', { name: 'Curso' })
  const period = page.getByRole('combobox', { name: 'Período' })

  await openFilters(page)
  await period.click()
  await page.getByRole('option', { name: 'Invierno 2026' }).click()
  await course.click()
  await expect(page.getByRole('option')).toHaveText(['Todos los cursos', 'QUI 0200 · INV/2026'])
  await shot(page, 'filter-course-period')
  await page.getByRole('option', { name: 'QUI 0200 · INV/2026' }).click()
  await expect.poll(() => calls.some((call) => call.search.get('course_id') === '8' && call.search.get('term_code') === 'INV/2026')).toBe(true)
  await expect(course).toContainText('QUI 0200')

  // another period: the course goes away and the list holds the courses of that period
  await period.click()
  await page.getByRole('option', { name: 'Verano 2027' }).click()
  await expect(course).toContainText('Todos los cursos')
  await expect.poll(() => calls.some((call) => call.search.get('term_code') === 'VER/2027' && !call.search.has('course_id'))).toBe(true)
  await course.click()
  await expect(page.getByRole('option')).toHaveText(['Todos los cursos', 'BIO 0100 · VER/2027'])
})

// ── qa-feedback-dec14 S6 · the course sheet ─────────────────────────────────────────────────────

test('the course sheet has a season band, stat chips, section cards, a week grid, the opening numbers and payments', async ({ page }) => {
  await mockAdmin(page)
  await page.goto('/intensive-courses')
  await page.getByRole('button', { name: 'Biología' }).click()
  const sheet = page.getByRole('dialog')
  const header = sheet.locator('[data-slot="sheet-header"]')
  await expect(header).toHaveAttribute('data-season', 'verano')
  await expect(sheet.getByRole('heading', { name: 'Biología', level: 2 })).toBeVisible()
  await expect(header).toContainText('Verano 2027 (VER/2027)')

  const chips = sheet.getByRole('list', { name: 'Datos clave' })
  await expect(chips).toContainText('Inscritos')
  await expect(chips).toContainText('1 de 4 necesarios')
  await expect(chips).toContainText('Faltan 3 inscritos para abrir el curso')
  await expect(chips).toContainText('Precio por estudiante')
  await expect(chips).toContainText('1.650 Bs')
  await expect(chips).toContainText('Ana Docente')
  await expect(chips).toContainText('25/01 al 26/02')

  for (const title of ['Apertura', 'Horario', 'Inscripciones (1)', 'Solicitudes en espera', 'Pagos', 'Inscripción']) {
    await expect(sheet.getByRole('heading', { name: title, level: 3, exact: true })).toBeVisible()
  }
  const opening = sheet.getByRole('list', { name: 'Inscritos para abrir' })
  for (const [label, value] of [['Necesarios', '4'], ['Pagados', '1'], ['Faltan', '3'], ['Esperando pago', '1']]) {
    await expect(opening.getByRole('listitem').filter({ hasText: label })).toContainText(value)
  }
  await expect(sheet.locator('figure[aria-label="Horario semanal"]')).toBeVisible()
  await expect(sheet.getByTestId('week-grid')).toBeVisible()
  await expect(sheet.getByRole('list', { name: 'Bloques del horario' })).toContainText('Lun 08:00–10:00 · A-101')
  await expect(sheet.getByRole('meter', { name: 'Inscritos que pagaron' })).toHaveAttribute('aria-valuenow', '1')
  await expect(sheet.getByText('Plantilla de pago')).toBeVisible()
  await expect(sheet.getByText('VERANO 2027', { exact: true })).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Editar curso' })).toBeVisible()
  await shot(page, 'course-sheet-biologia-top')
  await shot(page, 'course-sheet-biologia-top', true)
  await sheet.getByRole('heading', { name: 'Horario', level: 3 }).scrollIntoViewIfNeeded()
  await shot(page, 'course-sheet-biologia-schedule')
  await sheet.getByRole('heading', { name: 'Pagos', level: 3 }).scrollIntoViewIfNeeded()
  await shot(page, 'course-sheet-biologia-close')
})

test('a closed winter course reads cool, lists its schedule blocks, tickets and payment counters', async ({ page }) => {
  await mockAdmin(page)
  await page.goto('/intensive-courses')
  await page.getByRole('button', { name: 'Química' }).click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.locator('[data-slot="sheet-header"]')).toHaveAttribute('data-season', 'invierno')
  await expect(sheet.getByRole('list', { name: 'Bloques del horario' })).toContainText('Mié 14:00–16:00')
  await expect(sheet.getByRole('list', { name: 'Bloques del horario' })).toContainText('Sáb 08:00–12:00 · A-101')
  await expect(sheet.getByRole('list', { name: 'Datos clave' })).toContainText('1.650 Bs')
  await expect(sheet.getByRole('list', { name: 'Datos clave' })).toContainText('6 de 4 necesarios')
  await expect(sheet.getByText('Curso confirmado con 6 inscritos.')).toBeVisible()
  await expect(sheet.getByText('Decidido el')).toBeVisible()
  const payments = sheet.getByRole('list', { name: 'Estado de pagos de los inscritos' })
  await expect(payments.getByRole('listitem')).toHaveCount(3)
  for (const label of ['Pagado', 'Pendiente', 'Sin control']) await expect(payments.getByRole('listitem').filter({ hasText: label })).toContainText('1')
  await expect(sheet.getByRole('list', { name: 'Inscripciones del curso' }).getByRole('listitem')).toHaveCount(3)
  await expect(sheet.getByRole('button', { name: 'Confirmar curso' })).toHaveCount(0)
  await shot(page, 'course-sheet-quimica-top')
  await shot(page, 'course-sheet-quimica-top', true)
  await sheet.getByRole('heading', { name: 'Pagos', level: 3 }).scrollIntoViewIfNeeded()
  await shot(page, 'course-sheet-quimica-payments')
  await shot(page, 'course-sheet-quimica-payments', true)
})

test('the course sheet keeps its entrance motion off under reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await mockAdmin(page)
  await page.goto('/intensive-courses')
  await page.getByRole('button', { name: 'Química' }).click()
  const sheet = page.getByRole('dialog')
  const row = sheet.getByRole('list', { name: 'Inscripciones del curso' }).getByRole('listitem').first()
  await expect(row).toBeVisible()
  expect(await row.evaluate((el) => getComputedStyle(el).animationName)).toBe('none')
  // the counters show their final value at once
  await expect(sheet.getByRole('list', { name: 'Datos clave' }).locator('span.tabular-nums', { hasText: /^6$/ }).first()).toBeVisible()
  await expect(sheet.getByRole('list', { name: 'Estado de pagos de los inscritos' }).locator('span.tabular-nums', { hasText: /^1$/ })).toHaveCount(3)
})

test('the course sheet fits a phone without horizontal scroll', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile-chromium', 'Phone layout')
  await mockAdmin(page)
  await page.goto('/intensive-courses')
  await page.getByRole('button', { name: 'Química' }).click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByRole('list', { name: 'Datos clave' })).toBeVisible()
  expect(await sheet.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
  await shot(page, 'course-sheet-phone')
  await sheet.getByRole('heading', { name: 'Horario', level: 3 }).scrollIntoViewIfNeeded()
  expect(await sheet.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await shot(page, 'course-sheet-phone-schedule')
})

// intensive-subject-limits S3/S4: the subject category in Gestión académica and in the «Abrir curso» picker.
const subjectRow = (id: number, code: string, name: string, category: string | null) => ({
  id, code, name, description: null, category, active: true, created_at: '2026-01-01T00:00:00', updated_at: '2026-01-01T00:00:00',
})

test('the course picker shows each subject category and does not let an unclassified one be chosen', async ({ page }) => {
  await mockAdmin(page)
  await page.route('**/api/admin/academic-records/curricula/1', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ id: 1, code: 'P1', name: 'Plan', program_code: 'P', total_semesters: 1, semesters: [{ semester: 1, subjects: [
      { id: 1, subject_id: 1, code: 'MRF 0100', name: 'Anatomía Humana I', theory_hours: 48, practice_hours: 16, credits: 4, is_elective: false },
      { id: 2, subject_id: 2, code: 'LIN 0130', name: 'Inglés Técnico I', theory_hours: 34, practice_hours: 34, credits: 3, is_elective: false },
      { id: 3, subject_id: 3, code: 'EXT 0300', name: 'Fuera de lista', theory_hours: 10, practice_hours: 0, credits: 1, is_elective: false },
    ] }] }),
  }))
  await page.route('**/api/admin/academic-management/subjects', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify([subjectRow(1, 'MRF 0100', 'Anatomía Humana I', 'troncal'), subjectRow(2, 'LIN 0130', 'Inglés Técnico I', 'complementaria'), subjectRow(3, 'EXT 0300', 'Fuera de lista', null)]),
  }))
  await page.goto('/intensive-courses')
  await page.getByRole('button', { name: 'Abrir curso' }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('combobox', { name: 'Materia' }).click()

  await expect(page.getByRole('option', { name: 'MRF 0100 · Anatomía Humana I — Troncal' })).toBeEnabled()
  await expect(page.getByRole('option', { name: 'LIN 0130 · Inglés Técnico I — Complementaria' })).toBeEnabled()
  const unclassified = page.getByRole('option', { name: /EXT 0300 · Fuera de lista — Sin clasificar \(no se puede abrir\)/ })
  await expect(unclassified).toHaveAttribute('aria-disabled', 'true')
  await unclassified.click({ force: true })
  await expect(dialog.getByRole('combobox', { name: 'Materia' })).not.toContainText('EXT 0300')
  await expect(dialog.getByText('Las materias sin clasificar no se pueden abrir como curso intensivo')).toBeVisible()
  await shot(page, 'dialog-picker-categories')

  await page.keyboard.press('Escape')
})

test('an administrator classifies a subject from Gestión académica and the badge shows the category', async ({ page }) => {
  const calls = await mockAdmin(page)
  const subjects = [subjectRow(1, 'MRF 0100', 'Anatomía Humana I', 'troncal'), subjectRow(2, 'EXT 0300', 'Fuera de lista', null)]
  await page.route('**/api/admin/academic-management/subjects', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify(subjects),
  }))
  await page.route('**/api/admin/academic-management/subjects/2', async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>
    calls.push({ method: 'PUT', path: '/subjects/2', search: new URLSearchParams(), body })
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...subjects[1], ...body }) })
  })
  await page.goto('/academic-management')
  await page.getByRole('tab', { name: 'Asignaturas' }).click()

  const table = page.getByRole('table').first()
  await expect(table.getByRole('columnheader', { name: 'Categoría' })).toBeVisible()
  await expect(table.getByRole('row', { name: /MRF 0100/ })).toContainText('Troncal')
  await expect(table.getByRole('row', { name: /EXT 0300/ })).toContainText('Sin clasificar')

  await table.getByRole('row', { name: /EXT 0300/ }).getByRole('button', { name: 'Editar' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('combobox', { name: /Categoría/ })).toContainText('Sin clasificar')
  await dialog.getByRole('combobox', { name: /Categoría/ }).click()
  await expect(page.getByRole('option')).toHaveText(['Sin clasificar', 'Troncal', 'Complementaria'])
  await page.getByRole('option', { name: 'Complementaria' }).click()
  await dialog.getByRole('button', { name: 'Guardar' }).click()

  await expect.poll(() => calls.find((call) => call.method === 'PUT' && call.path === '/subjects/2')?.body).toEqual({
    code: 'EXT 0300', name: 'Fuera de lista', description: null, category: 'complementaria',
  })
})

test('the subject dialog shows why a category cannot change while students hold the subject', async ({ page }) => {
  const calls = await mockAdmin(page)
  const subjects = [subjectRow(2, 'LIN 0130', 'Inglés Técnico I', 'complementaria')]
  const detail = 'No se puede cambiar la categoría de LIN 0130: tiene 2 inscripciones activas en VER/2027. Cámbiala cuando esas inscripciones se anulen o el curso cierre.'
  await page.route('**/api/admin/academic-management/subjects', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify(subjects),
  }))
  await page.route('**/api/admin/academic-management/subjects/2', async (route) => {
    calls.push({ method: 'PUT', path: '/subjects/2', search: new URLSearchParams(), body: route.request().postDataJSON() })
    await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ detail }) })
  })
  await page.goto('/academic-management')
  await page.getByRole('tab', { name: 'Asignaturas' }).click()
  await page.getByRole('table').first().getByRole('row', { name: /LIN 0130/ }).getByRole('button', { name: 'Editar' }).click()

  const dialog = page.getByRole('dialog')
  await dialog.getByRole('combobox', { name: /Categoría/ }).click()
  await page.getByRole('option', { name: 'Troncal' }).click()
  await dialog.getByRole('button', { name: 'Guardar' }).click()

  await expect(dialog.getByRole('alert')).toContainText(detail)
  await expect(dialog).toBeVisible()
  expect(calls.filter((call) => call.method === 'PUT')).toHaveLength(1)
})

// ux-wave1-safety S9 (EST M-10): every disabled button says why.
test('M-10 «Abrir curso» shows its blocking problem next to the button and keeps it disabled', async ({ page }) => {
  await mockAdmin(page)
  await page.goto('/intensive-courses')
  await page.getByRole('button', { name: 'Abrir curso' }).first().click()
  const dialog = page.getByRole('dialog')
  const submit = dialog.getByRole('button', { name: 'Abrir curso' })
  await expect(submit).toBeDisabled()
  const reason = dialog.getByRole('status')
  await expect(reason).toBeVisible()
  await expect(reason).not.toBeEmpty()
  const text = (await reason.textContent())?.trim() ?? ''
  await expect(submit).toHaveAccessibleDescription(text)
  // the reason sits in the footer with the buttons, not in the scrolling panel
  await expect(dialog.locator('[data-slot="dialog-footer"]').getByRole('status')).toHaveCount(1)
})

test('M-10 «Enviar observación» of a ticket says what is missing and shows no reason once it can be sent', async ({ page }) => {
  await mockAdmin(page)
  await page.goto('/intensive-courses')
  await page.getByRole('button', { name: 'Química' }).click()
  await page.getByRole('button', { name: 'Abrir solicitud de Carlos Flores Rivero' }).click()
  const ticket = page.getByRole('dialog').last()
  await ticket.getByRole('button', { name: 'Observar', exact: true }).click()
  const send = ticket.getByRole('button', { name: 'Enviar observación' })
  await expect(send).toBeDisabled()
  await expect(ticket.getByRole('status').filter({ hasText: 'Elige el motivo para enviar la observación.' })).toBeVisible()
  await expect(send).toHaveAccessibleDescription('Elige el motivo para enviar la observación.')
  await ticket.getByRole('combobox', { name: 'Motivo' }).click()
  await page.getByRole('option', { name: 'Pago pendiente' }).click()
  await expect(ticket.getByRole('status').filter({ hasText: 'Escribe el mensaje para el estudiante (al menos 5 caracteres).' })).toBeVisible()
  await expect(send).toBeDisabled()
  await ticket.getByLabel('Mensaje para el estudiante').fill('Falta pagar la cuota del curso.')
  await expect(send).toBeEnabled()
  await expect(ticket.getByRole('status').filter({ hasText: 'estudiante (al menos' })).toHaveCount(0)
})

test('a free enrollment is shown apart: it covers nothing of the teacher pay', async ({ page }) => {
  await mockAdmin(page, { course7: { free_enrolled: 1 } })
  await page.goto('/intensive-courses')
  await page.getByRole('button', { name: 'Biología' }).click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByRole('list', { name: 'Inscritos para abrir' })).toContainText('Sin costo')
  await expect(sheet).toContainText('1 inscrito sin costo: no cuenta para cubrir el pago docente.')
})

// ── enrollment-order S53 · the requests as a board ───────────────────────────────────────────────

async function openBoard(page: Page) {
  const calls = await mockAdmin(page, { view: 'board', heldPaid: true })
  await page.goto('/intensive-courses')
  await page.getByRole('tab', { name: 'Solicitudes' }).click()
  await expect(column(page, 'Pendiente').getByRole('article').first()).toBeVisible({ timeout: FIRST_RENDER_MS })
  return calls
}

test('S53 the board shows one column per state, «Anulada» when asked, and says why a paid request waits', async ({ page }) => {
  const calls = await openBoard(page)
  for (const name of ['Esperando pago', 'Pendiente', 'Observada', 'Realizada']) await expect(column(page, name)).toBeVisible()
  await expect(column(page, 'Anulada')).toHaveCount(0)
  await expect(page.getByRole('combobox', { name: 'Estado' })).toHaveCount(0)
  await expect(column(page, 'Pendiente').getByRole('article')).toHaveCount(2)
  await column(page, 'Pendiente').getByRole('button', { name: /^Ver más/ }).click()
  await expect(column(page, 'Pendiente').getByRole('article')).toHaveCount(4)
  const waiting = column(page, 'Esperando pago').getByRole('article', { name: 'Solicitud 44 de Pedro Quisbert Lima' })
  await expect(waiting).toContainText('Pagado')
  await expect(waiting).toContainText('Detenida por su documento')
  await expect(waiting.getByRole('button', { name: /^Mover/ })).toHaveCount(0)

  await openFilters(page)
  await page.getByRole('combobox', { name: 'Curso' }).click()
  await page.getByRole('option', { name: 'QUI 0200 · INV/2026' }).click()
  await expect.poll(() => calls.some((call) => call.search.get('course_id') === '8' && call.search.get('status') === 'por_pagar')).toBe(true)
  await page.getByRole('combobox', { name: 'Anuladas' }).click()
  await page.getByRole('option', { name: 'Mostrar' }).click()
  await expect(column(page, 'Anulada')).toContainText('Sin solicitudes')
  expect(await pageOverflow(page)).toBeLessThanOrEqual(1)
  await page.getByRole('button', { name: 'Tabla' }).click()
  await expect(page.getByRole('table')).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('intensive-tickets-view'))).toBe('table')
})

test('S53 a drop completes, observes through the sheet and reopens, and shows a 409 without moving the card', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Keyboard drag on the desktop layout')
  const calls = await openBoard(page)
  const writes = () => calls.filter((call) => call.method !== 'GET')
  const valeria = 'Mover la solicitud 41 de Valeria Mamani Quispe'
  const card = (name: string) => column(page, name).getByRole('article', { name: 'Solicitud 41 de Valeria Mamani Quispe' })

  await moveWithKeyboard(page, valeria, 'Observada', 'ArrowRight')
  const sheet = sheetOf(page)
  await expect(sheet.getByLabel('Mensaje para el estudiante')).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Enviar observación' })).toBeDisabled()
  expect(writes()).toHaveLength(0)
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)

  await moveWithKeyboard(page, valeria, 'Realizada', 'ArrowRight')
  await expect(card('Realizada')).toBeVisible()
  await expect(card('Pendiente')).toHaveCount(0)
  expect(writes().map((call) => call.path.split('/').at(-1))).toEqual(['complete'])

  await moveWithKeyboard(page, valeria, 'Observada', 'ArrowLeft')
  await expect(page.getByRole('status').filter({ hasText: 'Reábrela como pendiente antes de observarla' })).toBeAttached()
  expect(writes()).toHaveLength(1)

  await page.route('**/api/admin/intensive-courses/enrollments/41/reopen', (route) => route.fulfill({ status: 409, json: { detail: 'La inscripción fue anulada' } }))
  await moveWithKeyboard(page, valeria, 'Pendiente', 'ArrowLeft')
  await expect(page.getByText('La inscripción fue anulada').first()).toBeVisible()
  await expect(card('Realizada')).toBeVisible()
})

test('S53 the mouse completes a paid request', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Mouse drag on the desktop layout')
  const calls = await openBoard(page)
  await moveWithMouse(page, 'Mover la solicitud 41 de Valeria Mamani Quispe', 'Realizada')
  await expect(column(page, 'Realizada').getByRole('article', { name: 'Solicitud 41 de Valeria Mamani Quispe' })).toBeVisible()
  expect(calls.filter((call) => call.method !== 'GET').map((call) => call.path.split('/').at(-1))).toEqual(['complete'])
})

test('on a phone the Solicitudes filters fold behind one button', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile-chromium', 'Phone layout')
  await mockAdmin(page)
  await page.goto('/intensive-courses')
  await page.getByRole('tab', { name: 'Solicitudes' }).click()
  const toggle = page.getByRole('button', { name: /^Filtros/ })
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByLabel('Estudiante', { exact: true })).toBeHidden()
  await toggle.click()
  await page.getByLabel('Estudiante', { exact: true }).fill('Val')
  await toggle.click()
  await expect(toggle).toHaveText('Filtros (1)')
  await expect(page.getByLabel('Estudiante', { exact: true })).toBeHidden()
})
