import { expect, test, type Page } from '@playwright/test'

import { authenticateAdmin } from './support/admin'
import { column, moveWithKeyboard, moveWithMouse, pageOverflow, sheetOf } from './support/board'
import { reviewShots } from './support/shots'

// enrollment-order S5, S24: the financial tickets Registro resolves with Finanzas.

test.describe.configure({ timeout: 60_000 })

const staff = [{ id: 1, full_name: 'E2E Admin' }, { id: 2, full_name: 'Rosa Registro' }]
const ticket = (id: number, kind: string, name: string, source: Record<string, unknown>, over: Record<string, unknown> = {}) => ({
  id, kind, status: 'abierto', source, term_code: source.type === 'rematricula' ? 'I/2027' : 'VER/2027',
  student: { id: 100 + id, full_name: name, document_number: String(7000000 + id) }, assignee: null as unknown,
  opened_at: '2027-01-12T14:00:00', resolved_at: null as string | null, resolved_via: null as string | null,
  payment: null as 'usable' | 'not_usable' | null, ...over,
})
const makeTickets = () => [
  ticket(1, 'plan_distinto', 'Lucía Vargas Rojas', { type: 'rematricula', id: 12 }),
  ticket(2, 'pago_sin_inscripcion', 'Carlos Flores Rivero', { type: 'intensivo', id: null, course_id: 7 }),
  ticket(3, 'curso_no_abierto', 'Marta Ríos Cruz', { type: 'intensivo', id: 9, course_id: 7 }, { assignee: staff[1] }),
]
const facts: Record<number, Record<string, unknown>> = {
  1: {
    expected: [{ concept: 'sin_beca', label: 'Sin beca', amount: 1650, cuotas: 5 }, { concept: 'carnet_universitario', label: 'Carnet universitario', amount: 250, cuotas: 1 }],
    assigned: [{ concept: 'beca_desafio', plantilla: 'MED Beca DESAFIO', amount: 1320, cuotas: 5 }],
    payment_period: { year: 2027, period: 1 },
  },
}

interface Calls { method: string; path: string; search: URLSearchParams; body: unknown }

async function mockTickets(page: Page, { view = 'table' as 'table' | 'board', extra = 0 } = {}) {
  const calls: Calls[] = []
  const tickets = [...makeTickets(), ...Array.from({ length: extra }, (_, index) => ticket(100 + index, 'cobro_faltante', `Ticket de prueba ${index + 1}`, { type: 'rematricula', id: 500 + index }))]
  if (view === 'table') await page.addInitScript(() => window.localStorage.setItem('financial-tickets-view', 'table'))
  const detail = (id: number) => ({
    expected: [], assigned: [], payment_period: null, reason: null, resolved_by: null, history: [], correctable: false,
    not_usable_annuls: false, term: null, decision: null, extended_until: null, payments: [], seen: 'mark-1',
    ...facts[id], ...tickets.find((item) => item.id === id),
  })
  await authenticateAdmin(page)
  await page.route((url) => url.pathname.startsWith('/api/admin/financial-tickets') || url.pathname.startsWith('/api/admin/reenrollment'), async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()
    const body = request.postDataJSON() as Record<string, unknown> | null
    calls.push({ method, path: url.pathname, search: url.searchParams, body })
    const json = (data: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) })
    if (url.pathname === '/api/admin/reenrollment/staff') return json(staff)
    const path = url.pathname.replace('/api/admin/financial-tickets', '')
    const action = /^\/(\d+)\/(resolve|assignee)$/.exec(path)
    if (action) {
      const found = tickets.find((item) => item.id === Number(action[1]))!
      if (action[2] === 'assignee') found.assignee = staff.find((member) => member.id === body?.user_id) ?? null
      else {
        Object.assign(found, { status: 'resuelto', resolved_via: 'registro', resolved_at: '2027-01-15T10:00:00', payment: body?.payment ?? null })
        facts[found.id] = { ...facts[found.id], reason: body?.reason, resolved_by: staff[0], correctable: Boolean(body?.payment) }
      }
      return json(detail(found.id))
    }
    const one = /^\/(\d+)$/.exec(path)
    if (one) return json(detail(Number(one[1])))
    const open = tickets.filter((item) => item.status === 'abierto')
    const counters = {
      abierto: open.length, resuelto: tickets.length - open.length, sin_responsable: open.filter((item) => !item.assignee).length,
      abiertos_por_tipo: Object.fromEntries(open.map((item) => [item.kind, open.filter((other) => other.kind === item.kind).length])),
    }
    const status = url.searchParams.get('status')
    const kind = url.searchParams.get('kind')
    const assignee = url.searchParams.get('assignee')
    const has = (item: (typeof tickets)[number]) => {
      const holder = (item.assignee as { id: number } | null)?.id
      if (!assignee) return true
      if (assignee === 'none') return !holder
      if (assignee === 'any') return Boolean(holder)
      return holder === (assignee === 'me' ? 1 : Number(assignee))
    }
    const rows = tickets.filter((item) => (!status || item.status === status) && (!kind || item.kind === kind) && has(item))
    const size = Number(url.searchParams.get('page_size') ?? 25)
    // two per page so the pagination is reachable with three tickets
    const perPage = size === 25 ? 2 : size
    const number = Number(url.searchParams.get('page') ?? 1)
    return json({ items: rows.slice((number - 1) * perPage, number * perPage), total: rows.length, page: number, page_size: perPage, counters })
  })
  return calls
}

/** On phones the page filters are folded behind one button. */
async function openFilters(page: Page) {
  if (page.viewportSize()!.width < 640) await page.getByRole('button', { name: /^Filtros/ }).click()
}

test('the navigation shows how many tickets are open and the list filters, counts and paginates', async ({ page }, testInfo) => {
  const calls = await mockTickets(page)
  await page.goto('/financial-tickets')
  if (testInfo.project.name === 'desktop-chromium') {
    const sidebar = page.getByRole('complementary', { name: 'Navegación principal' })
    await expect(sidebar.getByText('3 tickets financieros abiertos')).toBeAttached()
    // the whole number is on screen, not cut off by the accordion panel
    await expect(sidebar.locator('[data-sidebar="menu-badge"]').filter({ hasText: 'tickets' })).toBeInViewport({ ratio: 1 })
  }
  const counters = page.getByRole('list', { name: 'Contadores de tickets' })
  await expect(counters.getByRole('button', { name: /^Abiertos/ })).toContainText('3')
  await expect(counters.getByRole('button', { name: /^Sin responsable/ })).toContainText('2')
  await expect(counters.getByRole('button', { name: /^Pago sin inscripción/ })).toContainText('1')
  await expect(page.getByText('Página 1 de 2')).toBeVisible()
  await reviewShots(page, 'tickets-list', { fullPage: true })
  await page.getByRole('button', { name: 'Siguiente' }).click()
  await expect.poll(() => calls.some((call) => call.search.get('page') === '2')).toBe(true)
  await expect(page.getByRole('row', { name: /Marta Ríos Cruz/ })).toContainText('Curso no abierto')

  await counters.getByRole('button', { name: /^Pago sin inscripción/ }).click()
  await expect.poll(() => calls.some((call) => call.search.get('kind') === 'pago_sin_inscripcion' && call.search.get('page') === '1' && call.search.get('status') === 'abierto')).toBe(true)
  await openFilters(page)
  await page.getByLabel('Estudiante', { exact: true }).fill('Flores')
  await expect.poll(() => calls.some((call) => call.search.get('search') === 'Flores')).toBe(true)
  await page.getByRole('combobox', { name: 'Origen' }).click()
  await page.getByRole('option', { name: 'Cursos intensivos' }).click()
  await expect.poll(() => calls.some((call) => call.search.get('source') === 'intensivo')).toBe(true)
})

test('a ticket compares what was chosen with what is subscribed and is closed with a reason', async ({ page }) => {
  const calls = await mockTickets(page)
  await page.goto('/financial-tickets')
  await page.getByRole('button', { name: 'Abrir ticket de Lucía Vargas Rojas' }).click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByRole('heading', { name: 'Plan distinto al elegido' })).toBeVisible()
  await expect(sheet).toContainText('Está suscrito a un plan que no eligió: Beca Desafío.')
  await expect(sheet).toContainText('No tiene ninguna plantilla de: Sin beca y Carnet universitario.')
  await expect(sheet).toContainText('Sin beca: 1.650 Bs × 5 cuotas')
  await expect(sheet).toContainText('«MED Beca DESAFIO» cobra Beca Desafío: 1.320 Bs × 5 cuotas')
  await expect(sheet.getByRole('link', { name: 'Ver ficha de Lucía Vargas Rojas' })).toHaveAttribute('href', '/students/101')
  await expect(sheet.getByRole('link', { name: 'Ver solicitud' })).toHaveAttribute('href', '/reenrollment?request=12')
  await reviewShots(page, 'ticket-detail')

  await sheet.getByRole('button', { name: 'Tomar' }).click()
  await expect.poll(() => calls.find((call) => call.method === 'PUT')?.body).toEqual({ user_id: 1, expected_user_id: null })

  const close = sheet.getByRole('button', { name: 'Cerrar ticket' })
  await expect(close).toBeDisabled()
  await expect(sheet.getByRole('note')).toContainText('se envía a Registro')
  await sheet.getByLabel('Motivo').fill('abc')
  await expect(close).toBeDisabled()
  await sheet.getByLabel('Motivo').fill('Finanzas confirmó la suscripción correcta')
  await close.click()
  await expect.poll(() => calls.find((call) => call.method === 'POST')?.body).toEqual({ reason: 'Finanzas confirmó la suscripción correcta', seen: 'mark-1' })
  await expect(sheet).toContainText('Lo cerró Registro')
  await expect(sheet).toContainText('Finanzas confirmó la suscripción correcta')
  await reviewShots(page, 'ticket-resolved')
})

test('a payment without an enrollment links to the course, and ?ticket opens its detail', async ({ page }) => {
  await mockTickets(page)
  await page.goto('/financial-tickets?ticket=2')
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByRole('heading', { name: 'Pago sin inscripción' })).toBeVisible()
  await expect(sheet.getByRole('link', { name: 'Ver curso' })).toHaveAttribute('href', '/intensive-courses?course=7')
  await expect(sheet.getByRole('note')).toContainText('devolución')
  await page.keyboard.press('Escape')
  await expect(page).not.toHaveURL(/ticket=/)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
})

test('S28 closing a money ticket asks what happens to the payment, with no default, and shows it afterwards', async ({ page }) => {
  const calls = await mockTickets(page)
  await page.goto('/financial-tickets?ticket=2')
  const sheet = page.getByRole('dialog')
  const usable = sheet.getByRole('radio', { name: 'El estudiante puede usar este pago para inscribirse' })
  const refused = sheet.getByRole('radio', { name: 'El pago ya no sirve para inscribirse, por ejemplo porque se devolvió' })
  // the sheet opens on «Cargando ticket…»; on a busy machine the detail can take longer than one assertion waits
  await expect(usable).toBeVisible({ timeout: 20_000 })
  await expect(usable).not.toBeChecked()
  await expect(refused).not.toBeChecked()
  await expect(refused).toHaveAccessibleDescription('El estudiante no podrá inscribirse con este pago. Si paga de nuevo, se abre otro ticket.')
  const close = sheet.getByRole('button', { name: 'Cerrar ticket' })
  await sheet.getByLabel('Motivo').fill('Finanzas devolvió el dinero')
  await expect(close).toBeDisabled()
  await expect(close).toHaveAccessibleDescription('Elige qué pasa con el pago.')
  // by keyboard: the group is one stop and the arrows move between the two options
  await usable.focus()
  await page.keyboard.press('ArrowDown')
  await expect(refused).toBeChecked()
  await reviewShots(page, 'ticket-money-choice')
  await close.click()
  await expect.poll(() => calls.find((call) => call.method === 'POST')?.body).toEqual({ reason: 'Finanzas devolvió el dinero', payment: 'not_usable', seen: 'mark-1' })
  await expect(sheet).toContainText('El pago ya no sirve para inscribirse')
  await expect(sheet.getByRole('radio')).toHaveCount(0)
  await reviewShots(page, 'ticket-money-resolved')
})

test('S28 a plan ticket asks nothing about the payment', async ({ page }) => {
  await mockTickets(page)
  await page.goto('/financial-tickets?ticket=1')
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByRole('button', { name: 'Cerrar ticket' })).toBeVisible()
  await expect(sheet.getByRole('radio')).toHaveCount(0)
})

test('S34 Registro corrects what it decided, reads the consequence, sees the history and the refusal', async ({ page }) => {
  await mockTickets(page)
  let body: unknown = null
  let refuse = true
  const closed = {
    ...ticket(2, 'pago_sin_inscripcion', 'Carlos Flores Rivero', { type: 'intensivo', id: null, course_id: 7 }, {
      status: 'resuelto', resolved_via: 'registro', resolved_at: '2027-01-15T10:00:00', payment: 'not_usable',
    }),
    expected: [], assigned: [], payment_period: null, reason: 'Se devolvió el dinero', resolved_by: staff[0], history: [] as unknown[], correctable: true,
  }
  await page.route('**/api/admin/financial-tickets/2', (route) => route.fulfill({ json: closed }))
  const detail = 'Una inscripción ya usó ese pago: no se puede marcar como no utilizable'
  await page.route('**/api/admin/financial-tickets/2/correct', async (route) => {
    body = route.request().postDataJSON()
    if (refuse) return route.fulfill({ status: 409, json: { detail } })
    Object.assign(closed, {
      payment: 'usable', reason: 'No se devolvió', resolved_at: '2027-01-16T10:00:00',
      history: [{ payment: 'not_usable', reason: 'Se devolvió el dinero', by: staff[0], at: '2027-01-15T10:00:00' }],
    })
    await route.fulfill({ json: closed })
  })
  await page.goto('/financial-tickets?ticket=2')
  const sheet = page.getByRole('dialog')
  await sheet.getByRole('button', { name: 'Corregir resultado' }).click()
  await expect(sheet.getByText('Cambiar a: «El pago quedó disponible para inscribirse»')).toBeVisible()
  await sheet.getByLabel('Motivo de la corrección').fill('No se devolvió')
  await sheet.getByRole('button', { name: 'Corregir resultado' }).click()
  const confirm = page.getByRole('alertdialog')
  await expect(confirm).toContainText('Puede inscribirse con él sin pagar de nuevo.')
  await reviewShots(page, 'ticket-correct-confirm', { show: confirm.getByRole('button', { name: 'Cancelar' }) })
  await confirm.getByRole('button', { name: 'Corregir resultado' }).click()
  await expect(sheet.getByRole('alert').filter({ hasText: detail })).toBeVisible()
  expect(body).toEqual({ reason: 'No se devolvió', payment: 'usable' })
  refuse = false
  await sheet.getByRole('button', { name: 'Corregir resultado' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Corregir resultado' }).click()
  const history = sheet.getByRole('list', { name: 'Decisiones anteriores' })
  await expect(history).toContainText('El pago ya no sirve para inscribirse')
  await expect(history).toContainText('Se devolvió el dinero')
  await expect(history).toContainText('E2E Admin')
  await expect(sheet.getByText('El pago quedó disponible para inscribirse').first()).toBeVisible()
  await reviewShots(page, 'ticket-history', { show: history })
})

test('S34 a ticket whose payment was used cannot be corrected', async ({ page }) => {
  await mockTickets(page)
  await page.route('**/api/admin/financial-tickets/2', (route) => route.fulfill({ json: {
    ...ticket(2, 'pago_sin_inscripcion', 'Carlos Flores Rivero', { type: 'intensivo', id: null, course_id: 7 }, { status: 'resuelto', resolved_via: 'registro', resolved_at: '2027-01-15T10:00:00', payment: 'usable' }),
    expected: [], assigned: [], payment_period: null, reason: 'Se puede usar', resolved_by: staff[0], history: [], correctable: false,
  } }))
  await page.goto('/financial-tickets?ticket=2')
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByText('El pago quedó disponible para inscribirse')).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Corregir resultado' })).toHaveCount(0)
})

// S45, S48: the expired term Registro decides, and the warning before a refusal that annuls.

async function openExpiredTerm(page: Page) {
  const expired = ticket(1, 'plazo_vencido', 'Lucía Vargas Rojas', { type: 'rematricula', id: 12 })
  const bodies: unknown[] = []
  await mockTickets(page)
  const detail = {
    ...expired, expected: [], assigned: [], payment_period: null, reason: null, resolved_by: null, history: [], correctable: false,
    decision: null, extended_until: null, not_usable_annuls: true,
    payments: [{ plantilla: 'MED CARNET', installment: 1, amount: 250, paid_on: '2026-12-10' }], seen: 'mark-1',
    term: {
      last_day: '2026-12-13', money: true, reclassified: [] as string[],
      paid: [{ plantilla: 'MED CARNET', installment: 1, amount: 250, paid_on: '2026-12-10' }],
      missing: [{ label: 'Cuota 1 del plan Beca Fundador', amount: 825 }],
      decisions: [{
        id: 9, kind: 'plan_distinto', resolved_via: 'registro', decision: null, extended_until: null, payment: null,
        reason: 'Finanzas confirmó', resolved_at: '2026-12-11T14:00:00', resolved_by: staff[0],
      }],
    },
  }
  await page.route((url) => url.pathname.startsWith('/api/admin/financial-tickets/1'), async (route) => {
    if (route.request().method() === 'POST') bodies.push(route.request().postDataJSON())
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(detail) })
  })
  await page.goto('/financial-tickets')
  await page.getByRole('button', { name: 'Abrir ticket de Lucía Vargas Rojas' }).click()
  return { sheet: page.getByRole('dialog'), bodies }
}

test('an expired term offers two options without default and gives more time until a day', async ({ page }) => {
  const { sheet, bodies } = await openExpiredTerm(page)
  await expect(sheet.getByRole('heading', { name: 'Plazo vencido con pago o ticket' })).toBeVisible()
  await expect(sheet).toContainText('El plazo terminó el 13/12/2026.')
  await expect(sheet).toContainText('«MED CARNET»: 250 Bs el 10/12/2026')
  await expect(sheet).toContainText('Cuota 1 del plan Beca Fundador: 825 Bs')
  await expect(sheet).toContainText('Finanzas confirmó')
  const options = sheet.getByRole('group', { name: 'Qué decides' })
  const release = options.getByRole('radio', { name: 'Liberar el lugar' })
  const extend = options.getByRole('radio', { name: 'Dar más plazo' })
  await expect(release).not.toBeChecked()
  await expect(extend).not.toBeChecked()
  await sheet.getByLabel('Motivo').fill('Visto con Finanzas')
  const close = sheet.getByRole('button', { name: 'Cerrar ticket' })
  await expect(close).toBeDisabled()
  await extend.check()
  await expect(sheet.getByRole('group', { name: 'Qué pasa con el pago' })).toHaveCount(0)
  await expect(close).toBeDisabled()
  const day = (await sheet.getByLabel('Último día para pagar').getAttribute('max'))!
  await sheet.getByLabel('Último día para pagar').fill(day)
  await reviewShots(page, 'ticket-expired-term')
  await close.click()
  await expect.poll(() => bodies[0]).toEqual({ reason: 'Visto con Finanzas', decision: 'extend', last_day: day })
})

test('releasing asks what happens to the money and says first that it annuls', async ({ page }) => {
  const { sheet, bodies } = await openExpiredTerm(page)
  await sheet.getByRole('radio', { name: 'Liberar el lugar' }).check()
  await sheet.getByLabel('Motivo').fill('Visto con Finanzas')
  const close = sheet.getByRole('button', { name: 'Cerrar ticket' })
  await expect(close).toBeDisabled()
  await sheet.getByRole('radio', { name: 'El pago ya no sirve para inscribirse, por ejemplo porque se devolvió' }).check()
  await expect(sheet.getByRole('alert')).toContainText('se anula su solicitud')
  await close.click()
  await expect.poll(() => bodies[0]).toEqual({ reason: 'Visto con Finanzas', decision: 'release', payment: 'not_usable', seen: 'mark-1' })
})

test('S49 other payments than the ones shown: the sheet lists them and asks again about the money', async ({ page }) => {
  await mockTickets(page)
  const changed = 'Los pagos de este ticket cambiaron desde que lo abriste: están listados arriba, revísalos y decide de nuevo'
  const before = {
    ...ticket(2, 'pago_sin_inscripcion', 'Carlos Flores Rivero', { type: 'rematricula', id: 12 }),
    expected: [], assigned: [], payment_period: null, reason: null, resolved_by: null, history: [], correctable: false,
    decision: null, extended_until: null, not_usable_annuls: false, term: null,
    payments: [{ plantilla: 'MED CARNET', installment: 1, amount: 250, paid_on: '2026-12-10' }], seen: 'mark-1',
  }
  const after = { ...before, seen: 'mark-2', payments: [...before.payments, { plantilla: 'MED Beca Fundador', installment: 1, amount: 825, paid_on: '2026-12-15' }] }
  let current = before
  const bodies: { seen?: string }[] = []
  await page.route((url) => url.pathname.startsWith('/api/admin/financial-tickets/2'), async (route) => {
    if (route.request().method() !== 'POST') return route.fulfill({ json: current })
    bodies.push(route.request().postDataJSON())
    current = after
    return bodies.length === 1
      ? route.fulfill({ status: 409, json: { detail: changed, ticket: after } })
      : route.fulfill({ json: after })
  })
  await page.goto('/financial-tickets?ticket=2')
  const sheet = page.getByRole('dialog')
  await expect(sheet).toContainText('«MED CARNET»: 250 Bs el 10/12/2026')
  const refused = sheet.getByRole('radio', { name: 'El pago ya no sirve para inscribirse, por ejemplo porque se devolvió' })
  const close = sheet.getByRole('button', { name: 'Cerrar ticket' })
  await sheet.getByLabel('Motivo').fill('Finanzas devolvió el dinero')
  await refused.check()
  await close.click()

  await expect(sheet.getByRole('alert').filter({ hasText: changed })).toBeVisible()
  await expect(sheet).toContainText('«MED Beca Fundador»: 825 Bs el 15/12/2026')
  await expect(refused).not.toBeChecked()
  await expect(close).toBeDisabled()
  await expect(sheet.getByLabel('Motivo')).toHaveValue('Finanzas devolvió el dinero')
  await reviewShots(page, 'ticket-payments-changed')
  await refused.check()
  await close.click()
  await expect.poll(() => bodies.map((body) => body.seen)).toEqual(['mark-1', 'mark-2'])
})

test('S51 the last day Registro can give is at most 60 days away', async ({ page }) => {
  const { sheet, bodies } = await openExpiredTerm(page)
  await sheet.getByRole('radio', { name: 'Dar más plazo' }).check()
  await sheet.getByLabel('Motivo').fill('Visto con Finanzas')
  const day = sheet.getByLabel('Último día para pagar')
  await expect(day).toHaveAttribute('max', /^\d{4}-\d{2}-\d{2}$/)
  await day.fill('2099-12-20')
  const close = sheet.getByRole('button', { name: 'Cerrar ticket' })
  await expect(close).toBeDisabled()
  await expect(close).toHaveAccessibleDescription('Puedes dar plazo hasta 60 días desde hoy.')
  expect(bodies).toEqual([])
})

test('S52 the board is the default: three columns of cards, with the table and its status filter one switch away', async ({ page }) => {
  const calls = await mockTickets(page, { view: 'board' })
  await page.goto('/financial-tickets')
  await expect(column(page, 'Por atender').getByRole('article')).toHaveCount(2)
  await expect(column(page, 'En atención').getByRole('article')).toHaveCount(1)
  await expect(column(page, 'Resuelto')).toContainText('Sin tickets')
  const card = page.getByRole('article', { name: 'Ticket 3 de Marta Ríos Cruz' })
  for (const text of ['7000003', 'Curso no abierto', 'Curso intensivo VER/2027', 'Rosa Registro', 'Hoy']) await expect(card).toContainText(text)
  const asked = calls.filter((call) => call.search.get('page_size') === '30').map((call) => `${call.search.get('status')}:${call.search.get('assignee')}`)
  expect([...new Set(asked)].sort()).toEqual(['abierto:any', 'abierto:none', 'resuelto:null'])
  await expect(page.getByRole('combobox', { name: 'Estado' })).toHaveCount(0)
  expect(await pageOverflow(page)).toBeLessThanOrEqual(1)

  await openFilters(page)
  await page.getByRole('combobox', { name: 'Responsable' }).click()
  await page.getByRole('option', { name: 'Mis tickets' }).click()
  await expect(column(page, 'Por atender')).toContainText('Sin tickets')
  await expect(column(page, 'En atención')).toContainText('Sin tickets')

  await page.getByRole('button', { name: 'Tabla' }).click()
  await expect(page.getByRole('combobox', { name: 'Estado' })).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('financial-tickets-view'))).toBe('table')
  await page.getByRole('button', { name: 'Tablero' }).click()
  // a resolved counter has no column to filter: it shows the table, without changing the remembered view
  await page.getByRole('list', { name: 'Contadores de tickets' }).getByRole('button', { name: /^Resueltos/ }).click()
  await expect(page.getByRole('combobox', { name: 'Estado' })).toContainText('Resueltos')
  expect(await page.evaluate(() => localStorage.getItem('financial-tickets-view'))).toBe('board')
})

test('S52 the keyboard takes, frees and opens to close; a resolved ticket does not come back', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Keyboard drag on the desktop layout')
  const calls = await mockTickets(page, { view: 'board' })
  await page.goto('/financial-tickets')
  const writes = () => calls.filter((call) => call.method !== 'GET')

  await moveWithKeyboard(page, 'Mover el ticket 1 de Lucía Vargas Rojas', 'En atención', 'ArrowRight')
  await expect(column(page, 'En atención').getByRole('article', { name: 'Ticket 1 de Lucía Vargas Rojas' })).toBeVisible()
  await expect(column(page, 'Por atender').getByRole('article')).toHaveCount(1)
  expect(writes().at(-1)?.body).toEqual({ user_id: 1, expected_user_id: null })

  await moveWithKeyboard(page, 'Mover el ticket 1 de Lucía Vargas Rojas', 'Por atender', 'ArrowLeft')
  await expect(column(page, 'Por atender').getByRole('article')).toHaveCount(2)
  expect(writes().at(-1)?.body).toEqual({ user_id: null })

  await moveWithKeyboard(page, 'Mover el ticket 1 de Lucía Vargas Rojas', 'Resuelto', 'ArrowRight')
  const sheet = sheetOf(page)
  await expect(sheet.getByRole('button', { name: 'Cerrar ticket' })).toBeDisabled()
  expect(writes()).toHaveLength(2)
  await sheet.getByLabel('Motivo').fill('Finanzas confirmó la suscripción')
  await sheet.getByRole('button', { name: 'Cerrar ticket' }).click()
  await expect(sheet).toContainText('Lo cerró Registro')
  await page.keyboard.press('Escape')
  await expect(column(page, 'Resuelto').getByRole('article', { name: 'Ticket 1 de Lucía Vargas Rojas' })).toBeVisible()

  await moveWithKeyboard(page, 'Mover el ticket 1 de Lucía Vargas Rojas', 'Por atender', 'ArrowLeft')
  await expect(page.getByRole('status').filter({ hasText: 'ya está resuelto' })).toBeAttached()
  expect(writes()).toHaveLength(3)
})

test('S52 «Tomar» on the card, a 409 that leaves it in place, and «Ver más»', async ({ page }) => {
  const calls = await mockTickets(page, { view: 'board', extra: 40 })
  await page.route('**/api/admin/financial-tickets/2/assignee', (route) => route.fulfill({ status: 409, json: { detail: 'Otra persona cambió este ticket' } }))
  await page.goto('/financial-tickets')
  const free = column(page, 'Por atender')
  await expect(free.getByRole('article')).toHaveCount(30)
  await free.getByRole('button', { name: /^Ver más/ }).click()
  await expect(free.getByRole('article')).toHaveCount(42)

  await page.getByRole('button', { name: 'Tomar el ticket 2 de Carlos Flores Rivero' }).click()
  await expect(page.getByText('Otra persona cambió este ticket')).toBeVisible()
  await expect(free.getByRole('article', { name: 'Ticket 2 de Carlos Flores Rivero' })).toBeVisible()
  await page.getByRole('button', { name: 'Tomar el ticket 1 de Lucía Vargas Rojas' }).click()
  await expect(column(page, 'En atención').getByRole('article', { name: 'Ticket 1 de Lucía Vargas Rojas' })).toBeVisible()
  expect(calls.filter((call) => call.method === 'PUT').at(-1)?.body).toEqual({ user_id: 1, expected_user_id: null })
})

test('S52 the mouse takes a ticket and opens it to close', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Mouse drag on the desktop layout')
  const calls = await mockTickets(page, { view: 'board' })
  await page.goto('/financial-tickets')
  const writes = () => calls.filter((call) => call.method !== 'GET')
  await expect(column(page, 'Por atender').getByRole('article')).toHaveCount(2)

  await moveWithMouse(page, 'Mover el ticket 1 de Lucía Vargas Rojas', 'En atención')
  await expect(column(page, 'En atención').getByRole('article', { name: 'Ticket 1 de Lucía Vargas Rojas' })).toBeVisible()
  expect(writes().map((call) => call.body)).toEqual([{ user_id: 1, expected_user_id: null }])

  await moveWithMouse(page, 'Mover el ticket 1 de Lucía Vargas Rojas', 'Resuelto')
  await expect(sheetOf(page).getByRole('button', { name: 'Cerrar ticket' })).toBeDisabled()
  expect(writes()).toHaveLength(1)
})

test('on a phone the filters fold behind one button and the board is in view', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile-chromium', 'Phone layout')
  await mockTickets(page)
  await page.goto('/financial-tickets')
  const toggle = page.getByRole('button', { name: /^Filtros/ })
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByLabel('Estudiante', { exact: true })).toBeHidden()
  await toggle.click()
  await page.getByLabel('Estudiante', { exact: true }).fill('Luc')
  await toggle.click()
  await expect(toggle).toHaveText('Filtros (1)')
  await expect(page.getByLabel('Estudiante', { exact: true })).toBeHidden()
})

test('a lapsed document ticket names the document, links to its review and closes with a reason only', async ({ page }) => {
  const calls = await mockTickets(page, { view: 'table' })
  await page.route((url) => url.pathname === '/api/admin/financial-tickets/1', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({
      ...makeTickets()[0], kind: 'documento_vencido', expected: [], assigned: [], payment_period: { year: 2027, period: 1 },
      reason: null, resolved_by: null, history: [], correctable: false, not_usable_annuls: false, term: null, payments: [], seen: 'mark-1',
      lapsed: { label: 'Cédula de identidad', expires_on: '2026-12-12', student_id: 101, status: 'vencido', submission_id: 31 },
    }),
  }))
  await page.goto('/financial-tickets?ticket=1')
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByRole('heading', { name: 'Documento vencido con pago' })).toBeVisible()
  await expect(sheet).toContainText('Cédula de identidad · venció el 12/12/2026')
  await expect(sheet.getByRole('link', { name: 'Ver la revisión de documentos' })).toHaveAttribute('href', '/migration-documents?status=vencido&search=7000001&submission=31')
  await expect(sheet).toContainText('no libera su lugar ni decide sobre su dinero')
  await expect(sheet.getByRole('radio')).toHaveCount(0)
  await reviewShots(page, 'ticket-lapsed-document')
  await sheet.getByLabel('Motivo').fill('Hablamos con ella')
  await sheet.getByRole('button', { name: 'Cerrar ticket' }).click()
  await expect.poll(() => calls.find((call) => call.path.endsWith('/1/resolve'))?.body).toEqual({ reason: 'Hablamos con ella' })
})

test('C22 freeing on the board a ticket somebody else had says who had it', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Keyboard drag on the desktop layout')
  await mockTickets(page, { view: 'board' })
  await page.goto('/financial-tickets')

  await moveWithKeyboard(page, 'Mover el ticket 3 de Marta Ríos Cruz', 'Por atender', 'ArrowLeft')

  await expect(column(page, 'Por atender').getByRole('article', { name: 'Ticket 3 de Marta Ríos Cruz' })).toBeVisible()
  await expect(page.getByText(/Antes estaba a cargo de Rosa Registro; quedó sin responsable/).first()).toBeVisible()
})
