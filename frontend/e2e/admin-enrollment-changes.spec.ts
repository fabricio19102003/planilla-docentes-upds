import { expect, test, type Page } from '@playwright/test'

import { authenticateAdmin } from './support/admin'
import { column, moveWithKeyboard, moveWithMouse, pageOverflow, sheetOf } from './support/board'
import { reviewShots } from './support/shots'

// enrollment-changes C8-C13: Registro resolves the changes of completed re-enrollments.

test.describe.configure({ timeout: 90_000 })

const staff = [{ id: 1, full_name: 'E2E Admin' }, { id: 2, full_name: 'Rosa Registro' }]
const windows = [{
  id: 1, term_code: 'I/2027', starts_on: '2027-01-05', ends_on: '2027-01-30', is_open: true, seat_days: 3, payment_days: 5,
  requests: { pendiente: 0, observada: 0, realizada: 2, anulada: 0 }, payment_config: { year: 2027, period: 1 },
  group_changes_until: '2027-02-15', withdrawals_until: null,
}]
const subjects = [{ code: 'FUN 0400', name: 'Fisiología II' }, { code: 'INF 0410', name: 'Informática II' }, { code: 'LIN 0130', name: 'Lingüística' }]
const groupChange = (over: Record<string, unknown> = {}) => ({
  id: 7, kind: 'cambio_grupo', status: 'pendiente', reason: 'Empecé a trabajar por las mañanas.', created_at: '2027-02-01T14:00:00', created_by_staff: false,
  before: { main_group: { id: 11, code: 'M-01', shift: 'M' } }, after: { main_group: { id: 21, code: 'T-01', shift: 'T' } },
  amounts: null, resolution_reason: null, resolved_at: null, under_review: false, applied_amount: null,
  request_id: 41, student: { id: 9, full_name: 'Valeria Mamani Quispe', document_number: '7654321' }, assignee: null as unknown, ...over,
})
const withdrawal = (over: Record<string, unknown> = {}) => groupChange({
  id: 8, kind: 'retiro_materia', reason: 'No puede cursar Lingüística.', created_by_staff: true,
  before: { subjects }, after: { subjects: subjects.slice(0, 2) }, amounts: { before: 9450, after: 8250, paid: 1890 },
  request_id: 42, student: { id: 10, full_name: 'Carlos Flores Rivero', document_number: '7000002' }, ...over,
})

const requestDetail = (changes: unknown[]) => ({
  id: 41, window_id: 1, term_code: 'I/2027', target_semester: 4, status: 'realizada', main_group: { id: 11, code: 'M-01', shift: 'M' },
  unscheduled_count: 0, items: [], observation_reason: null, observation_label: null, observation_message: null,
  snapshot: {
    scholarship: { category: 'sin_beca', label: 'Sin beca', average: 72, cuota: 1650, cuotas: 5, total: 8250, never_failed: false },
    recursado_fee: { per_subject: 300, subjects: 0, charged_subjects: 0, total: 0 }, regular: [], recursado: [], pending: [],
  },
  submitted_at: '2027-01-10T14:00:00', handled_at: '2027-01-14T10:00:00',
  student: {
    id: 9, document_number: '7654321', document_type: 'CI', first_names: 'Valeria', last_names: 'Mamani Quispe', full_name: 'Valeria Mamani Quispe',
    phone: '70012345', personal_email: 'valeria@example.com', academic_email: null, is_foreign: false,
  },
  history: [], migration: { applies: false, regularizado: null, missing: [], expired: [], documents: [] }, document: null, open_financial_ticket: null,
  payment: { status: 'al_dia', reasons: [], manual_review: [], last_import_at: null }, assignee: null, changes,
})

const options = {
  main: {
    current: { id: 11, code: 'M-01', shift: 'M' },
    groups: [{ id: 21, code: 'T-01', shift: 'T', places: 4, clashes: [] }, { id: 31, code: 'N-01', shift: 'N', places: 0, clashes: [] }],
  },
  items: [], withdrawable: subjects.map((subject) => ({ ...subject, kind: 'regular' })),
}

interface Calls { method: string; path: string; search: URLSearchParams; body: Record<string, unknown> | null }

interface MockOptions {
  view?: 'board' | 'table'
  refuse?: { status: number; detail: string }
  blocks?: string[]
  requestChanges?: unknown[]
}

async function mock(page: Page, { view = 'board', refuse, blocks = [], requestChanges = [] }: MockOptions = {}) {
  const calls: Calls[] = []
  const changes = [groupChange(), withdrawal({ assignee: staff[1] })]
  const events: Record<number, unknown[]> = {
    7: [{ id: 1, kind: 'created', actor_name: 'Valeria Mamani Quispe', message: 'Empecé a trabajar por las mañanas.', details: null, created_at: '2027-02-01T14:00:00' }],
    8: [{ id: 2, kind: 'created', actor_name: 'Rosa Registro', message: 'No puede cursar Lingüística.', details: null, created_at: '2027-02-01T15:00:00' }],
  }
  if (view === 'table') await page.addInitScript(() => window.localStorage.setItem('reenrollment-changes-view', 'table'))
  await authenticateAdmin(page)
  await page.route((url) => url.pathname.startsWith('/api/admin/reenrollment') || url.pathname.startsWith('/api/migration-documents'), async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()
    const body = method === 'GET' ? null : request.postDataJSON() as Record<string, unknown>
    calls.push({ method, path: url.pathname, search: url.searchParams, body })
    const json = (data: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) })
    const path = url.pathname.replace('/api/admin/reenrollment', '')
    if (path === '/changes/pending-count') return json({ count: changes.filter((change) => change.status === 'pendiente').length })
    if (path === '/changes/options') return json(options)
    if (path === '/changes' && method === 'POST') {
      if (!refuse) return json(groupChange({ id: 12 }), 201)
      // Somebody else asked meanwhile: the next read of the request shows that pending change.
      requestChanges.push(groupChange())
      return json({ detail: refuse.detail }, refuse.status)
    }
    if (path === '/changes') {
      const status = url.searchParams.get('status')
      const kind = url.searchParams.get('kind')
      const items = changes.filter((change) => (!status || change.status === status) && (!kind || change.kind === kind))
      return json({ items, total: items.length, page: 1, page_size: Number(url.searchParams.get('page_size') ?? 25) })
    }
    const one = /^\/changes\/(\d+)(?:\/(complete|reject|assignee|notes))?$/.exec(path)
    if (one) {
      const change = changes.find((item) => item.id === Number(one[1]))!
      if (one[2] && refuse) return json({ detail: refuse.detail }, refuse.status)
      if (one[2] === 'complete') Object.assign(change, { status: 'realizado', resolved_at: '2027-02-02T10:00:00' })
      if (one[2] === 'reject') Object.assign(change, { status: 'rechazado', resolved_at: '2027-02-02T10:00:00', resolution_reason: body?.reason })
      if (one[2] === 'assignee') change.assignee = staff.find((member) => member.id === body?.user_id) ?? null
      if (one[2] === 'notes') events[change.id].push({ id: 9, kind: 'note', actor_name: 'E2E Admin', message: body?.message, details: null, created_at: '2027-02-02T11:00:00' })
      return json({ ...change, events: events[change.id], blocks })
    }
    const mocks: Record<string, unknown> = {
      '/windows': windows,
      '/windows/1': windows[0],
      '/windows/1/groups': [],
      '/windows/1/metrics': {
        window_id: 1, term_code: 'I/2027', total: 0, by_status: { pendiente: 0, observada: 0, realizada: 2, anulada: 0 },
        pending_by_payment: { al_dia: 0, no_al_dia: 0, sin_configurar: 0 }, pending_unassigned: 0, open_by_assignee: [], completed_per_day: [],
        median_hours_to_handle: null, by_semester: [],
      },
      '/staff': staff,
      '/leaderboard': { period: 'week', window_id: null, rows: [] },
      '/requests': { window: windows[0], items: [], total: 0, page: 1, page_size: 25 },
      '/requests/41': requestDetail(requestChanges),
      '/requests/41/groups': { target_semester: 4, main_group_id: 11, groups: [{ id: 11, code: 'M-01', shift: 'M', semester: 4, capacity: 40, taken: 30, free: 10, is_full: false }] },
      '/requests/41/events': [],
    }
    if (url.pathname.startsWith('/api/migration-documents')) return json([])
    if (method === 'PUT' && path === '/windows/1') return json(windows[0])
    return path in mocks ? json(mocks[path]) : json({ detail: `Unmocked ${path}` }, 404)
  })
  return calls
}

const posted = (calls: Calls[], suffix: string) => calls.filter((call) => call.method !== 'GET' && call.path.endsWith(suffix))
const card = (page: Page, id: number, name: string) => page.getByRole('article', { name: `Cambio ${id} de ${name}` })
const tab = (page: Page) => page.getByRole('tab', { name: /^Cambios/ })

async function openTab(page: Page) {
  await page.goto('/reenrollment')
  await tab(page).click()
}

async function openChange(page: Page, id: number, name: string) {
  await openTab(page)
  await card(page, id, name).getByRole('button', { name: new RegExp(`^#${id}`) }).click()
  const sheet = sheetOf(page)
  await expect(sheet.getByRole('heading', { name })).toBeVisible()
  return sheet
}

test('C11 the «Cambios» tab counts the pending ones and each card says the kind and from what to what', async ({ page }) => {
  const calls = await mock(page)
  await openTab(page)
  await expect(tab(page)).toContainText('2')
  const group = card(page, 7, 'Valeria Mamani Quispe')
  await expect(group).toContainText('Cambio de grupo')
  await expect(group).toContainText('Grupo principal: M-01 → T-01')
  const left = card(page, 8, 'Carlos Flores Rivero')
  await expect(left).toContainText('Retiro de materia')
  await expect(left).toContainText('Retira Lingüística (LIN 0130)')
  await expect(left).toContainText('Rosa Registro')
  await expect(column(page, 'Pendiente')).toContainText('2')
  await expect(column(page, 'Cancelado')).toHaveCount(0)
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
  // Four tabs do not fit on a phone: the strip stays inside the screen and scrolls sideways.
  const strip = page.getByRole('tablist').first()
  const box = (await strip.boundingBox())!
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width)
  await expect(strip).toHaveCSS('overflow-x', 'auto')
  await reviewShots(page, 'staff-tabs')
  await reviewShots(page, 'staff-board', { show: group })

  await group.getByRole('button', { name: 'Tomar el cambio 7 de Valeria Mamani Quispe' }).click()
  await expect.poll(() => posted(calls, '/7/assignee').map((call) => call.body)).toEqual([{ user_id: 1 }])
})

test('C8 the sheet shows before and after and completes only after confirming it was done in the old SAADS', async ({ page }) => {
  const calls = await mock(page)
  const sheet = await openChange(page, 7, 'Valeria Mamani Quispe')
  await expect(sheet.getByRole('group', { name: 'Antes' })).toContainText('M-01')
  await expect(sheet.getByRole('group', { name: 'Después' })).toContainText('T-01')
  await expect(sheet).toContainText('Lo pidió el estudiante')
  await expect(sheet.getByRole('list', { name: 'Historial' })).toContainText('Valeria Mamani Quispe · Creó el cambio')
  await reviewShots(page, 'staff-sheet-group')
  await sheet.getByLabel('Nota interna').fill('Llamó por teléfono.')
  await sheet.getByRole('button', { name: 'Agregar nota' }).click()
  await expect(sheet.getByRole('list', { name: 'Historial' })).toContainText('Llamó por teléfono.')

  await sheet.getByRole('button', { name: 'Marcar como realizado' }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText('SAADS antiguo')
  const confirm = dialog.getByRole('button', { name: 'Marcar como realizado' })
  await expect(confirm).toBeDisabled()
  await dialog.getByRole('checkbox', { name: 'Ya hice este cambio en el SAADS antiguo' }).click()
  await reviewShots(page, 'staff-complete-confirm')
  expect(posted(calls, '/complete')).toHaveLength(0)
  await confirm.click()
  await expect.poll(() => posted(calls, '/complete').map((call) => call.body)).toEqual([{ saads_done: true }])
  await expect(sheet.getByRole('button', { name: 'Marcar como realizado' })).toHaveCount(0)
  await expect(sheet).toContainText('Realizado')
})

test('C11 a drop on Realizado or Rechazado only opens the sheet', async ({ page }, testInfo) => {
  const calls = await mock(page)
  await openTab(page)
  const handle = 'Mover el cambio 7 de Valeria Mamani Quispe'
  await moveWithKeyboard(page, handle, 'Realizado', 'ArrowRight')
  await expect(sheetOf(page).getByRole('button', { name: 'Marcar como realizado' })).toBeVisible()
  expect(posted(calls, '/complete')).toHaveLength(0)
  await page.keyboard.press('Escape')
  await expect(sheetOf(page)).toHaveCount(0)

  if (testInfo.project.name === 'desktop-chromium') await moveWithMouse(page, handle, 'Rechazado')
  else {
    await card(page, 7, 'Valeria Mamani Quispe').getByRole('button', { name: /^#7/ }).click()
    await sheetOf(page).getByRole('button', { name: 'Rechazar', exact: true }).click()
  }
  const sheet = sheetOf(page)
  const send = sheet.getByRole('button', { name: 'Rechazar cambio' })
  await expect(send).toBeDisabled()
  expect(posted(calls, '/reject')).toHaveLength(0)
  await sheet.getByLabel('Motivo del rechazo').fill('El grupo T-01 ya no tiene laboratorio.')
  await reviewShots(page, 'staff-reject', { show: sheet.getByLabel('Motivo del rechazo') })
  await send.click()
  await expect.poll(() => posted(calls, '/reject').map((call) => call.body)).toEqual([{ reason: 'El grupo T-01 ya no tiene laboratorio.' }])
  await expect(sheet).toContainText('Rechazado')
})

test('C7/C8 a withdrawal shows the amounts, and what blocks it keeps it from completing', async ({ page }) => {
  await mock(page, { blocks: ['Primero cierra el ticket financiero del cambio anterior'] })
  const sheet = await openChange(page, 8, 'Carlos Flores Rivero')
  const amounts = sheet.getByRole('region', { name: 'Montos' })
  for (const text of ['9.450 Bs', '8.250 Bs', '1.890 Bs', 'Ajuste por cambio']) await expect(amounts).toContainText(text)
  await expect(sheet.getByRole('group', { name: 'Antes' })).toContainText('Se retira')
  await expect(sheet.getByRole('group', { name: 'Después' })).not.toContainText('Lingüística')
  await expect(sheet).toContainText('Lo creó Registro para el estudiante')
  await expect(sheet.getByRole('alert')).toContainText('Primero cierra el ticket financiero del cambio anterior')
  await expect(sheet.getByRole('button', { name: 'Marcar como realizado' })).toBeDisabled()
  await expect(sheet.getByRole('button', { name: 'Rechazar', exact: true })).toBeEnabled()
  await reviewShots(page, 'staff-sheet-withdrawal', { show: amounts })
})

test('a refusal shows the server text in the sheet and reads the change again', async ({ page }) => {
  const calls = await mock(page, { refuse: { status: 409, detail: 'El grupo T-01 ya no tiene cupos.' } })
  const sheet = await openChange(page, 7, 'Valeria Mamani Quispe')
  const reads = () => calls.filter((call) => call.method === 'GET' && call.path.endsWith('/changes/7')).length
  const before = reads()
  await sheet.getByRole('button', { name: 'Marcar como realizado' }).click()
  await page.getByRole('alertdialog').getByRole('checkbox').click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Marcar como realizado' }).click()
  await expect(sheet.getByRole('alert')).toHaveText('El grupo T-01 ya no tiene cupos.')
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await expect.poll(reads).toBeGreaterThan(before)
})

test('C11 the table view filters by kind', async ({ page }) => {
  const calls = await mock(page, { view: 'table' })
  await openTab(page)
  await expect(page.getByRole('button', { name: 'Abrir el cambio de Valeria Mamani Quispe' })).toBeVisible()
  await page.getByRole('combobox', { name: 'Tipo' }).click()
  await page.getByRole('option', { name: 'Retiro de materia' }).click()
  await expect(page.getByRole('button', { name: 'Abrir el cambio de Valeria Mamani Quispe' })).toHaveCount(0)
  expect(calls.some((call) => call.path.endsWith('/changes') && call.search.get('kind') === 'retiro_materia' && call.search.get('window_id') === '1')).toBe(true)
  await reviewShots(page, 'staff-table')
})

test('C9 the link ?change= opens the tab with that change', async ({ page }) => {
  await mock(page)
  await page.goto('/reenrollment?change=8')
  await expect(sheetOf(page).getByRole('heading', { name: 'Carlos Flores Rivero' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(sheetOf(page)).toHaveCount(0)
  await expect(page).toHaveURL(/\/reenrollment$/)
  await expect(tab(page)).toHaveAttribute('aria-selected', 'true')
})

test('C12 the sheet of a completed request creates a change instead of changing the group', async ({ page }) => {
  const rejected = groupChange({ id: 5, status: 'rechazado', resolution_reason: 'Sin cupos en ese momento.', resolved_at: '2027-01-20T10:00:00' })
  const calls = await mock(page, { requestChanges: [rejected] })
  await page.goto('/reenrollment?request=41')
  const sheet = sheetOf(page)
  await expect(sheet.getByRole('list', { name: 'Cambios de la solicitud' })).toContainText('Sin cupos en ese momento.')
  await expect(sheet.getByRole('list', { name: 'Grupos del semestre' })).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Cambiar grupo' })).toHaveCount(0)
  await sheet.getByRole('button', { name: 'Crear cambio' }).click()
  const form = sheet.getByRole('form', { name: 'Crear cambio' })
  await expect(form.getByRole('radio', { name: /N-01/ })).toBeDisabled()
  await expect(form.getByRole('radio', { name: /N-01 · Noche.*Lleno/ })).toBeVisible()
  const save = form.getByRole('button', { name: 'Guardar cambio' })
  await expect(save).toBeDisabled()
  await form.getByRole('radio', { name: /T-01/ }).check()
  await form.getByLabel('Motivo').fill('Lo pidió en ventanilla.')
  await reviewShots(page, 'staff-create-group', { show: save })
  await form.getByRole('button', { name: 'Retiro de materia' }).click()
  for (const name of [/Fisiología II/, /Informática II/, /Lingüística/]) await form.getByRole('checkbox', { name }).click()
  await expect(form).toContainText('No se pueden retirar todas las materias')
  await expect(save).toBeDisabled()
  for (const name of [/Fisiología II/, /Informática II/]) await form.getByRole('checkbox', { name }).click()
  await reviewShots(page, 'staff-create-withdrawal', { show: save })
  await save.click()
  await expect.poll(() => posted(calls, '/changes').map((call) => call.body)).toEqual([
    { request_id: 41, kind: 'retiro_materia', subject_codes: ['LIN 0130'], reason: 'Lo pidió en ventanilla.' },
  ])
})

test('C2 with a pending change no other can be created, and it opens from the request', async ({ page }) => {
  await mock(page, { requestChanges: [groupChange()] })
  await page.goto('/reenrollment?request=41')
  const sheet = sheetOf(page)
  await expect(sheet.getByRole('button', { name: 'Crear cambio' })).toBeDisabled()
  await expect(sheet.getByRole('button', { name: 'Crear cambio' })).toHaveAccessibleDescription(/pendiente/)
  await reviewShots(page, 'staff-request-changes', { show: sheet.getByRole('button', { name: 'Crear cambio' }) })
  await sheet.getByRole('button', { name: 'Abrir el cambio 7' }).click()
  await expect(sheet.getByRole('button', { name: 'Marcar como realizado' })).toBeVisible()
})

test('C4 the window saves the two last days, explained', async ({ page }) => {
  const calls = await mock(page)
  await page.goto('/reenrollment')
  await page.getByRole('button', { name: /Ventanas de rematrícula/ }).click()
  await page.getByRole('button', { name: 'Cambiar fechas' }).click()
  const group = page.getByLabel('Último día para pedir cambio de grupo')
  const withdraw = page.getByLabel('Último día para pedir retiro de materia')
  await expect(group).toHaveValue('2027-02-15')
  await expect(withdraw).toHaveValue('')
  await expect(group).toHaveAccessibleDescription(/sin fecha, no puede/)
  await group.fill('')
  await withdraw.fill('2027-02-20')
  await reviewShots(page, 'staff-window-dates', { show: withdraw })
  await page.getByRole('button', { name: 'Guardar' }).click()
  await expect.poll(() => posted(calls, '/windows/1').map((call) => [call.body?.group_changes_until, call.body?.withdrawals_until])).toEqual([[null, '2027-02-20']])
})

test('C10 an amount adjustment closes only with the choice of which amount applies', async ({ page }) => {
  const ticket = {
    id: 3, kind: 'ajuste_por_cambio', status: 'abierto', source: { type: 'rematricula', id: 42 }, term_code: 'I/2027',
    student: { id: 10, full_name: 'Carlos Flores Rivero', document_number: '7000002' }, assignee: null, opened_at: '2027-02-02T10:00:00',
    resolved_at: null as string | null, resolved_via: null as string | null, payment: null, decision: null, extended_until: null, amount: null as string | null,
  }
  const detail = () => ({
    ...ticket, expected: [], assigned: [], payment_period: null, reason: null, resolved_by: null, history: [], correctable: false,
    not_usable_annuls: false, term: null, payments: [], seen: 'mark', adjustment: { before: 9450, after: 8250, paid: 1890, change_id: 8 },
  })
  const bodies: unknown[] = []
  await mock(page)
  await page.route((url) => url.pathname.startsWith('/api/admin/financial-tickets'), async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname.endsWith('/resolve')) {
      const body = route.request().postDataJSON() as { amount: string }
      bodies.push(body)
      Object.assign(ticket, { status: 'resuelto', resolved_via: 'registro', resolved_at: '2027-02-03T10:00:00', amount: body.amount })
      return route.fulfill({ json: detail() })
    }
    if (url.pathname.endsWith('/3')) return route.fulfill({ json: detail() })
    const counters = { abierto: 1, resuelto: 0, sin_responsable: 1, abiertos_por_tipo: { ajuste_por_cambio: 1 } }
    const size = Number(url.searchParams.get('page_size') ?? 25)
    return route.fulfill({ json: { items: [ticket], total: 1, page: 1, page_size: size, counters } })
  })
  await page.goto('/financial-tickets?ticket=3')
  const sheet = sheetOf(page)
  await expect(sheet.getByRole('heading', { name: 'Ajuste por cambio' })).toBeVisible()
  const amounts = sheet.getByRole('region', { name: 'Montos del cambio' })
  for (const text of ['9.450 Bs', '8.250 Bs', '1.890 Bs']) await expect(amounts).toContainText(text)
  await expect(amounts.getByRole('link', { name: 'Ver el cambio' })).toHaveAttribute('href', '/reenrollment?change=8')
  const choices = sheet.getByRole('group', { name: 'Qué monto vale' }).getByRole('radio')
  await expect(choices).toHaveCount(2)
  for (const choice of await choices.all()) await expect(choice).not.toBeChecked()
  await sheet.getByLabel('Motivo').fill('Visto con Finanzas.')
  const close = sheet.getByRole('button', { name: 'Cerrar ticket' })
  await expect(close).toBeDisabled()
  await expect(close).toHaveAccessibleDescription('Elige qué monto vale.')
  await sheet.getByRole('radio', { name: 'Se mantiene el monto anterior' }).check()
  await reviewShots(page, 'staff-ticket-adjustment', { show: sheet.getByRole('group', { name: 'Qué monto vale' }) })
  await close.click()
  await expect.poll(() => bodies).toEqual([{ reason: 'Visto con Finanzas.', amount: 'anterior' }])
  await expect(sheet).toContainText('Se mantiene el monto anterior')
  await sheet.getByRole('link', { name: 'Ver el cambio' }).click()
  await expect(sheetOf(page).getByRole('heading', { name: 'Carlos Flores Rivero' })).toBeVisible()
})

test('a refused «Crear cambio» keeps the server text while the sheet shows what changed', async ({ page }) => {
  await mock(page, { refuse: { status: 409, detail: 'Ya hay un cambio pendiente para esta rematrícula' } })
  await page.goto('/reenrollment?request=41')
  const sheet = sheetOf(page)
  await sheet.getByRole('button', { name: 'Crear cambio' }).click()
  const form = sheet.getByRole('form', { name: 'Crear cambio' })
  await form.getByRole('radio', { name: /T-01/ }).check()
  await form.getByLabel('Motivo').fill('Lo pidió en ventanilla.')
  await form.getByRole('button', { name: 'Guardar cambio' }).click()
  await expect(sheet.getByRole('list', { name: 'Cambios de la solicitud' })).toContainText('Grupo principal: M-01 → T-01')
  await expect(sheet.getByRole('region', { name: 'Cambios' }).getByRole('alert')).toHaveText('Ya hay un cambio pendiente para esta rematrícula')
})

test('C22/C23 completing a withdrawal somebody else had says who, and that the retake is still paid', async ({ page }) => {
  await mock(page)
  // The mocked withdrawal is Rosa's; here the subject that leaves is also a failed one.
  await page.route('**/api/admin/reenrollment/changes/8', (route) => route.fulfill({
    json: {
      ...withdrawal({ assignee: staff[1], after: { subjects: subjects.slice(0, 2), still_paid: [subjects[2]] } }),
      events: [], blocks: [],
    },
  }))
  const sheet = await openChange(page, 8, 'Carlos Flores Rivero')
  await expect(sheet).toContainText('Se paga igual aunque no la curse este semestre: Lingüística (LIN 0130).')
  await reviewShots(page, 'staff-sheet-still-paid')
  await sheet.getByRole('button', { name: 'Marcar como realizado' }).click()
  const dialog = page.getByRole('alertdialog')
  await dialog.getByRole('checkbox', { name: 'Ya hice este cambio en el SAADS antiguo' }).click()
  await dialog.getByRole('button', { name: 'Marcar como realizado' }).click()
  await expect(page.getByText('Antes estaba a cargo de Rosa Registro; ahora está a tu cargo.')).toBeVisible()
})
