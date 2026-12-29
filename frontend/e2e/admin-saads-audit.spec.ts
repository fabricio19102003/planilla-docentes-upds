import { expect, test, type Page } from '@playwright/test'

import { authenticateAdmin } from './support/admin'
import { pageOverflow, sheetOf } from './support/board'
import { reviewShots } from './support/shots'

// saads-audit S1-S6 on today's re-enrollment (enrollment-changes C25).

test.describe.configure({ timeout: 90_000 })

const staff = [{ id: 1, full_name: 'E2E Admin' }, { id: 2, full_name: 'Rosa Registro' }]
const windows = [{
  id: 1, term_code: 'I/2027', starts_on: '2027-01-05', ends_on: '2027-01-30', is_open: true, seat_days: 3, payment_days: 5,
  requests: { pendiente: 2, observada: 0, realizada: 1, anulada: 0 }, payment_config: { year: 2027, period: 1 },
  group_changes_until: '2027-02-15', withdrawals_until: null,
}]
const subjects = [
  { code: 'FUN 0300', name: 'Fisiología I' }, { code: 'CIR 0300', name: 'Cirugía experimental y técnica quirúrgica' }, { code: 'LIN 0130', name: 'Inglés Técnico I' },
]
const letterGroups = {
  groups: [{
    group_id: 11, group_code: 'M-01', semester: 3, shift: 'M', default_letter: 'A',
    subjects: subjects.map((s, i) => ({ subject_code: s.code, saads_code: s.code.replace(' ', '-'), name: s.name, letter: i === 2 ? 'J' : 'A', source: i === 2 ? 'subject' : 'group' })),
  }],
}
const change = {
  id: 7, kind: 'cambio_grupo', status: 'pendiente', reason: 'Empecé a trabajar por las mañanas.', created_at: '2027-02-01T14:00:00', created_by_staff: false,
  before: { main_group: { id: 11, code: 'M-01', shift: 'M' } }, after: { main_group: { id: 21, code: 'T-01', shift: 'T' } },
  amounts: null, resolution_reason: null, resolved_at: null, under_review: false, applied_amount: null,
  request_id: 41, student: { id: 9, full_name: 'Valeria Mamani Quispe', document_number: '7654321' }, assignee: null,
}
const steps = subjects.slice(0, 2).map((s) => ({
  subject_code: s.code, saads_code: s.code.replace(' ', '-'), name: s.name, before: { group_code: 'M-01', letter: 'A' }, after: { group_code: 'T-01', letter: 'B' },
}))
const item = (over: Record<string, unknown>) => ({
  request_id: 40, student: 'Ana Pérez Rojas', document_number: '5550001', semester: 3, group_code: 'M-01', status: 'pendiente', assignee: null,
  result: 'coincide', issues: [], pending_change: null, ...over,
})
const items = [
  item({}),
  item({
    request_id: 41, student: 'Valeria Mamani Quispe', document_number: '7654321', status: 'realizada', result: 'grupo_distinto', assignee: staff[1],
    issues: [{ kind: 'wrong_letter', subject_code: 'FUN 0300', name: 'Fisiología I', expected_letter: 'A', found_letter: 'B' }],
    pending_change: { id: 7, kind: 'cambio_grupo', before: change.before, after: change.after, created_at: change.created_at },
  }),
  item({ request_id: 42, student: 'Carlos Flores Rivero', document_number: '7000002', result: 'coincide', status: 'observada' }),
]
const report = { imported_at: '2027-02-01T12:00:00', file_name: 'registro-febrero.xlsx', offerings: 636, students: 2443 }
const totals = { coincide: 2, faltan: 0, grupo_distinto: 1, de_mas: 0, realizada_sin_registro: 0, sin_letra: 0, sin_grupo: 0 }
const preview = { period: 'I/2027', offerings: 640, subjects: 63, students: 2450, registrations: 18990, unknown_documents: ['999888'], current: report }
const plan = subjects.map((s, i) => ({
  subject_code: s.code, saads_code: s.code.replace(' ', '-'), name: s.name, kind: i === 2 ? 'recursado' : 'regular',
  group_code: i === 2 ? null : 'M-01', letter: i === 2 ? null : 'A',
}))
const requestDetail = {
  id: 41, window_id: 1, term_code: 'I/2027', target_semester: 3, status: 'realizada', main_group: { id: 11, code: 'M-01', shift: 'M' },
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
  payment: { status: 'al_dia', reasons: [], manual_review: [], last_import_at: null }, assignee: null, changes: [], saads_plan: plan,
}

interface Calls { method: string; path: string; search: URLSearchParams; body: string | null }

async function mock(page: Page) {
  const calls: Calls[] = []
  await page.addInitScript(() => window.localStorage.setItem('reenrollment-changes-view', 'table'))
  await authenticateAdmin(page)
  await page.route((url) => url.pathname.startsWith('/api/admin/reenrollment') || url.pathname.startsWith('/api/migration-documents'), async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()
    const path = url.pathname.replace('/api/admin/reenrollment', '')
    calls.push({ method, path, search: url.searchParams, body: method === 'GET' ? null : request.postData() })
    const json = (data: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) })
    if (url.pathname.startsWith('/api/migration-documents')) return json([])
    if (path === '/windows/1/saads-report/preview') return json(preview)
    if (path === '/windows/1/saads-report' && method === 'POST') {
      return json({ import_id: 2, period: 'I/2027', offerings: 640, students: 2450, unknown_documents: ['999888'], replaced: true })
    }
    if (path === '/windows/1/saads-audit/complete') return json({ completed: [40], refused: [{ request_id: 42, reason: 'No se puede completar: hay un ticket financiero abierto' }] })
    if (path === '/windows/1/saads-audit') {
      const result = url.searchParams.get('result')
      const shown = items.filter((row) => !result || row.result === result)
      return json({ report, totals, items: shown, total: shown.length, without_ticket_total: 31 })
    }
    if (path === '/windows/1/saads-audit/without-ticket') {
      const search = url.searchParams.get('search')
      const all = [{ document_number: '8880001', name: 'Luis Soto Vaca', subjects: ['FUN-0300 A', 'CIR-0300 A'] }]
      return json({ items: search === 'nadie' ? [] : all, total: search === 'nadie' ? 0 : 31, page: Number(url.searchParams.get('page') ?? 1), page_size: 25 })
    }
    if (path === '/windows/1/saads-letters/import') return json({ detail: 'El archivo de letras tiene errores: no se importó nada', errors: ['Fila 3: la letra debe tener de 1 a 3 letras de la A a la Z'] }, 422)
    const mocks: Record<string, unknown> = {
      '/windows': windows,
      '/windows/1/groups': [],
      '/windows/1/metrics': {
        window_id: 1, term_code: 'I/2027', total: 3, by_status: { pendiente: 2, observada: 0, realizada: 1, anulada: 0 }, waiting_payment: 4,
        pending_by_payment: { al_dia: 2, no_al_dia: 0, sin_configurar: 0 }, pending_unassigned: 2, open_by_assignee: [], completed_per_day: [],
        median_hours_to_handle: null, by_semester: [],
      },
      '/windows/1/readiness': { window_id: 1, term_code: 'I/2027', ready_groups: 1, not_ready: [], unassigned_electives: [] },
      '/windows/1/electives': { window_id: 1, term_code: 'I/2027', slots: [] },
      '/windows/1/saads-letters': letterGroups,
      '/windows/1/saads-report/imports': [{ id: 1, file_name: report.file_name, imported_at: report.imported_at, user: 'Rosa Registro', offerings: 636, students: 2443 }],
      '/staff': staff,
      '/leaderboard': { period: 'week', window_id: null, rows: [] },
      '/requests': { window: windows[0], items: [], total: 0, page: 1, page_size: 25 },
      '/requests/41': requestDetail,
      '/requests/41/groups': { target_semester: 3, main_group_id: 11, groups: [] },
      '/requests/41/events': [],
      '/changes/pending-count': { count: 1 },
      '/changes': { items: [change], total: 1, page: 1, page_size: 25 },
      '/changes/7': { ...change, events: [], blocks: [] },
      '/changes/7/saads-steps': steps,
    }
    return path in mocks ? json(mocks[path]) : json({ detail: `Unmocked ${path}` }, 404)
  })
  return calls
}

async function openAudit(page: Page) {
  await page.goto('/reenrollment')
  await page.getByRole('tab', { name: 'Auditoría SAADS' }).click()
}

const posted = (calls: Calls[], path: string) => calls.filter((call) => call.method === 'POST' && call.path === path)
const xlsx = { name: 'registro.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from('x') }
const phoneFilters = async (page: Page) => {
  const toggle = page.getByRole('button', { name: /^Filtros/ })
  if (await toggle.isVisible()) await toggle.click()
}

test('the report is read first and replaces the current one only after confirming', async ({ page }) => {
  const calls = await mock(page)
  await openAudit(page)

  await page.getByLabel('Reporte del SAADS (.xlsx)').setInputFiles(xlsx)
  await page.getByRole('button', { name: 'Revisar archivo' }).click()
  const read = page.getByRole('group', { name: 'Lo que se leyó' })
  await expect(read).toContainText('18990')
  await expect(read).toContainText('Reemplaza al reporte actual: registro-febrero.xlsx')
  expect(posted(calls, '/windows/1/saads-report')).toHaveLength(0)
  await reviewShots(page, 'preview', { show: read })

  await read.getByRole('button', { name: 'Importar y reemplazar' }).click()
  await expect(page.getByText('Reemplazó el reporte anterior.')).toBeVisible()
  expect(posted(calls, '/windows/1/saads-report')).toHaveLength(1)
  await expect(read).toBeHidden()
})

test('the audit shows the differences with the pending change, filters and completes what matches', async ({ page }) => {
  const calls = await mock(page)
  await openAudit(page)

  await expect(page.getByRole('list', { name: 'Totales por resultado' })).toContainText('Grupo distinto')
  const row = page.getByRole('row', { name: /Valeria Mamani Quispe/ })
  await expect(row).toContainText('Cambio de grupo pendiente')
  await expect(row.getByRole('checkbox')).toHaveCount(0)
  await reviewShots(page, 'audit', { fullPage: true })

  await row.getByRole('button', { name: 'Valeria Mamani Quispe' }).click()
  await expect(sheetOf(page)).toContainText('Grupo principal: M-01 → T-01')
  await expect(sheetOf(page).getByRole('list', { name: 'Diferencias' })).toContainText('Letra distinta')
  await reviewShots(page, 'audit-detail')
  await page.keyboard.press('Escape')

  await phoneFilters(page)
  await page.getByRole('combobox', { name: 'Resultado' }).click()
  await page.getByRole('option', { name: 'Coincide' }).click()
  await expect(page.getByRole('row', { name: /Valeria/ })).toHaveCount(0)
  expect(calls.some((call) => call.path === '/windows/1/saads-audit' && call.search.get('result') === 'coincide')).toBe(true)

  await page.getByRole('checkbox', { name: 'Seleccionar todos los que coinciden' }).click()
  await page.getByRole('button', { name: 'Marcar como realizadas (2)' }).click()
  await page.getByRole('button', { name: 'Confirmar' }).click()
  await expect(page.getByRole('list', { name: 'Tickets rechazados' })).toContainText('Carlos Flores Rivero · No se puede completar: hay un ticket financiero abierto')
  expect(JSON.parse(posted(calls, '/windows/1/saads-audit/complete')[0].body!)).toEqual({ request_ids: [40, 42] })
  await reviewShots(page, 'audit-bulk')
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
})

test('the students without a ticket are searched and paged on the server', async ({ page }) => {
  const calls = await mock(page)
  await openAudit(page)

  await page.getByRole('button', { name: 'Sin ticket (31)' }).click()
  await expect(page.getByRole('list', { name: 'En SAADS sin ticket' })).toContainText('Luis Soto Vaca')
  await reviewShots(page, 'without-ticket', { fullPage: true })
  await page.getByRole('button', { name: 'Siguiente' }).click()
  await expect(page.getByText('Página 2 de 2')).toBeVisible()
  await page.getByRole('searchbox', { name: 'Buscar en SAADS sin ticket' }).fill('nadie')
  await expect(page.getByRole('list', { name: 'En SAADS sin ticket' })).toContainText('Ningún estudiante.')
  const last = calls.filter((call) => call.path.endsWith('without-ticket')).at(-1)!
  expect([last.search.get('search'), last.search.get('page')]).toEqual(['nadie', '1'])
})

test('the letters are edited in the period setup and a refused template says why', async ({ page }) => {
  const calls = await mock(page)
  await page.goto('/reenrollment')
  await page.getByRole('tab', { name: 'Configuración del período' }).click()

  await page.locator('summary', { hasText: 'M-01 · M' }).click()
  await page.getByLabel('Letra de Fisiología I en M-01').fill('c')
  await reviewShots(page, 'letters', { show: page.getByLabel('Letra de Fisiología I en M-01') })
  await page.getByRole('button', { name: 'Guardar letras (1)' }).click()
  await expect.poll(() => calls.find((call) => call.method === 'PUT')?.body).toBe(
    JSON.stringify({ entries: [{ group_id: 11, subject_code: 'FUN 0300', letter: 'C' }] }))
  await page.getByLabel('Archivo de la plantilla de letras (.xlsx)').setInputFiles(xlsx)
  await page.getByRole('button', { name: 'Importar plantilla' }).click()
  await expect(page.getByRole('list', { name: 'Errores de la plantilla' })).toContainText('Fila 3')
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
})

test('the request sheet lists what to register in SAADS with each letter', async ({ page }) => {
  await mock(page)
  await page.goto('/reenrollment?request=41')

  const list = sheetOf(page).getByRole('list', { name: 'Registro en SAADS' })
  await expect(list.getByRole('listitem')).toHaveCount(3)
  await expect(list).toContainText('FUN-0300')
  await expect(list).toContainText('Sin letra')
  await expect(list).toContainText('Sin grupo asignado')
  await reviewShots(page, 'request-plan', { show: list })
})

test('the sheet of a change says what to type in SAADS before and after', async ({ page }) => {
  await mock(page)
  await page.goto('/reenrollment?change=7')

  const list = sheetOf(page).getByRole('list', { name: 'Qué escribir en el SAADS' })
  await expect(list.getByRole('listitem')).toHaveCount(2)
  await expect(list.getByRole('listitem').first()).toContainText(/FUN-0300.*Antes M-01A.*Después T-01B/)
  await reviewShots(page, 'change-steps', { show: list })
})
