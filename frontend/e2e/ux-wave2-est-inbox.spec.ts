import { expect, test, type Page } from '@playwright/test'

import { mockInbox, staff } from './support/reenrollment-inbox'

// UX wave 2 (S3, S5) · EST A-1 the list gets the screen, A-2 sort and bulk assignment, A-3 slim sheet header,
// A-4 the block reason and the observe form are one click away.

test.describe.configure({ timeout: 60_000 })

// A render crash leaves a blank page; say why in the report instead of timing out on the first locator.
test.beforeEach(({ page }) => { page.on('pageerror', (error) => console.log(`PAGEERROR ${error.message}`)) })

const desktopOnly = (name: string) => name !== 'desktop-chromium'

async function openTable(page: Page) {
  await page.goto('/reenrollment')
  await page.getByRole('button', { name: 'Tabla' }).click()
  await expect(page.getByRole('button', { name: /^Estudiante 01 Mamani$/ })).toBeVisible()
}

// ── A-1 · the list is most of the screen ─────────────────────────────────────────────────────────

for (const size of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
  for (const view of ['Tabla', 'Tablero']) {
    test(`A-1 the ${view.toLowerCase()} takes at least 60 % of the screen height at ${size.width}x${size.height}`, async ({ page }, testInfo) => {
      test.skip(desktopOnly(testInfo.project.name), 'Desktop layout')
      await page.setViewportSize(size)
      await mockInbox(page)
      await page.goto('/reenrollment')
      await page.getByRole('button', { name: view }).click()
      const list = view === 'Tabla' ? page.getByRole('region', { name: 'Solicitudes de rematrícula' }) : page.getByRole('group', { name: 'Tablero de solicitudes' })
      await expect(list).toBeVisible()
      await expect(page.getByText('Estudiante 01 Mamani').first()).toBeVisible()
      // The table is measured with its pagination footer (the whole list card); the board has no footer.
      const box = (await (view === 'Tabla' ? list.locator('xpath=..') : list).boundingBox())!
      expect(box.height / size.height).toBeGreaterThanOrEqual(0.6)
      // The page itself does not scroll: the list scrolls inside its own container.
      expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1)).toBe(true)
    })
  }
}

// With the counters of production (four digits) the chips and the toggle still share one line.
for (const view of ['Tabla', 'Tablero']) {
  test(`A-1 at 1280x720 the ${view.toLowerCase()} keeps 60 % of the height with production-size counters`, async ({ page }, testInfo) => {
    test.skip(desktopOnly(testInfo.project.name), 'Desktop layout')
    await page.setViewportSize({ width: 1280, height: 720 })
    await mockInbox(page)
    await page.route('**/api/admin/reenrollment/windows/1/metrics', (route) => route.fulfill({ json: {
      window_id: 1, term_code: 'I/2026', total: 2342, by_status: { pendiente: 2303, observada: 10, realizada: 29, anulada: 0 },
      pending_by_payment: { al_dia: 1500, no_al_dia: 803, sin_configurar: 0 }, pending_unassigned: 2303, open_by_assignee: [],
      completed_per_day: [], median_hours_to_handle: 12.5, by_semester: [],
    } }))
    await page.goto('/reenrollment')
    await page.getByRole('button', { name: view }).click()
    await expect(page.getByText('Estudiante 01 Mamani').first()).toBeVisible()
    const list = view === 'Tabla' ? page.getByRole('region', { name: 'Solicitudes de rematrícula' }).locator('xpath=..') : page.getByRole('group', { name: 'Tablero de solicitudes' })
    const box = (await list.boundingBox())!
    expect(box.height / 720).toBeGreaterThanOrEqual(0.6)
    // The chips and the charts toggle are one line: the toggle does not drop under the chips.
    const toggle = (await page.getByRole('button', { name: /Ver gráficos y carga por responsable/ }).boundingBox())!
    const chip = (await page.getByText('Pendientes', { exact: true }).first().boundingBox())!
    expect(toggle.y).toBeLessThan(chip.y + chip.height)
  })
}

// The ratio must hold for ANY counter values, not for one mix: a mid-term mix and a worst case with five digits everywhere.
const metricsFor = (by_status: Record<string, number>, median_hours_to_handle: number, pending_unassigned: number) => ({
  window_id: 1, term_code: 'I/2026', total: Object.values(by_status).reduce((sum, value) => sum + value, 0), by_status,
  pending_by_payment: { al_dia: 600, no_al_dia: 500, sin_configurar: 0 }, pending_unassigned, open_by_assignee: [],
  completed_per_day: [], median_hours_to_handle, by_semester: [],
})
const MID_TERM = metricsFor({ pendiente: 1100, observada: 150, realizada: 1050, anulada: 42 }, 130, 1100)
const WORST_CASE = metricsFor({ pendiente: 12500, observada: 12340, realizada: 11999, anulada: 10450 }, 300, 12500)
const indicators = (page: Page) => page.locator('dl[aria-label^="Indicadores de"]')

for (const view of ['Tabla', 'Tablero']) {
  test(`A-1 at 1280x720 the ${view.toLowerCase()} keeps 60 % of the height with mid-term four-digit counters`, async ({ page }, testInfo) => {
    test.skip(desktopOnly(testInfo.project.name), 'Desktop layout')
    await page.setViewportSize({ width: 1280, height: 720 })
    await mockInbox(page)
    await page.route('**/api/admin/reenrollment/windows/1/metrics', (route) => route.fulfill({ json: {
      window_id: 1, term_code: 'I/2026', total: 2342, by_status: { pendiente: 1100, observada: 150, realizada: 1050, anulada: 42 },
      pending_by_payment: { al_dia: 600, no_al_dia: 500, sin_configurar: 0 }, pending_unassigned: 1100, open_by_assignee: [],
      completed_per_day: [], median_hours_to_handle: 130, by_semester: [],
    } }))
    await page.goto('/reenrollment')
    await page.getByRole('button', { name: view }).click()
    await expect(page.getByText('Estudiante 01 Mamani').first()).toBeVisible()
    const list = view === 'Tabla' ? page.getByRole('region', { name: 'Solicitudes de rematrícula' }).locator('xpath=..') : page.getByRole('group', { name: 'Tablero de solicitudes' })
    expect((await list.boundingBox())!.height / 720).toBeGreaterThanOrEqual(0.6)
  })
}

for (const [name, metrics] of [['mid-term', MID_TERM], ['worst-case', WORST_CASE]] as const) {
  for (const size of [{ width: 1280, height: 720 }, { width: 1440, height: 900 }]) {
    for (const view of ['Tabla', 'Tablero']) {
      for (const theme of ['light', 'dark']) {
        test(`A-1 ${name} counters: the ${view.toLowerCase()} keeps 60 % at ${size.width}x${size.height} in the ${theme} theme and the chips stay on one line`, async ({ page }, testInfo) => {
          test.skip(desktopOnly(testInfo.project.name), 'Desktop layout')
          await page.setViewportSize(size)
          await mockInbox(page)
          await page.route('**/api/admin/reenrollment/windows/1/metrics', (route) => route.fulfill({ json: metrics }))
          await page.goto('/reenrollment')
          await page.evaluate((on) => document.documentElement.classList.toggle('dark', on), theme === 'dark')
          await page.getByRole('button', { name: view }).click()
          await expect(page.getByText('Estudiante 01 Mamani').first()).toBeVisible()
          const list = view === 'Tabla' ? page.getByRole('region', { name: 'Solicitudes de rematrícula' }).locator('xpath=..') : page.getByRole('group', { name: 'Tablero de solicitudes' })
          expect((await list.boundingBox())!.height / size.height).toBeGreaterThanOrEqual(0.6)

          // One line: every value sits on the same row, the toggle shares it, and no value is cut by the toggle or the edge.
          const values = await indicators(page).getByRole('definition').evaluateAll((nodes) => nodes.map((node) => {
            const box = node.getBoundingClientRect()
            return { top: box.top, bottom: box.bottom, right: box.right, cut: node.scrollWidth > node.clientWidth }
          }))
          expect(values).toHaveLength(6)
          expect(Math.max(...values.map((value) => value.top)) - Math.min(...values.map((value) => value.top))).toBeLessThan(4)
          expect(values.some((value) => value.cut)).toBe(false)
          const toggle = (await page.getByRole('button', { name: /Ver gráficos y carga por responsable/ }).boundingBox())!
          expect(toggle.y).toBeLessThan(values[0].bottom)
          expect(toggle.y + toggle.height).toBeGreaterThan(values[0].top)
          expect(Math.max(...values.map((value) => value.right))).toBeLessThanOrEqual(toggle.x)
        })
      }
    }
  }
}

test('A-1 from the lg breakpoint (1024 px) the chips still stay on one line with five-digit values: the labels give way, the values do not', async ({ page }, testInfo) => {
  test.skip(desktopOnly(testInfo.project.name), 'Desktop layout')
  await page.setViewportSize({ width: 1024, height: 768 })
  await mockInbox(page)
  await page.route('**/api/admin/reenrollment/windows/1/metrics', (route) => route.fulfill({ json: WORST_CASE }))
  await page.goto('/reenrollment')
  const values = indicators(page).getByRole('definition')
  await expect(values).toHaveText(['12500', '12340', '11999', '10450', '12500', '12,5 días'])
  const boxes = await values.evaluateAll((nodes) => nodes.map((node) => ({ top: node.getBoundingClientRect().top, cut: node.scrollWidth > node.clientWidth })))
  expect(Math.max(...boxes.map((box) => box.top)) - Math.min(...boxes.map((box) => box.top))).toBeLessThan(4)
  expect(boxes.some((box) => box.cut)).toBe(false)
  // The full label stays reachable when the visible one is cut.
  await expect(indicators(page).locator('div').first()).toHaveAttribute('title', 'Pendientes: 12500')
})

test('A-1 a cut Mediana label still has «label: value» in its tooltip', async ({ page }, testInfo) => {
  test.skip(desktopOnly(testInfo.project.name), 'Desktop layout')
  await page.setViewportSize({ width: 1024, height: 768 })
  await mockInbox(page)
  await page.route('**/api/admin/reenrollment/windows/1/metrics', (route) => route.fulfill({ json: WORST_CASE }))
  await page.goto('/reenrollment')
  await expect(indicators(page).locator(':scope > div').nth(5)).toHaveAttribute('title', /Mediana de atención: 12,5 días/)
})

// At 1440x900 there is room for the full labels with mid-term counters, so none of them may be cut (a cut label hides what the number counts).
for (const [name, metrics] of [['mid-term', MID_TERM], ['five-digit', WORST_CASE]] as const) {
  for (const theme of ['light', 'dark']) {
    test(`A-1 at 1440x900 with ${name} counters no chip label is truncated in the ${theme} theme`, async ({ page }, testInfo) => {
      test.skip(desktopOnly(testInfo.project.name), 'Desktop layout')
      await page.setViewportSize({ width: 1440, height: 900 })
      await mockInbox(page)
      await page.route('**/api/admin/reenrollment/windows/1/metrics', (route) => route.fulfill({ json: metrics }))
      await page.goto('/reenrollment')
      await page.evaluate((on) => document.documentElement.classList.toggle('dark', on), theme === 'dark')
      const labels = indicators(page).getByRole('term')
      await expect(labels).toHaveCount(6)
      const cut = await labels.evaluateAll((nodes) => nodes.map((node) => ({
        text: Array.from(node.childNodes).map((child) => (child instanceof HTMLElement && getComputedStyle(child).position === 'absolute' ? '' : child.textContent)).join(''),
        scroll: node.scrollWidth, client: node.clientWidth,
      })).filter((label) => label.scroll > label.client))
      expect(cut).toEqual([])
      // The values stay exact next to their labels.
      await expect(indicators(page).getByRole('definition')).toHaveCount(6)
    })
  }
}

// The other end: once the bar is wide enough the full labels come back, and then they fit.
test('A-1 at 1600x900 with five-digit counters the full labels are shown and none is truncated', async ({ page }, testInfo) => {
  test.skip(desktopOnly(testInfo.project.name), 'Desktop layout')
  await page.setViewportSize({ width: 1600, height: 900 })
  await mockInbox(page)
  await page.route('**/api/admin/reenrollment/windows/1/metrics', (route) => route.fulfill({ json: WORST_CASE }))
  await page.goto('/reenrollment')
  await expect(indicators(page).getByText('Pendientes sin asignar', { exact: true })).toBeVisible()
  await expect(indicators(page).getByText('Mediana de atención', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /Ver gráficos y carga por responsable/ })).toContainText('y carga por responsable')
  expect(await indicators(page).getByRole('term').evaluateAll((nodes) => nodes.filter((node) => node.scrollWidth > node.clientWidth).length)).toBe(0)
})

test('A-1 at 390 px every counter is shown without sideways scroll, even with five-digit values', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await mockInbox(page)
  await page.route('**/api/admin/reenrollment/windows/1/metrics', (route) => route.fulfill({ json: WORST_CASE }))
  await page.goto('/reenrollment')
  const values = indicators(page).getByRole('definition')
  await expect(values).toHaveText(['12500', '12340', '11999', '10450', '12500', '12,5 días'])
  for (const value of await values.all()) {
    await expect(value).toBeVisible()
    const box = (await value.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(390)
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
})

test('A-1 previous behaviour: the six indicators, the five filters and the charts toggle are still there', async ({ page }, testInfo) => {
  test.skip(desktopOnly(testInfo.project.name), 'Desktop layout')
  await page.setViewportSize({ width: 1280, height: 720 })
  await mockInbox(page)
  await page.goto('/reenrollment')
  await page.getByRole('button', { name: 'Tabla' }).click()
  for (const label of ['Pendientes', 'Observadas', 'Realizadas', 'Anuladas', 'Pendientes sin asignar', 'Mediana de atención']) {
    await expect(page.getByText(label, { exact: true }).first()).toBeVisible()
  }
  for (const label of ['Estado', 'Semestre', 'Grupo', 'Nacionalidad', 'Responsable', 'Buscar']) {
    await expect(page.getByLabel(label, { exact: true }).first()).toBeVisible()
  }
  await expect(page.getByRole('button', { name: /Ver gráficos y carga por responsable/ })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Exportar Excel' })).toBeVisible()
})

// ── A-2 · sort ───────────────────────────────────────────────────────────────────────────────────

test('A-2 previous behaviour: the first request of the table carries no sort', async ({ page }) => {
  const mock = await mockInbox(page)
  await openTable(page)
  const listed = mock.urls.filter((url) => url.pathname.endsWith('/requests') && url.searchParams.get('page_size') === '25')
  expect(listed.length).toBeGreaterThan(0)
  expect(listed.every((url) => !url.searchParams.has('sort') && !url.searchParams.has('dir'))).toBe(true)
})

test('A-2 the headings Enviada, Semestre, Pago and Estudiante sort on the server and say which one is in force', async ({ page }) => {
  const mock = await mockInbox(page)
  await openTable(page)
  const last = () => mock.urls.filter((url) => url.pathname.endsWith('/requests') && url.searchParams.get('page_size') === '25').at(-1)!
  // Without a choice the server lists the oldest first, which reads as «Enviada» ascending.
  await expect(page.getByRole('columnheader', { name: 'Enviada' })).toHaveAttribute('aria-sort', 'ascending')

  await page.getByRole('button', { name: 'Enviada' }).click()
  await expect.poll(() => [last().searchParams.get('sort'), last().searchParams.get('dir')]).toEqual(['submitted', 'desc'])
  await expect(page.getByRole('columnheader', { name: 'Enviada' })).toHaveAttribute('aria-sort', 'descending')

  await page.getByRole('button', { name: 'Semestre', exact: true }).click()
  await expect.poll(() => [last().searchParams.get('sort'), last().searchParams.get('dir')]).toEqual(['semester', 'asc'])
  await expect(page.getByRole('columnheader', { name: 'Semestre' })).toHaveAttribute('aria-sort', 'ascending')
  await expect(page.getByRole('columnheader', { name: 'Enviada' })).toHaveAttribute('aria-sort', 'none')

  await page.getByRole('button', { name: 'Semestre', exact: true }).click()
  await expect.poll(() => last().searchParams.get('dir')).toBe('desc')

  await page.getByRole('button', { name: 'Pago' }).click()
  await expect.poll(() => [last().searchParams.get('sort'), last().searchParams.get('dir')]).toEqual(['payment', 'asc'])
  await page.getByRole('button', { name: 'Estudiante', exact: true }).click()
  await expect.poll(() => last().searchParams.get('sort')).toBe('student')
  expect(last().searchParams.get('page')).toBe('1')
})

// ── A-2 · bulk selection ─────────────────────────────────────────────────────────────────────────

test('A-2 marking rows shows the bar, «Tomar selección» takes them in one call and says what happened', async ({ page }) => {
  const mock = await mockInbox(page)
  await openTable(page)
  await expect(page.getByRole('region', { name: 'Selección de solicitudes' })).toHaveCount(0)

  await page.getByRole('checkbox', { name: 'Seleccionar a Estudiante 01 Mamani' }).check()
  await page.getByRole('checkbox', { name: 'Seleccionar a Estudiante 03 Mamani' }).check()
  const bar = page.getByRole('region', { name: 'Selección de solicitudes' })
  await expect(bar).toContainText('2 solicitudes seleccionadas')

  await bar.getByRole('button', { name: 'Tomar selección' }).click()
  await expect.poll(() => mock.bulk).toEqual([{ request_ids: [41, 43], user_id: 1 }])
  await expect(page.getByRole('status').filter({ hasText: 'Tomaste 2 solicitudes.' })).toBeVisible()
  await expect(bar).toHaveCount(0)
  await expect(page.getByRole('checkbox', { name: 'Seleccionar a Estudiante 01 Mamani' })).not.toBeChecked()
})

test('A-2 «Asignar a…» hands the selection to a colleague', async ({ page }) => {
  const mock = await mockInbox(page)
  await openTable(page)
  await page.getByRole('checkbox', { name: 'Seleccionar la página' }).check()
  const bar = page.getByRole('region', { name: 'Selección de solicitudes' })
  await expect(bar).toContainText('25 solicitudes seleccionadas')

  await bar.getByRole('combobox', { name: 'Asignar a…' }).click()
  await page.getByRole('option', { name: staff[1].full_name }).click()
  await expect.poll(() => mock.bulk.length).toBe(1)
  expect(mock.bulk[0].user_id).toBe(2)
  expect(mock.bulk[0].request_ids).toHaveLength(25)
  await expect(page.getByRole('status').filter({ hasText: 'Asignaste 25 solicitudes a Colega Registro.' })).toBeVisible()
})

test('A-2 a row the server could not assign says so and stays selected to retry', async ({ page }) => {
  await mockInbox(page, { bulkFails: [42] })
  await openTable(page)
  await page.getByRole('checkbox', { name: 'Seleccionar a Estudiante 01 Mamani' }).check()
  await page.getByRole('checkbox', { name: 'Seleccionar a Estudiante 02 Mamani' }).check()
  await page.getByRole('button', { name: 'Tomar selección' }).click()

  await expect(page.getByRole('status').filter({ hasText: 'Tomaste 1 solicitud. No se pudo: #42 (Solicitud de rematrícula no encontrada).' })).toBeVisible()
  await expect(page.getByRole('checkbox', { name: 'Seleccionar a Estudiante 02 Mamani' })).toBeChecked()
  await expect(page.getByRole('checkbox', { name: 'Seleccionar a Estudiante 01 Mamani' })).not.toBeChecked()
  await expect(page.getByRole('region', { name: 'Selección de solicitudes' })).toContainText('1 solicitud seleccionada')
})

test('A-2 «Limpiar» and a change of filter drop the selection', async ({ page }) => {
  await mockInbox(page)
  await openTable(page)
  await page.getByRole('checkbox', { name: 'Seleccionar a Estudiante 01 Mamani' }).check()
  await page.getByRole('button', { name: 'Limpiar' }).click()
  await expect(page.getByRole('region', { name: 'Selección de solicitudes' })).toHaveCount(0)

  await page.getByRole('checkbox', { name: 'Seleccionar a Estudiante 01 Mamani' }).check()
  // Below 1280 px the filters sit behind «Filtros» (wave 3 M-14).
  const folded = page.getByRole('button', { name: /^Filtros/ })
  if (await folded.isVisible()) await folded.click()
  await page.getByRole('combobox', { name: 'Semestre', exact: true }).click()
  // The popup is ready once it focuses the current value: a click before that closes it without choosing.
  await expect(page.getByRole('option', { name: 'Todos' })).toBeFocused()
  await page.getByRole('option', { name: 'Semestre 3' }).click()
  await expect(page.getByRole('region', { name: 'Selección de solicitudes' })).toHaveCount(0)
})

test('A-2 the bar fits the screen and the page does not scroll sideways', async ({ page }) => {
  await mockInbox(page)
  await openTable(page)
  await page.getByRole('checkbox', { name: 'Seleccionar la página' }).check()
  const bar = page.getByRole('region', { name: 'Selección de solicitudes' })
  await expect(bar.getByRole('button', { name: 'Tomar selección' })).toBeVisible()
  const box = (await bar.boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width + 1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
})

test('A-2 a card of the board has its own «Tomar» and the single endpoint still takes it', async ({ page }) => {
  const mock = await mockInbox(page, { rows: 3 })
  await page.goto('/reenrollment')
  const card = page.getByRole('article', { name: /Solicitud 41 de Estudiante 01/ })
  await card.getByRole('button', { name: 'Tomar' }).click()
  await expect.poll(() => mock.singles).toEqual([{ id: 41, user_id: 1 }])
})

test('A-2 previous behaviour: the sheet still takes a request with «Tomar» through the single endpoint', async ({ page }) => {
  const mock = await mockInbox(page, { rows: 3 })
  await page.goto('/reenrollment')
  await page.getByRole('button', { name: /^#41 / }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Tomar' }).click()
  await expect.poll(() => mock.singles).toEqual([{ id: 41, user_id: 1 }])
})

// ── A-3 · the sheet header ───────────────────────────────────────────────────────────────────────

test('A-3 the sheet header no longer repeats Pago and Migración and leaves room for the content', async ({ page }, testInfo) => {
  await page.setViewportSize(testInfo.project.name === 'desktop-chromium' ? { width: 1280, height: 720 } : { width: 393, height: 851 })
  await mockInbox(page, { rows: 3 })
  await page.goto('/reenrollment')
  await page.getByRole('button', { name: /^#41 / }).click()
  const dialog = page.getByRole('dialog')
  const header = dialog.locator('[data-slot="sheet-header"]')
  await expect(header.getByRole('heading', { name: 'Valeria Mamani Quispe' })).toBeVisible()

  const facts = header.getByRole('list', { name: 'Datos clave' })
  await expect(facts).toContainText('Semestre')
  await expect(facts).toContainText('T-02 · Tarde')
  await expect(facts).toContainText('Sin beca')
  await expect(facts).not.toContainText('Pago')
  await expect(facts).not.toContainText('Migración')
  // The state of both is still in the header, once each, as a coloured badge.
  await expect(header.getByText('Con pagos pendientes')).toHaveCount(1)
  await expect(header.getByText('No regularizado')).toHaveCount(1)

  const height = (await header.boundingBox())!.height
  const viewport = page.viewportSize()!.height
  expect(height / viewport).toBeLessThanOrEqual(testInfo.project.name === 'desktop-chromium' ? 0.34 : 0.4)
  // Responsable, with its two controls, is a single row on a wide screen.
  const responsible = header.getByRole('group', { name: 'Responsable' })
  await expect(responsible.getByRole('combobox', { name: 'Asignar a' })).toBeVisible()
  if (testInfo.project.name === 'desktop-chromium') expect((await responsible.boundingBox())!.height).toBeLessThanOrEqual(60)
})

// ── A-4 · from the block reason to where it is solved ────────────────────────────────────────────

test('A-4 the missing-groups reason of the footer is a button that takes you to «Materias y grupos»', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await mockInbox(page, { rows: 3, detail: { unscheduled: true, regularizado: true, payment: { status: 'al_dia', reasons: [], manual_review: [], last_import_at: null } } })
  await page.goto('/reenrollment')
  await page.getByRole('button', { name: /^#41 / }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('status').filter({ hasText: 'Asigna grupo a las 1 materia(s)' })).toBeVisible()
  const section = dialog.getByRole('region', { name: 'Materias y grupos' })
  await expect(section).not.toBeInViewport({ ratio: 0.5 })

  await dialog.getByRole('button', { name: 'Ir a asignar grupos' }).click()
  await expect(section).toBeInViewport({ ratio: 0.3 })
  await expect(dialog.getByRole('button', { name: 'Marcar como realizada' })).toBeDisabled()
})

test('A-4 «Observar» takes you to the form and the footer says why «Enviar observación» is off', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await mockInbox(page, { rows: 3 })
  await page.goto('/reenrollment')
  await page.getByRole('button', { name: /^#41 / }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Observar' }).click()

  const form = dialog.getByRole('region', { name: 'Observar solicitud' })
  await expect(form).toBeInViewport({ ratio: 0.6 })
  await expect(dialog.getByRole('button', { name: 'Enviar observación' })).toBeDisabled()
  await expect(dialog.getByText('Elige el motivo para enviar la observación.')).toBeVisible()
})

test('A-4 previous behaviour: cancelling the observation hides the form and brings back «Marcar como realizada»', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await mockInbox(page, { rows: 3 })
  await page.goto('/reenrollment')
  await page.getByRole('button', { name: /^#41 / }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Observar' }).click()
  await dialog.getByRole('button', { name: 'Cancelar' }).click()
  await expect(dialog.getByRole('region', { name: 'Observar solicitud' })).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: 'Marcar como realizada' })).toBeVisible()
})
