import process from 'node:process'

import { expect, test, type Locator, type Page } from '@playwright/test'

import { authenticateAdmin } from './support/admin'
import { FIRST_RENDER_MS } from './support/timing'

// reenrollment-qa-round S1/S6/S7: group filter in the tickets, livelier request sheet and groups with capacity.
// qa-feedback-dec14 S1/S7/S8: the tickets scroll inside their container, dependent filters and the change of the main group.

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
const detail = (status: string, group = mainGroup) => ({
  id: 41, window_id: 1, term_code: 'I/2026', target_semester: 4, status, main_group: group, unscheduled_count: 0,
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
const requestGroups = (mainGroupId = 21) => ({
  target_semester: 4, main_group_id: mainGroupId,
  groups: [
    { id: 20, code: 'M-02', shift: 'M', semester: 4, capacity: 40, taken: 12, free: 28, is_full: false },
    { id: 21, code: 'T-02', shift: 'T', semester: 4, capacity: 40, taken: 36, free: 4, is_full: false },
    { id: 22, code: 'N-02', shift: 'N', semester: 4, capacity: 30, taken: 30, free: 0, is_full: true },
  ],
})
const changeReason = 'El grupo T-02 se quedó sin cupos'
const candidates = [
  { id: 11, code: 'M-01', shift: 'M', semester: 3, capacity: 40, taken: 10, free: 30, is_full: false, blocks: [], clash: null, selected: true },
  { id: 12, code: 'N-01', shift: 'N', semester: 3, capacity: 30, taken: 30, free: 0, is_full: true, blocks: [], clash: null, selected: false },
  { id: 13, code: 'T-01', shift: 'T', semester: 3, capacity: 35, taken: 31, free: 4, is_full: false, blocks: [], clash: null, selected: false },
]

interface MockOptions {
  /** More tickets besides #41, so the list is taller than the screen. */
  extraRows?: number
  /** Answer of the main-group endpoint when it refuses the change. */
  changeError?: { status: number; detail: string }
}

async function mockAdmin(page: Page, status = 'pendiente', { extraRows = 0, changeError }: MockOptions = {}) {
  const requests: URL[] = []
  const changes: { group_id: number; reason: string }[] = []
  let current = mainGroup
  const events: unknown[] = [
    { id: 1, kind: 'submitted', actor_user_id: null, actor_name: 'Valeria Mamani Quispe', message: null, details: null, created_at: '2026-01-10T14:00:00' },
  ]
  const rows = [row, ...Array.from({ length: extraRows }, (_, index) => ({
    ...row, id: 100 + index, student_id: 200 + index, full_name: `Estudiante de prueba ${index + 1}`, document_number: String(1000000 + index),
  }))]
  await authenticateAdmin(page)
  // Filter by pathname: a '**/api/**' glob also catches Vite's /src/api modules.
  await page.route((url) => url.pathname.startsWith('/api/admin/reenrollment') || url.pathname.startsWith('/api/migration-documents'), async (route) => {
    const url = new URL(route.request().url())
    requests.push(url)
    const pageSize = Number(url.searchParams.get('page_size') ?? 25)
    const asked = url.searchParams.get('status') ?? ''
    const matching = asked === '' || asked === row.status ? rows : []
    const list = { items: matching.slice(0, pageSize), total: matching.length }
    if (url.pathname.endsWith('/requests/41/main-group') && route.request().method() === 'PUT') {
      const body = route.request().postDataJSON() as { group_id: number; reason: string }
      if (changeError) return route.fulfill({ status: changeError.status, contentType: 'application/json', body: JSON.stringify({ detail: changeError.detail }) })
      changes.push(body)
      const target = requestGroups().groups.find((group) => group.id === body.group_id)!
      const from = current
      current = { id: target.id, code: target.code, shift: target.shift }
      events.push({
        id: events.length + 1, kind: 'note', actor_user_id: 1, actor_name: 'E2E Admin', message: null, created_at: '2026-01-12T10:00:00',
        details: {
          type: 'main_group_changed', from_group_id: from.id, from_code: from.code, to_group_id: current.id, to_code: current.code, reason: body.reason,
          unassigned_items: [{ subject_code: 'MAT 101', subject_name: 'Matemática I' }],
        },
      })
      return route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ ...detail(status, current), unassigned_items: [{ subject_code: 'MAT 101', subject_name: 'Matemática I' }] }),
      })
    }
    const mocks: Record<string, unknown> = {
      '/api/admin/reenrollment/windows': windows,
      '/api/admin/reenrollment/windows/1/groups': windowGroups,
      '/api/admin/reenrollment/windows/2/groups': [],
      '/api/admin/reenrollment/windows/1/metrics': metrics,
      '/api/admin/reenrollment/windows/2/metrics': { ...metrics, window_id: 2, term_code: 'II/2026', total: 0 },
      '/api/admin/reenrollment/staff': [{ id: 1, full_name: 'E2E Admin' }],
      '/api/admin/reenrollment/leaderboard': { period: 'week', window_id: null, rows: [] },
      '/api/admin/reenrollment/requests': { window: windows[0], ...list, page: 1, page_size: 25 },
      '/api/admin/reenrollment/requests/41': detail(status, current),
      '/api/admin/reenrollment/requests/41/groups': requestGroups(current.id),
      '/api/admin/reenrollment/requests/41/events': events,
      '/api/admin/reenrollment/requests/41/items/5/groups': candidates,
      '/api/migration-documents/submissions': [],
    }
    const found = url.pathname in mocks
    await route.fulfill({
      status: found ? 200 : 404, contentType: 'application/json',
      body: JSON.stringify(found ? mocks[url.pathname] : { detail: `Unmocked E2E request: ${url.pathname}` }),
    })
  })
  return Object.assign(requests, { changes })
}

/** Optional screenshots for design review: QA_SHOTS_DIR=/tmp/dir npx playwright test admin-reenrollment. */
async function shot(page: Page, name: string, dark = false) {
  const dir = process.env.QA_SHOTS_DIR
  if (!dir) return
  await page.waitForTimeout(350) // let sheets and dialogs finish their entrance
  const device = test.info().project.name.split('-')[0]
  await page.evaluate((on) => document.documentElement.classList.toggle('dark', on), dark)
  await page.screenshot({ path: `${dir}/${device}-${name}-${dark ? 'dark' : 'light'}.png` })
}

/** Below 1280 px the filters sit behind «Filtros» (wave 3 M-14): open them when they are folded. */
async function openFilters(page: Page) {
  await page.getByRole('button', { name: 'Exportar Excel' }).waitFor()
  const folded = page.getByRole('button', { name: /^Filtros/ })
  if (await folded.isVisible()) await folded.click()
}

test('the Grupo filter lists the window groups and narrows the board, the table and the export', async ({ page }) => {
  const requests = await mockAdmin(page)
  await page.goto('/reenrollment')
  await openFilters(page)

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
  await openFilters(page)
  const group = page.getByRole('combobox', { name: 'Grupo', exact: true })
  await group.click()
  await page.getByRole('option', { name: 'Sem. 3 · M-01 · Mañana' }).click()
  await expect(group).toContainText('M-01')
  // the windows list is folded under a one-line summary of the window in use
  await expect(page.getByRole('button', { name: /II\/2026/ })).toHaveCount(0)
  await page.getByRole('button', { name: /Ventanas de rematrícula/ }).click()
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
    // ux-wave2 A-3: Pago and Migración are no longer chips; their state is one badge each in the header and a full section below
    await expect(dialog.locator('[data-slot="sheet-header"]').getByText('Con pagos pendientes')).toBeVisible()
    await expect(dialog.locator('[data-slot="sheet-header"]').getByText('No regularizado')).toBeVisible()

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
  await openFilters(page)
  await page.getByRole('combobox', { name: 'Grupo', exact: true }).scrollIntoViewIfNeeded()
  await expect(page.getByRole('combobox', { name: 'Grupo', exact: true })).toBeVisible()
  await shot(page, 'filters-mobile')
  await page.getByRole('button', { name: /^#41 / }).click()
  await expect(page.getByRole('dialog').getByRole('list', { name: 'Datos clave' })).toBeVisible()
  expect(await page.getByRole('dialog').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await shot(page, 'sheet-mobile')
})

// ── qa-feedback-dec14 S1 · the tickets scroll inside their container ────────────────────────────

/** The scroll position of the page and of an element, read in one go. */
async function scrolled(page: Page, region: Locator) {
  return { page: await page.evaluate(() => window.scrollY), region: await region.evaluate((el) => el.scrollTop) }
}

for (const size of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) test(`the table scrolls inside its container at ${size.width}x${size.height}: the page header, filters and metrics stay put`, async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Desktop layout')
  await page.setViewportSize(size)
  await mockAdmin(page, 'pendiente', { extraRows: 24 })
  await page.goto('/reenrollment')
  await page.getByRole('button', { name: 'Tabla' }).click()

  const region = page.getByRole('region', { name: 'Solicitudes de rematrícula' })
  await expect(region.getByRole('row')).toHaveCount(26)
  const box = (await region.boundingBox())!
  // the list ends inside the screen: the page never needs to scroll to reach the pagination
  expect(box.y + box.height).toBeLessThanOrEqual(size.height)
  expect(await region.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1)).toBe(true)

  // ux-wave2 A-1: the page title lives in the app header; the windows line, indicators and filters are what stays put
  const header = page.getByRole('button', { name: /Ventanas de rematrícula/ })
  const filtersBefore = (await page.getByRole('search').boundingBox())!
  await shot(page, `tickets-scroll-top-${size.height}`)
  await region.hover()
  await page.mouse.wheel(0, 700)
  await expect.poll(() => region.evaluate((el) => el.scrollTop)).toBeGreaterThan(300)
  expect((await scrolled(page, region)).page).toBe(0)
  await expect(header).toBeInViewport()
  expect((await page.getByRole('search').boundingBox())!.y).toBe(filtersBefore.y)
  // the header cells stay at the top of the container while the rows pass under them
  const head = region.getByRole('columnheader', { name: 'Estudiante' })
  expect((await head.boundingBox())!.y).toBeLessThanOrEqual(box.y + 2)
  await expect(head).toBeInViewport()
  await expect(page.getByRole('button', { name: 'Siguiente' })).toBeInViewport()
  await shot(page, `tickets-scroll-bottom-${size.height}`)
  await shot(page, `tickets-scroll-bottom-${size.height}`, true)
  await page.evaluate(() => document.documentElement.classList.remove('dark'))
})

test('on a phone a wheel over the tickets table scrolls the page: no scroll trap', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile-chromium', 'Phone layout')
  await mockAdmin(page, 'pendiente', { extraRows: 24 })
  await page.goto('/reenrollment')
  await page.getByRole('button', { name: 'Tabla' }).click()
  const region = page.getByRole('region', { name: 'Solicitudes de rematrícula' })
  await expect(region.getByRole('row')).toHaveCount(26)
  await region.scrollIntoViewIfNeeded()
  const before = await page.evaluate(() => window.scrollY)
  await region.hover()
  await page.mouse.wheel(0, 400)
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before + 100)
})

test('every board column scrolls on its own while the page stays still', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Desktop layout')
  await page.setViewportSize({ width: 1440, height: 900 })
  await mockAdmin(page, 'pendiente', { extraRows: 24 })
  await page.goto('/reenrollment')

  const column = page.getByRole('region', { name: 'Columna Pendiente' })
  await expect(column.getByRole('article')).toHaveCount(25, { timeout: FIRST_RENDER_MS })
  // the cards of the column live in its scrolling list, under the fixed column title
  const list = column.locator('[data-slot="board-column-list"]')
  expect(await list.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
  const title = (await column.getByRole('heading', { level: 3 }).boundingBox())!
  await list.hover()
  await page.mouse.wheel(0, 600)
  await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(200)
  expect((await scrolled(page, list)).page).toBe(0)
  expect((await column.getByRole('heading', { level: 3 }).boundingBox())!.y).toBe(title.y)
  // the other columns did not move
  expect(await page.getByRole('region', { name: 'Columna Observada' }).locator('[data-slot="board-column-list"]').evaluate((el) => el.scrollTop)).toBe(0)
  await shot(page, 'board-scroll')
  await shot(page, 'board-scroll', true)
  await page.evaluate(() => document.documentElement.classList.remove('dark'))
})

test('a row reached with the keyboard scrolls into view below the sticky header and the region is focusable', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Desktop layout')
  await page.setViewportSize({ width: 1440, height: 900 })
  await mockAdmin(page, 'pendiente', { extraRows: 24 })
  await page.goto('/reenrollment')
  await page.getByRole('button', { name: 'Tabla' }).click()
  const region = page.getByRole('region', { name: 'Solicitudes de rematrícula' })
  await expect(region.getByRole('row')).toHaveCount(26)
  await region.focus()
  await expect(region).toBeFocused()
  const last = region.getByRole('button', { name: 'Estudiante de prueba 24' })
  await last.focus()
  await expect(last).toBeInViewport()
  expect((await scrolled(page, region)).page).toBe(0)
  expect((await last.boundingBox())!.y).toBeGreaterThan((await region.getByRole('columnheader', { name: 'Estudiante' }).boundingBox())!.y)
})

test('on a phone the page scrolls and the list is not a nested scroll', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile-chromium', 'Phone layout')
  await mockAdmin(page, 'pendiente', { extraRows: 24 })
  await page.goto('/reenrollment')
  await page.getByRole('button', { name: 'Tabla' }).click()
  const region = page.getByRole('region', { name: 'Solicitudes de rematrícula' })
  await expect(region.getByRole('row')).toHaveCount(26)
  expect(await region.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1)
  expect(await page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight)).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
  await shot(page, 'tickets-mobile')
})

// ── qa-feedback-dec14 S7 · dependent filters ────────────────────────────────────────────────────

test('with a semester chosen the Grupo filter lists only its groups, and changing the semester clears a group that no longer matches', async ({ page }) => {
  const requests = await mockAdmin(page)
  await page.goto('/reenrollment')
  await openFilters(page)
  const semester = page.getByRole('combobox', { name: 'Semestre', exact: true })
  const group = page.getByRole('combobox', { name: 'Grupo', exact: true })

  await semester.click()
  await page.getByRole('option', { name: 'Semestre 3' }).click()
  await group.click()
  await expect(page.getByRole('option')).toHaveText(['Todos los grupos', 'Sem. 3 · M-01 · Mañana', 'Sem. 3 · N-01 · Noche'])
  await shot(page, 'filter-group-semester-3')
  await page.getByRole('option', { name: 'Sem. 3 · N-01 · Noche' }).click()
  await expect(group).toContainText('N-01')
  await expect.poll(() => requests.some((url) => url.pathname.endsWith('/requests') && url.searchParams.get('group_id') === '12' && url.searchParams.get('semester') === '3')).toBe(true)

  await semester.click()
  await page.getByRole('option', { name: 'Semestre 4' }).click()
  await expect(group).toContainText('Todos los grupos')
  await expect.poll(() => requests.filter((url) => url.pathname.endsWith('/requests') && url.searchParams.get('semester') === '4').some((url) => !url.searchParams.has('group_id'))).toBe(true)
  await group.click()
  await expect(page.getByRole('option')).toHaveText(['Todos los grupos', 'Sem. 4 · T-02 · Tarde'])
  await page.keyboard.press('Escape')

  // without a semester every group of the window is back
  await semester.click()
  await page.getByRole('option', { name: 'Todos', exact: true }).click()
  await group.click()
  await expect(page.getByRole('option')).toHaveCount(4)
})

// ── qa-feedback-dec14 S8 · change the main group ────────────────────────────────────────────────

for (const status of ['pendiente', 'observada']) {
  test(`a ${status} request offers «Cambiar grupo»`, async ({ page }) => {
    await mockAdmin(page, status)
    await page.goto('/reenrollment')
    await page.getByRole('button', { name: /^#41 / }).click()
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Cambiar grupo' })).toBeVisible()
  })
}

// enrollment-changes C12: a completed request changes through its own ticket.
test('a realizada request offers «Crear cambio» instead of changing the group', async ({ page }) => {
  await mockAdmin(page, 'realizada')
  await page.goto('/reenrollment')
  await page.getByRole('button', { name: /^#41 / }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('list', { name: 'Grupos del semestre' })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Crear cambio' })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Cambiar grupo' })).toHaveCount(0)
})

test('an anulada request does not offer «Cambiar grupo»', async ({ page }) => {
  await mockAdmin(page, 'anulada')
  await page.goto('/reenrollment')
  await page.getByRole('button', { name: /^#41 / }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('list', { name: 'Grupos del semestre' })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Cambiar grupo' })).toHaveCount(0)
})

test('Registro changes the main group: capacity tiles, mandatory reason, confirmation, notice and history', async ({ page }) => {
  const requests = await mockAdmin(page)
  await page.goto('/reenrollment')
  await page.getByRole('button', { name: /^#41 / }).click()
  const dialog = page.getByRole('dialog')
  const section = dialog.locator('section', { has: page.getByRole('heading', { name: 'Grupos del semestre' }) })
  await section.getByRole('button', { name: 'Cambiar grupo' }).click()

  // the current group and the full one cannot be picked; the one with room can
  await expect(section.getByRole('radio', { name: /T-02/ })).toBeDisabled()
  await expect(section.getByRole('radio', { name: /N-02/ })).toBeDisabled()
  await expect(section.getByRole('radio', { name: /M-02/ })).toBeEnabled()
  await expect(section.locator('label', { hasText: 'M-02 · Mañana' })).toContainText('28 cupos libres')
  const review = section.getByRole('button', { name: 'Revisar cambio' })
  await expect(review).toBeDisabled()
  await section.getByText('M-02 · Mañana').click()
  await expect(section.getByRole('radio', { name: /M-02/ })).toBeChecked()
  await expect(review).toBeDisabled()
  await expect(section.getByText('Escribe el motivo del cambio')).toBeVisible()
  await section.getByLabel('Motivo del cambio').fill('abc')
  await expect(section.getByText('El motivo debe tener al menos 5 caracteres')).toBeVisible()
  await expect(review).toBeDisabled()
  await section.getByLabel('Motivo del cambio').fill(`  ${changeReason}  `)
  await expect(review).toBeEnabled()
  await section.getByRole('heading', { name: 'Grupos del semestre' }).scrollIntoViewIfNeeded()
  await shot(page, 'change-group-form')
  await shot(page, 'change-group-form', true)
  await page.evaluate(() => document.documentElement.classList.remove('dark'))

  await review.click()
  const confirm = page.getByRole('alertdialog')
  await expect(confirm.getByRole('heading', { name: 'Cambiar el grupo principal' })).toBeVisible()
  await expect(confirm).toContainText('Valeria Mamani Quispe')
  await expect(confirm).toContainText('T-02 · Tarde')
  await expect(confirm).toContainText('M-02 · Mañana')
  await expect(confirm).toContainText(changeReason)
  await expect(confirm).toContainText('vuelven a «Por asignar»')
  await expect(confirm).toContainText('Matemática I (MAT 101)')
  await shot(page, 'change-group-dialog')
  await shot(page, 'change-group-dialog', true)
  await page.evaluate(() => document.documentElement.classList.remove('dark'))
  await confirm.getByRole('button', { name: 'Cambiar grupo' }).click()

  await expect.poll(() => requests.changes).toEqual([{ group_id: 20, reason: changeReason }])
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await expect(section.getByRole('status').filter({ hasText: 'El grupo principal ahora es M-02. Volvieron a «Por asignar»: Matemática I (MAT 101).' })).toBeVisible()
  await expect(section.getByRole('button', { name: 'Revisar cambio' })).toHaveCount(0)
  // the ticket, the chips and the groups follow the new main group
  await expect(dialog.getByRole('list', { name: 'Datos clave' })).toContainText('M-02 · Mañana')
  await expect(section.locator('[aria-current="true"]')).toContainText('M-02')
  await expect.poll(() => requests.filter((url) => url.pathname.endsWith('/requests/41') || url.pathname.endsWith('/requests/41/groups')).length).toBeGreaterThan(2)

  // the history shows who changed it, from, to and why
  const history = dialog.getByRole('list', { name: 'Historial' })
  await expect(history).toContainText('E2E Admin · Cambió el grupo principal')
  const event = history.locator('[data-event="main_group_changed"]')
  await expect(event).toContainText('T-02')
  await expect(event).toContainText('M-02')
  await expect(event).toContainText(changeReason)
  await expect(event).toContainText('Matemática I (MAT 101)')
  await history.scrollIntoViewIfNeeded()
  await shot(page, 'change-group-history')
  await shot(page, 'change-group-history', true)
  await page.evaluate(() => document.documentElement.classList.remove('dark'))
})

test('the server refusing the change is shown and nothing else moves', async ({ page }) => {
  await mockAdmin(page, 'pendiente', { changeError: { status: 409, detail: 'El grupo M-02 ya no tiene cupos' } })
  await page.goto('/reenrollment')
  await page.getByRole('button', { name: /^#41 / }).click()
  const dialog = page.getByRole('dialog')
  const section = dialog.locator('section', { has: page.getByRole('heading', { name: 'Grupos del semestre' }) })
  await section.getByRole('button', { name: 'Cambiar grupo' }).click()
  await section.getByText('M-02 · Mañana').click()
  await section.getByLabel('Motivo del cambio').fill(changeReason)
  await section.getByRole('button', { name: 'Revisar cambio' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cambiar grupo' }).click()

  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await expect(section.getByRole('alert').filter({ hasText: 'El grupo M-02 ya no tiene cupos' })).toBeVisible()
  await expect(section.getByLabel('Motivo del cambio')).toHaveValue(changeReason)
  await expect(dialog.getByRole('list', { name: 'Datos clave' })).toContainText('T-02 · Tarde')
  await shot(page, 'change-group-error')
  await section.getByRole('button', { name: 'Cancelar' }).click()
  await expect(section.getByRole('button', { name: 'Cambiar grupo' })).toBeVisible()
})

// ux-wave1-safety S9 (EST M-10): the reason a footer button is off is visible text, reachable without hovering.
test('M-10 «Enviar observación» of a request says what is missing before it turns on', async ({ page }) => {
  await mockAdmin(page)
  await page.goto('/reenrollment')
  await page.getByRole('button', { name: /^#41 / }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Observar', exact: true }).click()
  const send = dialog.getByRole('button', { name: 'Enviar observación' })
  await expect(send).toBeDisabled()
  await expect(dialog.getByRole('status').filter({ hasText: 'Elige el motivo para enviar la observación.' })).toBeVisible()
  await expect(send).toHaveAccessibleDescription('Elige el motivo para enviar la observación.')
  await dialog.getByRole('combobox', { name: 'Motivo' }).click()
  await page.getByRole('option').first().click()
  await expect(dialog.getByRole('status').filter({ hasText: 'Escribe el mensaje para el estudiante (al menos 5 caracteres).' })).toBeVisible()
  await dialog.getByLabel('Mensaje para el estudiante').fill('Presenta tu carnet vigente.')
  await expect(send).toBeEnabled()
  await expect(dialog.getByRole('status').filter({ hasText: 'estudiante (al menos' })).toHaveCount(0)
})

test('M-10 «Marcar como realizada» explains its block in the footer, not only in a title attribute', async ({ page }) => {
  await mockAdmin(page)
  await page.goto('/reenrollment')
  await page.getByRole('button', { name: /^#41 / }).click()
  const dialog = page.getByRole('dialog')
  const complete = dialog.getByRole('button', { name: 'Marcar como realizada' })
  await expect(complete).toBeDisabled()
  const footerReason = dialog.locator('#complete-block-reason')
  await expect(footerReason).toBeVisible()
  await expect(footerReason).not.toBeEmpty()
  await expect(complete).toHaveAccessibleDescription((await footerReason.textContent())?.trim() ?? '')
  await expect(complete).not.toHaveAttribute('title', /.+/)
})
