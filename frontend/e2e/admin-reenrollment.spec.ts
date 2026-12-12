import process from 'node:process'

import { expect, test, type Page } from '@playwright/test'

import { authenticateAdmin } from './support/admin'

// reenrollment-qa-round S1/S6/S7: group filter in the tickets, livelier request sheet and groups with capacity.

// The sheet loads several queries and the phone project renders at 2.75x: give it room under parallel workers.
test.describe.configure({ timeout: 60_000 })

const windows = [
  { id: 1, term_code: 'I/2026', starts_on: '2026-01-05', ends_on: '2026-01-30', is_open: true, requests: { pendiente: 1, observada: 0, realizada: 0, anulada: 0 }, payment_config: { year: 2026, period: 1 } },
  { id: 2, term_code: 'II/2026', starts_on: '2026-07-01', ends_on: '2026-07-30', is_open: false, requests: { pendiente: 0, observada: 0, realizada: 0, anulada: 0 }, payment_config: { year: 2026, period: 2 } },
]
const windowGroups = [
  { id: 11, code: 'M-01', semester: 3, shift: 'M' },
  { id: 12, code: 'N-01', semester: 3, shift: 'N' },
  { id: 21, code: 'T-02', semester: 4, shift: 'T' },
]
const payment = { status: 'no_al_dia', reasons: ['Cuota 2 de PLANTILLA I/2026 sin pagar'], manual_review: [], last_import_at: null }
const row = {
  id: 41, student_id: 9, document_number: '7654321', full_name: 'Valeria Mamani Quispe', is_foreign: true, migration_regularizado: false,
  target_semester: 4, main_group_code: 'T-02', main_group_shift: 'T', status: 'pendiente', recursado_count: 1, pending_count: 0, unscheduled_count: 0,
  scholarship_label: 'Sin beca', review_required: false, review_reason: null, submitted_at: '2026-01-10T14:00:00', payment, assignee: null,
}
const metrics = {
  window_id: 1, term_code: 'I/2026', total: 1,
  by_status: { pendiente: 1, observada: 0, realizada: 0, anulada: 0 },
  pending_by_payment: { al_dia: 0, no_al_dia: 1, sin_configurar: 0 },
  pending_unassigned: 1, open_by_assignee: [], completed_per_day: [], median_hours_to_handle: null, by_semester: [],
}
const mainGroup = { id: 21, code: 'T-02', shift: 'T' }
const detail = (status: string) => ({
  id: 41, window_id: 1, term_code: 'I/2026', target_semester: 4, status, main_group: mainGroup, unscheduled_count: 0,
  items: [{ id: 5, kind: 'recursado', subject_code: 'MAT 101', subject_name: 'Matemática I', semester: 3, group: { id: 11, code: 'M-01', shift: 'M', blocks: [] } }],
  observation_reason: status === 'observada' ? 'pago_pendiente' : null,
  observation_label: status === 'observada' ? 'Pago pendiente' : null,
  observation_message: status === 'observada' ? 'Falta la cuota 2.' : null,
  snapshot: {
    scholarship: { category: 'sin_beca', label: 'Sin beca', average: 72, never_failed: false, cuota: 1150, cuotas: 5, total: 5750 },
    recursado_fee: { per_subject: 300, subjects: 1, charged_subjects: 1, total: 300 },
    regular: [], recursado: [], pending: [],
    plans: { semester: { category: 'sin_beca', label: 'Sin beca', cuota: 1150, cuotas: 5, total: 5750, counted_subjects: 6 }, reprobadas: null },
  },
  submitted_at: '2026-01-10T14:00:00', handled_at: null,
  student: {
    id: 9, document_number: '7654321', document_type: 'CI', first_names: 'Valeria', last_names: 'Mamani Quispe', full_name: 'Valeria Mamani Quispe',
    phone: '70012345', personal_email: 'valeria@example.com', academic_email: null, is_foreign: true,
  },
  history: [],
  migration: {
    applies: true, regularizado: false, missing: ['Carnet de extranjero'], expired: [],
    documents: [{ type_id: 1, name: 'Carnet de extranjero', requires_expiry: true, state: 'missing', expires_on: null, notes: null }],
  },
  payment, assignee: null,
})
const requestGroups = {
  target_semester: 4, main_group_id: 21,
  groups: [
    { id: 20, code: 'M-02', shift: 'M', semester: 4, capacity: 40, taken: 12, free: 28, is_full: false },
    { id: 21, code: 'T-02', shift: 'T', semester: 4, capacity: 40, taken: 36, free: 4, is_full: false },
    { id: 22, code: 'N-02', shift: 'N', semester: 4, capacity: 30, taken: 30, free: 0, is_full: true },
  ],
}
const candidates = [
  { id: 11, code: 'M-01', shift: 'M', semester: 3, capacity: 40, taken: 10, free: 30, is_full: false, blocks: [], clash: null, selected: true },
  { id: 12, code: 'N-01', shift: 'N', semester: 3, capacity: 30, taken: 30, free: 0, is_full: true, blocks: [], clash: null, selected: false },
  { id: 13, code: 'T-01', shift: 'T', semester: 3, capacity: 35, taken: 31, free: 4, is_full: false, blocks: [], clash: null, selected: false },
]

async function mockAdmin(page: Page, status = 'pendiente') {
  const requests: URL[] = []
  await authenticateAdmin(page)
  // Filter by pathname: a '**/api/**' glob also catches Vite's /src/api modules.
  await page.route((url) => url.pathname.startsWith('/api/admin/reenrollment') || url.pathname.startsWith('/api/migration-documents'), async (route) => {
    const url = new URL(route.request().url())
    requests.push(url)
    const board = (key: string) => (key === row.status ? { items: [row], total: 1 } : { items: [], total: 0 })
    const list = (url.searchParams.get('status') ?? '') === '' ? { items: [row], total: 1 } : board(url.searchParams.get('status') as string)
    const mocks: Record<string, unknown> = {
      '/api/admin/reenrollment/windows': windows,
      '/api/admin/reenrollment/windows/1/groups': windowGroups,
      '/api/admin/reenrollment/windows/2/groups': [],
      '/api/admin/reenrollment/windows/1/metrics': metrics,
      '/api/admin/reenrollment/windows/2/metrics': { ...metrics, window_id: 2, term_code: 'II/2026', total: 0 },
      '/api/admin/reenrollment/staff': [{ id: 1, full_name: 'E2E Admin' }],
      '/api/admin/reenrollment/leaderboard': { period: 'week', window_id: null, rows: [] },
      '/api/admin/reenrollment/requests': { window: windows[0], ...list, page: 1, page_size: 25 },
      '/api/admin/reenrollment/requests/41': detail(status),
      '/api/admin/reenrollment/requests/41/groups': requestGroups,
      '/api/admin/reenrollment/requests/41/events': [
        { id: 1, kind: 'submitted', actor_user_id: null, actor_name: 'Valeria Mamani Quispe', message: null, details: null, created_at: '2026-01-10T14:00:00' },
      ],
      '/api/admin/reenrollment/requests/41/items/5/groups': candidates,
      '/api/migration-documents/submissions': [],
    }
    const found = url.pathname in mocks
    await route.fulfill({
      status: found ? 200 : 404, contentType: 'application/json',
      body: JSON.stringify(found ? mocks[url.pathname] : { detail: `Unmocked E2E request: ${url.pathname}` }),
    })
  })
  return requests
}

/** Optional screenshots for design review: QA_SHOTS_DIR=/tmp/dir npx playwright test admin-reenrollment. */
async function shot(page: Page, name: string, dark = false) {
  const dir = process.env.QA_SHOTS_DIR
  if (!dir) return
  const device = test.info().project.name.split('-')[0]
  await page.evaluate((on) => document.documentElement.classList.toggle('dark', on), dark)
  await page.screenshot({ path: `${dir}/${device}-${name}-${dark ? 'dark' : 'light'}.png` })
}

test('the Grupo filter lists the window groups and narrows the board, the table and the export', async ({ page }) => {
  const requests = await mockAdmin(page)
  await page.goto('/reenrollment')

  const group = page.getByRole('combobox', { name: 'Grupo', exact: true })
  await expect(group).toContainText('Todos los grupos')
  await group.click()
  await expect(page.getByRole('option')).toHaveText(['Todos los grupos', 'Sem. 3 · M-01 · Mañana', 'Sem. 3 · N-01 · Noche', 'Sem. 4 · T-02 · Tarde'])
  await shot(page, 'filter-open')
  await page.getByRole('option', { name: 'Sem. 4 · T-02 · Tarde' }).click()
  await expect(group).toContainText('Sem. 4 · T-02 · Tarde')
  await expect.poll(() => requests.some((url) => url.pathname.endsWith('/requests') && url.searchParams.get('group_id') === '21')).toBe(true)

  await page.getByRole('button', { name: 'Tabla' }).click()
  await expect.poll(() => requests.filter((url) => url.pathname.endsWith('/requests') && url.searchParams.get('page_size') === '25' && url.searchParams.get('group_id') === '21').length).toBeGreaterThan(0)

  const exported = page.waitForRequest((request) => request.url().includes('/requests/export.xlsx'))
  await page.getByRole('button', { name: 'Exportar Excel' }).click()
  expect(new URL((await exported).url()).searchParams.get('group_id')).toBe('21')
})

test('changing the window clears the group filter', async ({ page }) => {
  await mockAdmin(page)
  await page.goto('/reenrollment')
  const group = page.getByRole('combobox', { name: 'Grupo', exact: true })
  await group.click()
  await page.getByRole('option', { name: 'Sem. 3 · M-01 · Mañana' }).click()
  await expect(group).toContainText('M-01')
  await page.getByRole('button', { name: /II\/2026/ }).first().click()
  await expect(group).toContainText('Todos los grupos')
})

for (const status of ['pendiente', 'observada', 'realizada', 'anulada']) {
  test(`the sheet of a ${status} request has its status band, stat chips and groups with capacity`, async ({ page }) => {
    await mockAdmin(page, status)
    await page.goto('/reenrollment')
    await page.getByRole('button', { name: /^#41 / }).click()

    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('heading', { name: 'Valeria Mamani Quispe', level: 2 })).toBeVisible()
    await expect(dialog.locator('[data-slot="sheet-header"]')).toHaveAttribute('data-status', status)

    const chips = dialog.getByRole('list', { name: 'Datos clave' })
    await expect(chips).toContainText('Semestre')
    await expect(chips).toContainText('T-02 · Tarde')
    await expect(chips).toContainText('Con pagos pendientes')
    await expect(chips).toContainText('No regularizado')

    const groups = dialog.getByRole('list', { name: 'Grupos del semestre' })
    await expect(groups.getByRole('listitem')).toHaveCount(3)
    await expect(groups.locator('[aria-current="true"]')).toContainText('Grupo principal')
    await expect(groups.locator('[aria-current="true"]')).toContainText('36 / 40')
    await expect(groups.locator('[aria-current="true"]')).toContainText('4 cupos libres')
    await expect(groups).toContainText('28 cupos libres')
    await expect(groups).toContainText('Lleno')
    await expect(groups.getByRole('meter')).toHaveCount(3)

    await shot(page, `sheet-${status}-top`)
    await dialog.getByRole('heading', { name: 'Grupos del semestre' }).scrollIntoViewIfNeeded()
    await shot(page, `sheet-${status}-groups`)
    await shot(page, `sheet-${status}-groups`, true)
    await page.evaluate(() => document.documentElement.classList.remove('dark'))
  })
}

test('the item group picker shows capacity and free places in every option and under the chosen group', async ({ page }) => {
  await mockAdmin(page)
  await page.goto('/reenrollment')
  await page.getByRole('button', { name: /^#41 / }).click()
  const dialog = page.getByRole('dialog')
  const picker = dialog.getByRole('combobox', { name: 'Grupo de Matemática I' })
  await expect(dialog.getByRole('meter', { name: 'Cupos del grupo M-01' })).toBeVisible()
  await picker.click()
  const options = page.getByRole('option')
  await expect(options.filter({ hasText: 'M-01 · Mañana' })).toContainText('30 cupos libres')
  await expect(options.filter({ hasText: 'T-01 · Tarde' })).toContainText('4 cupos libres')
  await expect(options.filter({ hasText: 'N-01 · Noche' })).toContainText('Lleno')
  await expect(options.filter({ hasText: 'N-01 · Noche' })).toHaveAttribute('aria-disabled', 'true')
  await shot(page, 'picker-open')
  await page.keyboard.press('Escape')
})

test('the filters and the sheet fit a phone without horizontal scroll', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile-chromium', 'Phone layout')
  await mockAdmin(page)
  await page.goto('/reenrollment')
  await page.getByRole('combobox', { name: 'Grupo', exact: true }).scrollIntoViewIfNeeded()
  await expect(page.getByRole('combobox', { name: 'Grupo', exact: true })).toBeVisible()
  await shot(page, 'filters-mobile')
  await page.getByRole('button', { name: /^#41 / }).click()
  await expect(page.getByRole('dialog').getByRole('list', { name: 'Datos clave' })).toBeVisible()
  expect(await page.getByRole('dialog').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await shot(page, 'sheet-mobile')
})
