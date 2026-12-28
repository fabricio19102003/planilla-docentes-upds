import { expect, test, type Page } from '@playwright/test'

import { mockInbox, requestDetail } from './support/reenrollment-inbox'
import { reviewShots } from './support/shots'
import { FIRST_RENDER_MS } from './support/timing'

// enrollment-order S15-S17, S20: «Esperando pago» apart from the board, the days of a window and «Cambio de materias».

test.describe.configure({ timeout: 60_000 })

const window = {
  id: 1, term_code: 'I/2027', starts_on: '2027-01-05', ends_on: '2027-01-20', is_open: true, seat_days: 3, payment_days: 5, payment_deadline: '2027-01-25',
  requests: { por_pagar: 2, pendiente: 30, observada: 0, realizada: 0, anulada: 0 }, payment_config: { year: 2027, period: 1 },
}
const waiting = (id: number, name: string, over: Record<string, unknown> = {}) => ({
  id, student_id: id, document_number: String(8000000 + id), full_name: name, is_foreign: false, target_semester: 3, main_group_code: 'M-01', main_group_shift: 'M',
  plan: { category: 'sin_beca', label: 'Sin beca' }, first_payment: { amount: 1900, source: 'computed', lines: [] }, term_ends_on: '2099-01-08',
  paused_reason: null, term_over: false, chosen_at: '2027-01-06T14:00:00', to_pay: null as unknown, charged_instead: [] as string[], ...over,
})

interface Calls { method: string; path: string; search: URLSearchParams; body: unknown }

async function mockOrder(page: Page) {
  const calls: Calls[] = []
  await mockInbox(page)
  await page.route((url) => url.pathname.startsWith('/api/admin/reenrollment'), async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()
    const json = (data: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) })
    const record = () => calls.push({ method, path: url.pathname, search: url.searchParams, body: request.postDataJSON() })
    if (url.pathname === '/api/admin/reenrollment/windows') return json([window])
    if (url.pathname === '/api/admin/reenrollment/windows/1' && method === 'PUT') { record(); return json(window) }
    if (url.pathname === '/api/admin/reenrollment/windows/1/metrics') {
      return json({
        window_id: 1, term_code: 'I/2027', total: 30, by_status: { pendiente: 30, observada: 0, realizada: 0, anulada: 0 }, waiting_payment: 2,
        pending_by_payment: { al_dia: 30, no_al_dia: 0, sin_configurar: 0 }, pending_unassigned: 30, open_by_assignee: [], completed_per_day: [],
        median_hours_to_handle: null, by_semester: [],
      })
    }
    if (url.pathname === '/api/admin/reenrollment/waiting') {
      record()
      const owed = { amount: 400, complete: false, lines: [
        { label: 'Cuota 1 del plan Sin beca', amount: 1650, state: 'paid', source: 'choice' },
        { label: 'Cuota 1 de MEDICINAROT', amount: 400, state: 'pending', source: 'report' },
      ] }
      const items = [waiting(900, 'Elena Choque Rios'), waiting(902, 'Rosa Vaca Suarez', { to_pay: owed, charged_instead: ['Cuota 1 del plan Beca Desafío'] }), waiting(901, 'Jorge Arias Luna', { is_foreign: true, term_ends_on: null, paused_reason: 'documento' })]
      return json({ window, items, total: 3, page: 1, page_size: 25, waiting_for_mapping: 0 })
    }
    if (url.pathname === '/api/admin/reenrollment/payments/imports') return json([])
    if (url.pathname === '/api/admin/reenrollment/windows/1/readiness') return json({ window_id: 1, term_code: 'I/2027', ready_groups: 2, not_ready: [], unassigned_electives: [] })
    if (url.pathname === '/api/admin/reenrollment/windows/1/electives') return json({ window_id: 1, term_code: 'I/2027', slots: [] })
    if (url.pathname === '/api/admin/reenrollment/requests/900') return json({ ...requestDetail(900), status: 'por_pagar' })
    if (url.pathname === '/api/admin/reenrollment/requests/900/events') {
      return json([
        { id: 1, kind: 'chosen', actor_user_id: null, actor_name: 'Elena Choque', message: null, details: null, created_at: '2027-01-06T14:00:00' },
        { id: 2, kind: 'plan_ticket_opened', actor_user_id: null, actor_name: 'UPDS Cobija', message: null, details: { kind: 'cobro_faltante' }, created_at: '2027-01-07T14:00:00' },
      ])
    }
    if (url.pathname.endsWith('/observe')) { record(); return json(requestDetail(41)) }
    return route.fallback()
  })
  return calls
}

test('«Esperando pago» is its own list with its counter, and none of it reaches the board', async ({ page }) => {
  const calls = await mockOrder(page)
  await page.goto('/reenrollment')
  const tab = page.getByRole('tab', { name: /Esperando pago/ })
  await expect(tab).toContainText('2', { timeout: FIRST_RENDER_MS })
  await expect(page.getByText('Elena Choque Rios')).toHaveCount(0)
  await tab.click()
  const elena = page.getByRole('row', { name: /Elena Choque Rios/ })
  await expect(elena).toContainText('1.900 Bs')
  await expect(elena).toContainText('Reserva hasta el 08/01/2099')
  await expect(page.getByRole('row', { name: /Jorge Arias Luna/ })).toContainText('Plazo detenido: documento en revisión')
  await expect(page.getByText('Se puede pagar hasta el 25/01/2027 inclusive.')).toBeVisible()
  const rosa = page.getByRole('row', { name: /Rosa Vaca Suarez/ })
  await expect(rosa).toContainText('400 Bs')
  await expect(rosa).toContainText('Cuota 1 de MEDICINAROT')
  await expect(rosa).toContainText('Ya pagó 1.650 Bs')
  await reviewShots(page, 'reenrollment-waiting', { fullPage: true })
  await page.getByRole('searchbox', { name: 'Buscar', exact: true }).fill('Elena')
  await expect.poll(() => calls.some((call) => call.search.get('search') === 'Elena' && call.search.get('window_id') === '1')).toBe(true)

  await page.getByRole('button', { name: 'Elena Choque Rios', exact: true }).click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByText('La solicitud todavía no llegó a Registro')).toBeVisible()
  await expect(sheet.getByRole('list', { name: 'Historial' })).toContainText('Eligió grupo y materias')
  await expect(sheet.getByRole('list', { name: 'Historial' })).toContainText('Abrió un ticket financiero (Falta un cobro)')
  for (const name of ['Marcar como realizada', 'Observar', 'Tomar', 'Descargar comprobante (PDF)']) await expect(sheet.getByRole('button', { name })).toHaveCount(0)
  await reviewShots(page, 'reenrollment-waiting-request')
})

test('a window says how long a choice holds its seat and until when it can be paid', async ({ page }) => {
  const calls = await mockOrder(page)
  await page.goto('/reenrollment')
  await page.getByRole('button', { name: /Ventanas de rematrícula/ }).click()
  await expect(page.getByText('2 esperando pago')).toBeVisible()
  await page.getByRole('button', { name: 'Cambiar fechas' }).click()
  await expect(page.getByLabel('Días de reserva del cupo')).toHaveValue('3')
  await expect(page.getByLabel('Días para pagar tras el cierre')).toHaveValue('5')
  await expect(page.getByText('Cada elección reserva el cupo 3 días. Se puede pagar hasta el 25/01/2027, 5 días después del cierre.')).toBeVisible()
  await page.getByLabel('Días de reserva del cupo').fill('0')
  await expect(page.getByText('Los días de reserva van de 1 a 30.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Guardar', exact: true })).toBeDisabled()
  await page.getByLabel('Días de reserva del cupo').fill('4')
  await reviewShots(page, 'reenrollment-window-form', { fullPage: true })
  await page.getByRole('button', { name: 'Guardar', exact: true }).click()
  await expect.poll(() => calls.find((call) => call.method === 'PUT')?.body).toEqual({ starts_on: '2027-01-05', ends_on: '2027-01-20', seat_days: 4, payment_days: 5, group_changes_until: null, withdrawals_until: null })
})

test('the period setup sends the report import to «Pagos»', async ({ page }) => {
  await mockOrder(page)
  await page.goto('/reenrollment')
  await page.getByRole('tab', { name: 'Configuración del período' }).click()
  await expect(page.getByRole('link', { name: 'Ir a Pagos' })).toHaveAttribute('href', '/payments?year=2027&period=1')
  await expect(page.getByLabel('Reporte del portal de pagos (.xlsx)')).toHaveCount(0)
  await reviewShots(page, 'reenrollment-setup', { fullPage: true })
})

test('«Cambio de materias» says it unlocks the choice and travels as its own reason', async ({ page }) => {
  const calls = await mockOrder(page)
  await page.goto('/reenrollment')
  await page.getByRole('button', { name: /^#41 / }).click()
  const sheet = page.getByRole('dialog')
  await sheet.getByRole('button', { name: 'Observar', exact: true }).click()
  await sheet.getByRole('combobox', { name: 'Motivo' }).click()
  await page.getByRole('option', { name: 'Cambio de materias' }).click()
  await expect(sheet.getByText('Esta observación desbloquea la elección')).toBeVisible()
  await sheet.getByLabel('Mensaje para el estudiante').fill('Cambia la electiva del semestre.')
  await sheet.getByRole('button', { name: 'Enviar observación' }).click()
  await expect.poll(() => calls.find((call) => call.path.endsWith('/observe'))?.body).toEqual({ reason: 'cambio_materias', message: 'Cambia la electiva del semestre.' })
})

// enrollment-order S5, S19: both blocks are explained next to the disabled button, each with the way to solve it.
const paid = { status: 'al_dia' as const, reasons: [], manual_review: [], last_import_at: '2027-01-08T14:00:00' }

async function openBlocked(page: Page, over: Record<string, unknown>) {
  await mockOrder(page)
  await page.route((url) => url.pathname === '/api/admin/reenrollment/requests/41', (route) => {
    const base = requestDetail(41, { regularizado: true, payment: paid })
    return route.fulfill({ json: { ...base, student: { ...base.student, is_foreign: false }, migration: { applies: false, regularizado: true, missing: [], expired: [], documents: [] }, ...over } })
  })
  await page.goto('/reenrollment')
  await page.getByRole('button', { name: /^#41 / }).click()
  return page.getByRole('dialog')
}

test('a national without an approved cédula cannot be completed and is sent to review it', async ({ page }) => {
  const sheet = await openBlocked(page, { document: { kind: 'cedula', status: 'en_revision', expires_on: null, submission_id: 12 } })
  await expect(sheet.getByRole('button', { name: 'Marcar como realizada' })).toBeDisabled()
  await expect(sheet.getByRole('button', { name: 'Marcar como realizada' })).toHaveAccessibleDescription('No se puede completar: falta aprobar la cédula de identidad del estudiante')
  await expect(sheet.locator('#request-identity').getByText('En revisión', { exact: true }).first()).toBeVisible()
  await sheet.getByRole('button', { name: 'Ir a revisar la cédula' }).click()
  await expect(sheet.locator('#request-identity')).toBeFocused()
  await reviewShots(page, 'reenrollment-cedula-block')
})

test('an open financial ticket blocks completing and links to the ticket', async ({ page }) => {
  const sheet = await openBlocked(page, {
    document: { kind: 'cedula', status: 'aprobado', expires_on: null, submission_id: 12 }, open_financial_ticket: { id: 77, kind: 'plan_distinto' },
  })
  const done = sheet.getByRole('button', { name: 'Marcar como realizada' })
  await expect(done).toBeDisabled()
  await expect(done).toHaveAccessibleDescription('No se puede completar: hay un ticket financiero abierto')
  await expect(sheet.locator('#request-payment')).toContainText('Plan distinto al elegido')
  await expect(sheet.getByRole('link', { name: 'Ver ticket' })).toHaveAttribute('href', '/financial-tickets?ticket=77')
  await reviewShots(page, 'reenrollment-ticket-block')
})

test('with an approved cédula and no ticket the button stays available', async ({ page }) => {
  const sheet = await openBlocked(page, { document: { kind: 'cedula', status: 'aprobado', expires_on: null, submission_id: 12 } })
  await expect(sheet.getByRole('button', { name: 'Marcar como realizada' })).toBeEnabled()
})

test('S25 «Anular» of «Esperando pago» asks for a reason, shows what happens and confirms before annulling', async ({ page }) => {
  const calls = await mockOrder(page)
  await page.route((url) => url.pathname === '/api/admin/reenrollment/requests/900/annul', async (route) => {
    calls.push({ method: 'POST', path: new URL(route.request().url()).pathname, search: new URL(route.request().url()).searchParams, body: route.request().postDataJSON() })
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(requestDetail(900)) })
  })
  await page.goto('/reenrollment')
  await page.getByRole('tab', { name: /Esperando pago/ }).click()
  await page.getByRole('button', { name: 'Anular la solicitud de Elena Choque Rios' }).click()
  const sheet = page.getByRole('dialog')
  const reason = sheet.getByRole('textbox', { name: 'Motivo de la anulación' })
  await expect(reason).toBeFocused()
  await expect(sheet).toContainText('Se libera el cupo y el estudiante recibe un aviso, sin el motivo.')
  const submit = sheet.getByRole('button', { name: 'Anular solicitud' })
  await reason.fill('no')
  await expect(submit).toBeDisabled()
  await expect(sheet).toContainText('El motivo debe tener entre 5 y 500 caracteres.')
  await reason.fill('  Se inscribió dos veces  ')
  await reviewShots(page, 'reenrollment-annul')
  await submit.click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText('Se inscribió dos veces')
  await expect(dialog).toContainText('Pago sin inscripción')
  expect(calls.filter((call) => call.path.endsWith('/annul'))).toHaveLength(0)
  await dialog.getByRole('button', { name: 'Anular solicitud' }).click()
  await expect.poll(() => calls.find((call) => call.path.endsWith('/annul'))?.body).toEqual({ reason: 'Se inscribió dos veces' })
  await expect(dialog).toHaveCount(0)
})

for (const [status, annulled_at, offered] of [['pendiente', null, ['Anular', 'Observar']], ['anulada', '2027-01-08T10:00:00', ['Reabrir']], ['anulada', null, ['Reabrir']]] as const) {
  test(`S25 the sheet of a request ${status}${annulled_at ? ' by Registro' : ''} offers ${offered.join(' and ') || 'nothing'}`, async ({ page }) => {
    const calls = await mockOrder(page)
    await page.route((url) => url.pathname === '/api/admin/reenrollment/requests/900', (route) => (
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...requestDetail(900), status, annulled_at }) })
    ))
    await page.route((url) => url.pathname === '/api/admin/reenrollment/requests/900/reopen', async (route) => {
      calls.push({ method: 'POST', path: new URL(route.request().url()).pathname, search: new URL(route.request().url()).searchParams, body: null })
      await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ detail: 'El grupo M-01 ya no tiene cupos' }) })
    })
    await page.goto('/reenrollment?request=900')
    const sheet = page.getByRole('dialog')
    await expect(sheet.getByRole('list', { name: 'Historial' })).toBeVisible({ timeout: 30_000 })
    for (const name of ['Anular', 'Observar', 'Reabrir']) {
      await expect(sheet.getByRole('button', { name, exact: true })).toHaveCount((offered as readonly string[]).includes(name) ? 1 : 0)
    }
    if (annulled_at) {
      await expect(sheet.getByText('Anulada por Registro')).toBeVisible()
      await sheet.getByRole('button', { name: 'Reabrir', exact: true }).click()
      await expect(sheet.getByRole('alert').filter({ hasText: 'El grupo M-01 ya no tiene cupos' })).toBeVisible()
    }
  })
}

test('S26 «Cambio de materias» is sent from «Esperando pago» with its message', async ({ page }) => {
  const calls = await mockOrder(page)
  await page.goto('/reenrollment')
  await page.getByRole('tab', { name: /Esperando pago/ }).click()
  await page.getByRole('button', { name: 'Cambio de materias de Elena Choque Rios' }).click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByRole('combobox', { name: 'Motivo' })).toHaveCount(0)
  const message = sheet.getByLabel('Mensaje para el estudiante')
  await expect(message).toBeFocused()
  await message.fill('Falta la electiva.')
  await reviewShots(page, 'reenrollment-waiting-subjects', { show: message })
  await sheet.getByRole('button', { name: 'Enviar observación' }).click()
  await expect.poll(() => calls.find((call) => call.path.endsWith('/900/observe'))?.body).toEqual({ reason: 'cambio_materias', message: 'Falta la electiva.' })
})

test('S26 with the window closed the refusal of «Cambio de materias» is explained', async ({ page }) => {
  await mockOrder(page)
  await page.route((url) => url.pathname === '/api/admin/reenrollment/windows', (route) => route.fulfill({ json: [{ ...window, is_open: false }] }))
  await page.goto('/reenrollment?request=900')
  const sheet = page.getByRole('dialog')
  await sheet.getByRole('button', { name: 'Cambio de materias' }).click()
  await sheet.getByLabel('Mensaje para el estudiante').fill('Falta la electiva.')
  const send = sheet.getByRole('button', { name: 'Enviar observación' })
  await expect(send).toBeDisabled()
  await expect(send).toHaveAccessibleDescription('La rematrícula está cerrada: el estudiante ya no podría cambiar su elección.')
})

test('S28 a request whose seat was released can be reopened, and a refusal is shown as the server says it', async ({ page }) => {
  await mockOrder(page)
  await page.route((url) => url.pathname === '/api/admin/reenrollment/requests/900', (route) => (
    route.fulfill({ json: { ...requestDetail(900), status: 'anulada', released_at: '2027-01-16T12:00:00' } })
  ))
  const detail = 'El pago de esta solicitud se cerró como no utilizable'
  await page.route((url) => url.pathname === '/api/admin/reenrollment/requests/900/reopen', (route) => route.fulfill({ status: 409, json: { detail } }))
  await page.goto('/reenrollment?request=900')
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByText('Lugar liberado por falta de pago')).toBeVisible({ timeout: FIRST_RENDER_MS })
  await sheet.getByRole('button', { name: 'Reabrir', exact: true }).click()
  await expect(sheet.getByRole('alert').filter({ hasText: detail })).toBeVisible()
  await reviewShots(page, 'reenrollment-reopen-released')
})

test('S33 the waiting list says how many wait for the mapping, links to «Plantillas» and asks them nothing', async ({ page }) => {
  await mockOrder(page)
  await page.route((url) => url.pathname === '/api/admin/reenrollment/waiting', (route) => route.fulfill({ json: {
    window, total: 2, page: 1, page_size: 25, waiting_for_mapping: 2,
    items: [waiting(900, 'Elena Choque Rios', { term_ends_on: null, paused_reason: 'mapeo' }), waiting(902, 'Rosa Vaca Suarez', { term_ends_on: null, paused_reason: 'mapeo' })],
  } }))
  await page.goto('/reenrollment')
  await page.getByRole('tab', { name: /Esperando pago/ }).click()
  await expect(page.getByText('2 solicitudes pagaron y esperan que asignes el concepto de una plantilla.')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Ir a «Plantillas»' })).toHaveAttribute('href', '/payments?tab=plantillas&year=2027&period=1')
  const elena = page.getByRole('row', { name: /Elena Choque Rios/ })
  await expect(elena).toContainText('Plazo detenido: falta el concepto de una plantilla')
  await expect(elena).toContainText('En revisión: no se le pide pagar')
  await expect(elena).not.toContainText('1.900 Bs')
  await reviewShots(page, 'waiting-mapping', { fullPage: true })
})

test('the waiting list shows its actions without cutting them off from 1024 to 1440 px', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Desktop widths')
  await mockOrder(page)
  await page.route((url) => url.pathname === '/api/admin/reenrollment/waiting', (route) => route.fulfill({ json: {
    window, total: 1, page: 1, page_size: 25, waiting_for_mapping: 0,
    items: [waiting(902, 'Maria Fernanda Gutierrez Villarroel de la Fuente', { is_foreign: true, term_ends_on: null, paused_reason: 'mapeo' })],
  } }))
  await page.goto('/reenrollment')
  await page.getByRole('tab', { name: /Esperando pago/ }).click()
  const button = page.getByRole('button', { name: /^Cambio de materias de/ })
  for (const width of [1024, 1280, 1360, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(button).toBeVisible()
    // nothing of the table is left outside its scrolling box
    await expect.poll(() => button.evaluate((element) => {
      let box = element.parentElement
      while (box && !['auto', 'scroll'].includes(getComputedStyle(box).overflowX)) box = box.parentElement
      return box ? box.scrollWidth - box.clientWidth : 0
    }), { message: `table overflows at ${width}px` }).toBeLessThanOrEqual(1)
    await expect(button).toBeInViewport({ ratio: 1 })
  }
})

test('S35 a request the student cancelled can be reopened, and the refusal says what to do', async ({ page }) => {
  await mockOrder(page)
  await page.route((url) => url.pathname === '/api/admin/reenrollment/requests/900', (route) => (
    route.fulfill({ json: { ...requestDetail(900), status: 'anulada', annulled_at: null, released_at: null } })
  ))
  const detail = 'La solicitud fue anulada por el estudiante. Se reabre solo con un pago que Registro haya cerrado como utilizable en su ticket; sin pago, puede volver a elegir mientras la rematrícula esté abierta'
  await page.route((url) => url.pathname === '/api/admin/reenrollment/requests/900/reopen', (route) => route.fulfill({ status: 409, json: { detail } }))
  await page.goto('/reenrollment?request=900')
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByText('Anulada por el estudiante')).toBeVisible()
  await sheet.getByRole('button', { name: 'Reabrir', exact: true }).click()
  await expect(sheet.getByRole('alert').filter({ hasText: detail })).toBeVisible()
  await reviewShots(page, 'reopen-cancelled', { show: sheet.getByRole('alert').filter({ hasText: detail }) })
})
