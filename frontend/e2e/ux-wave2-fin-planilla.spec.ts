import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

import { authenticateAdmin } from './support/admin'

const NOW = new Date()
const MONTH = NOW.getMonth() + 1
const YEAR = NOW.getFullYear()
const TEACHERS = 60

const pad = (n: number) => String(n).padStart(2, '0')

function teacherTotals() {
  return Array.from({ length: TEACHERS }, (_, index) => {
    const n = index + 1
    return {
      teacher_ci: `T-${pad(n)}`, teacher_name: `DOCENTE ${pad(n)}`, total_base_hours: 40, total_absent_hours: n % 5 === 0 ? 2 : 0,
      total_payable_hours: n % 5 === 0 ? 38 : 40, total_payment: 1000 + n * 10, designation_count: 3, has_biometric: true,
      has_retention: false, retention_amount: 0, final_payment: 1000 + n * 10,
    }
  })
}

function detailRows() {
  return teacherTotals().flatMap((teacher) => ['ANATOMIA', 'FISIOLOGIA', 'HISTOLOGIA'].map((subject, slot) => ({
    teacher_ci: teacher.teacher_ci, teacher_name: teacher.teacher_name, subject, semester: 'PRIMERO', group_code: `M-${slot + 1}`,
    source_kind: 'legacy', source_key: `${teacher.teacher_ci}-${slot}`, activity_kind: 'theory', effective_from: null, effective_to: null,
    base_monthly_hours: 12, absent_hours: 0, payable_hours: 12, rate_per_hour: 70, calculated_payment: 840, has_biometric: true,
    late_count: 0, absent_count: 0, observations: [],
  })))
}

function historyItem(status: string) {
  return {
    id: 1, month: MONTH, year: YEAR, generated_at: '2026-11-21T10:00:00', file_path: 'planilla.xlsx', total_teachers: TEACHERS,
    total_hours: 2400, total_payment: '100000.00', data_status: 'available', status, start_date: `${YEAR}-01-21`,
    end_date: `${YEAR}-02-20`, discount_mode: 'attendance', excluded_days_json: null,
  }
}

interface Mocks {
  planillaStatus?: 'generated' | 'approved' | null
  published?: boolean
}

async function mockPlanilla(page: Page, { planillaStatus = null, published = false }: Mocks = {}) {
  const calls: Record<string, string[]> = { approve: [], publish: [] }
  await authenticateAdmin(page)
  await page.route('**/api/planilla/history', (route) => route.fulfill({ json: planillaStatus ? [historyItem(planillaStatus)] : [] }))
  await page.route('**/api/uploads/biometric/date-range*', (route) => route.fulfill({
    json: { has_data: true, suggested_start: `${YEAR}-01-21`, suggested_end: `${YEAR}-02-20` },
  }))
  await page.route('**/api/planilla/*/*/detail*', (route) => route.fulfill({
    json: {
      month: MONTH, year: YEAR, total_teachers: TEACHERS, total_designations: TEACHERS * 3, total_payment: 100000,
      detail: detailRows(), teacher_totals: teacherTotals(), warnings: [], has_stored_planilla: Boolean(planillaStatus),
    },
  }))
  await page.route('**/api/billing/publication/*/*', (route) => (
    published
      ? route.fulfill({ json: { status: 'published', month: MONTH, year: YEAR, total_teachers: TEACHERS, total_payment: 100000, published_at: '2026-11-28T10:00:00' } })
      : route.fulfill({ status: 404, json: { detail: 'No hay publicación' } })
  ))
  await page.route('**/api/planilla/1/approve', async (route) => {
    calls.approve.push(route.request().method())
    await route.fulfill({ json: { success: true, status: 'approved', planilla_id: 1 } })
  })
  await page.route('**/api/billing/publish', async (route) => {
    calls.publish.push(route.request().method())
    await route.fulfill({ json: { status: 'published', month: MONTH, year: YEAR, total_teachers: TEACHERS, total_payment: 100000, published_at: '2026-11-28T10:00:00' } })
  })
  return calls
}

async function chooseMode(page: Page) {
  await page.getByRole('radio', { name: /Con descuentos por asistencia/ }).click()
}

async function openPlanilla(page: Page, mocks?: Mocks) {
  const calls = await mockPlanilla(page, mocks)
  await page.goto('/planilla')
  // A planilla that exists brings its own calculation mode; only a month without one asks for it.
  if (!mocks?.planillaStatus) await chooseMode(page)
  await expect(page.getByText('DOCENTE 60', { exact: true })).toBeVisible()
  return calls
}

// ── H3: the detail by teacher ─────────────────────────────────────────────────────────────────────

test('the detail lists one row per teacher with the subjects folded, and the amount fits at 1280 px', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await openPlanilla(page)

  const table = page.getByRole('table').filter({ has: page.getByRole('columnheader', { name: /Monto/ }) })
  await expect(page.getByText('ANATOMIA')).toHaveCount(0)

  await page.getByRole('button', { name: 'Ver materias de DOCENTE 60' }).click()
  await expect(page.getByText('ANATOMIA')).toHaveCount(1)
  await expect(page.getByText('FISIOLOGIA')).toHaveCount(1)
  await expect(page.getByRole('button', { name: 'Ver materias de DOCENTE 60' })).toHaveAttribute('aria-expanded', 'true')

  const amount = page.getByRole('button', { name: 'Ajustar monto de DOCENTE 60' })
  const box = await amount.boundingBox()
  expect(box && box.x + box.width <= 1280).toBe(true)
  const overflow = await table.evaluate((element) => {
    const container = element.closest('[data-slot="table-container"]') as HTMLElement
    return container.scrollWidth - container.clientWidth
  })
  expect(overflow).toBeLessThanOrEqual(0)
  await page.getByRole('button', { name: 'Ver materias de DOCENTE 60' }).click()
  await expect(page.getByText('ANATOMIA')).toHaveCount(0)
})

test('the table header stays under the top bar while the detail scrolls', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name.startsWith('mobile'), 'On a phone the table scrolls sideways inside its card.')
  await page.setViewportSize({ width: 1280, height: 720 })
  await openPlanilla(page)

  const header = page.getByRole('columnheader', { name: /Docente/ }).first()
  await expect(header).toHaveCSS('position', 'sticky')
  await header.scrollIntoViewIfNeeded()
  await page.evaluate(() => window.scrollBy(0, 600))
  const box = await header.boundingBox()
  expect(box && box.y >= 40 && box.y <= 90).toBe(true)
})

test('the teachers come in pages of 25, highest amount first, and the page buttons move through them', async ({ page }) => {
  await openPlanilla(page)

  await expect(page.getByText('Página 1 de 3')).toBeVisible()
  await expect(page.getByText('DOCENTE 36', { exact: true })).toBeVisible()
  await expect(page.getByText('DOCENTE 35', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Siguiente' }).click()
  await expect(page.getByText('Página 2 de 3')).toBeVisible()
  await expect(page.getByText('DOCENTE 35', { exact: true })).toBeVisible()
  await expect(page.getByText('DOCENTE 60', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Anterior' }).click()
  await expect(page.getByText('DOCENTE 60', { exact: true })).toBeVisible()
})

test('the columns sort on click and the total row follows the filter', async ({ page }) => {
  await openPlanilla(page)
  const amount = page.getByRole('columnheader', { name: /Monto/ })
  const name = page.getByRole('columnheader', { name: /Docente/ }).first()

  await expect(amount).toHaveAttribute('aria-sort', 'descending')
  await name.getByRole('button').click()
  await expect(name).toHaveAttribute('aria-sort', 'ascending')
  await expect(page.getByText('DOCENTE 01', { exact: true })).toBeVisible()
  await expect(page.getByText('DOCENTE 60', { exact: true })).toHaveCount(0)
  await amount.getByRole('button').click()
  await expect(amount).toHaveAttribute('aria-sort', 'descending')
  await expect(page.getByText('DOCENTE 60', { exact: true })).toBeVisible()

  const total = page.getByRole('row', { name: /^Total/ })
  await expect(total).toContainText('60 docentes')
  await page.getByLabel('Buscar docente por nombre o CI').fill('DOCENTE 6')
  await expect(page.getByText('Página 1 de 1')).toHaveCount(0)
  await expect(total).toContainText('1 docente')
  await expect(total).toContainText('Bs 1.600,00')
})

// ── H3: the table keeps its state while the detail is read again ────────────────────────────────────

test('an opened teacher and the page survive the second read of the detail', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await mockPlanilla(page)
  await page.route((url) => url.pathname.endsWith('/detail') && url.searchParams.has('start_date'), async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500))
    await route.fallback()
  })
  await page.goto('/planilla')
  await chooseMode(page)
  await expect(page.getByText('DOCENTE 60', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Ver materias de DOCENTE 60' }).click()
  await page.getByRole('navigation', { name: 'Páginas del detalle por docente' }).getByRole('button', { name: 'Siguiente' }).click()
  await page.waitForLoadState('networkidle')
  await expect(page.getByText('Página 2 de 3')).toBeVisible()
  await page.getByRole('navigation', { name: 'Páginas del detalle por docente' }).getByRole('button', { name: 'Anterior' }).click()
  await expect(page.getByRole('button', { name: 'Ver materias de DOCENTE 60' })).toHaveAttribute('aria-expanded', 'true')
})

test('the sort, the page and the open rows survive a change of the cutoff date, with a note while it is read', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await openPlanilla(page)
  const pages = page.getByRole('navigation', { name: 'Páginas del detalle por docente' })
  const name = page.getByRole('columnheader', { name: /Docente/ }).first()

  await name.getByRole('button').click()
  await expect(name).toHaveAttribute('aria-sort', 'ascending')
  await pages.getByRole('button', { name: 'Siguiente' }).click()
  await expect(page.getByText('Página 2 de 3')).toBeVisible()
  await page.getByRole('button', { name: 'Ver materias de DOCENTE 30' }).click()
  await expect(page.getByText('ANATOMIA')).toHaveCount(1)

  await page.route((url) => url.pathname.endsWith('/detail') && url.searchParams.get('end_date') === `${YEAR}-02-25`, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500))
    await route.fallback()
  })
  await page.getByLabel('Fecha fin').fill(`${YEAR}-02-25`)

  // While the new read is pending the table stays, with a note, instead of the skeleton.
  await expect(page.getByRole('status', { name: 'Cargando detalle' })).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: 'Actualizando…' })).toBeVisible()
  await expect(page.getByText('Página 2 de 3')).toBeVisible()
  await expect(name).toHaveAttribute('aria-sort', 'ascending')
  await expect(page.getByRole('button', { name: 'Ver materias de DOCENTE 30' })).toHaveAttribute('aria-expanded', 'true')

  await expect(page.getByText('Actualizando…')).toHaveCount(0)
  await expect(page.getByText('Página 2 de 3')).toBeVisible()
  await expect(name).toHaveAttribute('aria-sort', 'ascending')
  await expect(page.getByRole('button', { name: 'Ver materias de DOCENTE 30' })).toHaveAttribute('aria-expanded', 'true')
})

test('D3 sort, page and open row survive the delayed dated second read', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await mockPlanilla(page)
  // The date range arrives late, so the first (undated) read is on screen for seconds before the dated one starts.
  await page.route('**/api/uploads/biometric/date-range*', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 4000))
    await route.fallback()
  })
  let datedReadStarted = false
  await page.route((url) => url.pathname.endsWith('/detail') && url.searchParams.has('start_date'), async (route) => {
    datedReadStarted = true
    await new Promise((resolve) => setTimeout(resolve, 2500))
    await route.fulfill({ json: {
      month: MONTH, year: YEAR, total_teachers: TEACHERS, total_designations: TEACHERS * 3, total_payment: 100000,
      detail: detailRows(), has_stored_planilla: false, warnings: [],
      teacher_totals: teacherTotals().map((teacher) => ({ ...teacher, total_payment: teacher.total_payment + 5, final_payment: teacher.final_payment + 5 })),
    } })
  })
  await page.goto('/planilla')
  await chooseMode(page)
  await expect(page.getByText('DOCENTE 60', { exact: true })).toBeVisible()

  const pages = page.getByRole('navigation', { name: 'Páginas del detalle por docente' })
  const name = page.getByRole('columnheader', { name: /Docente/ }).first()
  await name.getByRole('button').click()
  await pages.getByRole('button', { name: 'Siguiente' }).click()
  await expect(page.getByText('Página 2 de 3')).toBeVisible()
  await page.getByRole('button', { name: 'Ver materias de DOCENTE 30' }).click()
  await expect(page.getByText('ANATOMIA')).toHaveCount(1)
  // All of that happened on the first read: the dated one had not started yet.
  expect(datedReadStarted).toBe(false)

  const row = page.getByRole('row').filter({ hasText: 'DOCENTE 30' }).first()
  await expect(row).toContainText('1.300,00')
  await expect(row).toContainText('1.305,00', { timeout: 15_000 })
  await expect(page.getByText('Actualizando…')).toHaveCount(0)
  await expect(page.getByText('Página 2 de 3')).toBeVisible()
  await expect(name).toHaveAttribute('aria-sort', 'ascending')
  await expect(page.getByRole('button', { name: 'Ver materias de DOCENTE 30' })).toHaveAttribute('aria-expanded', 'true')
})

// ── H3: a change of the calculation mode must not pass for the new figures ───────────────────────────

const FULL_MODE_TOTAL = 120000

/** The read of the «full» mode answers slowly with other figures, so the previous mode's amounts are what stays on screen. */
async function delayFullModeRead(page: Page, delay = 3000) {
  await page.route((url) => url.pathname.endsWith('/detail') && url.searchParams.get('discount_mode') === 'full', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, delay))
    await route.fulfill({ json: {
      month: MONTH, year: YEAR, total_teachers: TEACHERS, total_designations: TEACHERS * 3, total_payment: FULL_MODE_TOTAL,
      detail: detailRows(), teacher_totals: teacherTotals().map((teacher) => ({ ...teacher, total_payment: 2000, final_payment: 2000 })),
      warnings: [], has_stored_planilla: false,
    } })
  })
}

test('after a change of the mode the amounts are dimmed and «Actualizando…» is in view next to them until the new read arrives', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await openPlanilla(page)
  await delayFullModeRead(page)
  const body = page.locator('[aria-busy]')
  await expect(body).toHaveAttribute('aria-busy', 'false')
  await expect.poll(() => body.evaluate((element) => getComputedStyle(element).opacity)).toBe('1')

  await page.getByRole('radio', { name: /Sin descuentos/ }).click()
  await expect(body).toHaveAttribute('aria-busy', 'true')
  await expect.poll(() => body.evaluate((element) => Number(getComputedStyle(element).opacity))).toBeLessThan(1)

  // At the foot of the table the card header is far above the screen: the note is still in view.
  await page.getByRole('navigation', { name: 'Páginas del detalle por docente' }).scrollIntoViewIfNeeded()
  const note = body.getByText('Actualizando…')
  await expect(note).toBeVisible()
  await expect(note).toBeInViewport()

  await expect(body).toHaveAttribute('aria-busy', 'false', { timeout: 10_000 })
  await expect(note).toHaveCount(0)
  await expect.poll(() => body.evaluate((element) => getComputedStyle(element).opacity)).toBe('1')
})

test('the confirmation of Generar never shows the total of the previous mode: it waits for the read of the chosen one', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await openPlanilla(page)
  await delayFullModeRead(page, 2500)

  await page.getByRole('radio', { name: /Sin descuentos/ }).click()
  // While the read of the new mode is pending the old figures are still on screen but nothing can be generated from them.
  await expect(page.locator('[aria-busy]')).toHaveAttribute('aria-busy', 'true')
  await expect(page.getByRole('button', { name: 'Generar Planilla' })).toBeDisabled()
  await expect(page.getByText('Actualizando la vista previa…')).toBeVisible()

  await expect(page.getByRole('button', { name: 'Generar Planilla' })).toBeEnabled({ timeout: 10_000 })
  await page.getByRole('button', { name: 'Generar Planilla' }).click()
  const dialog = page.getByRole('alertdialog', { name: /Generar planilla de Teóricas/ })
  await expect(dialog).toContainText('Sin descuentos')
  await expect(dialog).toContainText('120.000,00')
  await expect(dialog).not.toContainText('100.000,00')
})

test('mode A to B to A quickly: Generar shows the total of A, never the one of B', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await openPlanilla(page)
  // B is read slowly; A is already cached when the user comes back to it.
  await page.route((url) => url.pathname.endsWith('/detail') && url.searchParams.get('discount_mode') === 'full', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 2500))
    // The page may have dropped the read already when the user went back to A.
    await route.fulfill({ json: {
      month: MONTH, year: YEAR, total_teachers: TEACHERS, total_designations: TEACHERS * 3, total_payment: FULL_MODE_TOTAL,
      detail: detailRows(), teacher_totals: teacherTotals().map((teacher) => ({ ...teacher, total_payment: 2000, final_payment: 2000 })),
      warnings: [], has_stored_planilla: false,
    } }).catch(() => undefined)
  })

  await page.getByRole('radio', { name: /Sin descuentos/ }).click()
  await page.getByRole('radio', { name: /Con descuentos por asistencia/ }).click()
  await expect(page.getByRole('button', { name: 'Generar Planilla' })).toBeEnabled()
  // Let B's slow answer arrive (if the page asked for it at all): it must not replace the figures of A.
  await page.waitForTimeout(3500)
  await expect(page.getByRole('button', { name: 'Generar Planilla' })).toBeEnabled()
  await page.getByRole('button', { name: 'Generar Planilla' }).click()
  const dialog = page.getByRole('alertdialog', { name: /Generar planilla de Teóricas/ })
  await expect(dialog).toContainText('Con descuentos')
  await expect(dialog).toContainText('100.000,00')
  await expect(dialog).not.toContainText('120.000,00')
})

test('when the teachers change under the table the page goes back to the last valid one and gone teachers are not kept open', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await openPlanilla(page)
  const pages = page.getByRole('navigation', { name: 'Páginas del detalle por docente' })

  // Highest amount first: page 3 holds DOCENTE 10 to 01.
  await pages.getByRole('button', { name: 'Siguiente' }).click()
  await pages.getByRole('button', { name: 'Siguiente' }).click()
  await expect(page.getByText('Página 3 de 3')).toBeVisible()
  await page.getByRole('button', { name: 'Ver materias de DOCENTE 05' }).click()
  await expect(page.getByRole('button', { name: 'Ver materias de DOCENTE 05' })).toHaveAttribute('aria-expanded', 'true')

  // A new read without the first 20 teachers: two pages left.
  await page.route((url) => url.pathname.endsWith('/detail') && url.searchParams.get('end_date') === `${YEAR}-02-25`, (route) => {
    const kept = (item: { teacher_ci: string }) => Number(item.teacher_ci.slice(2)) > 20
    return route.fulfill({ json: {
      month: MONTH, year: YEAR, total_teachers: 40, total_designations: 120, total_payment: 50000,
      detail: detailRows().filter(kept), teacher_totals: teacherTotals().filter(kept), warnings: [], has_stored_planilla: false,
    } })
  })
  await page.getByLabel('Fecha fin').fill(`${YEAR}-02-25`)
  await expect(page.getByText('Página 2 de 2')).toBeVisible()
  await expect(page.getByText('DOCENTE 21', { exact: true })).toBeVisible()

  // The teachers come back: DOCENTE 05 is not open any more.
  await page.getByLabel('Fecha fin').fill(`${YEAR}-02-26`)
  await expect(page.getByText('Página 2 de 3')).toBeVisible()
  await pages.getByRole('button', { name: 'Siguiente' }).click()
  await expect(page.getByRole('button', { name: 'Ver materias de DOCENTE 05' })).toHaveAttribute('aria-expanded', 'false')
})

test('the previous detail behaviour holds: search, selection of the whole list and the adjustment of an amount', async ({ page }) => {
  await openPlanilla(page, { planillaStatus: 'approved', published: true })

  await page.getByLabel('Buscar docente por nombre o CI').fill('DOCENTE 07')
  await expect(page.getByText('DOCENTE 07', { exact: true })).toBeVisible()
  await expect(page.getByText('DOCENTE 08', { exact: true })).toHaveCount(0)
  await page.getByLabel('Buscar docente por nombre o CI').fill('')

  await page.getByRole('checkbox', { name: /Seleccionar todos/ }).click()
  await expect(page.getByText('60 seleccionado(s)')).toBeVisible()

  await page.getByRole('button', { name: 'Ajustar monto de DOCENTE 60' }).click()
  await expect(page.getByLabel('Monto del ajuste de DOCENTE 60')).toBeVisible()
})

test('the planilla detail fits a phone: folded rows, the amount reachable and no overflow of the page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openPlanilla(page)

  await expect(page.getByRole('button', { name: 'Ajustar monto de DOCENTE 60' })).toBeVisible()
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(0)
})

// ── H14: approval next to the data ────────────────────────────────────────────────────────────────

test('a planilla already generated folds the generator and a click brings it back', async ({ page }) => {
  await openPlanilla(page, { planillaStatus: 'generated' })

  await expect(page.getByRole('button', { name: 'Generar Planilla' })).toHaveCount(0)
  const unfold = page.getByRole('button', { name: /Generar de nuevo/ })
  await expect(unfold).toHaveAttribute('aria-expanded', 'false')
  await unfold.click()
  await expect(page.getByRole('button', { name: 'Generar Planilla' })).toBeVisible()
  await expect(unfold).toHaveAttribute('aria-expanded', 'true')
})

test('without a planilla for the month the generator stays open as before', async ({ page }) => {
  await openPlanilla(page)

  await expect(page.getByRole('button', { name: 'Generar Planilla' })).toBeVisible()
  await expect(page.getByRole('button', { name: /Generar de nuevo/ })).toHaveCount(0)
})

test('the approval actions sit in a bar over the detail that stays in view while scrolling', async ({ page }, testInfo) => {
  const desktop = !testInfo.project.name.startsWith('mobile')
  await page.setViewportSize(desktop ? { width: 1280, height: 720 } : { width: 390, height: 844 })
  const calls = await openPlanilla(page, { planillaStatus: 'generated' })

  const approve = page.getByRole('button', { name: 'Aprobar', exact: true })
  const reject = page.getByRole('button', { name: 'Rechazar', exact: true })
  await expect(approve).toHaveCount(1)
  await expect(reject).toHaveCount(1)
  const detailTitle = page.getByText('Detalle por Docente', { exact: true })
  const [approveBox, titleBox] = await Promise.all([approve.boundingBox(), detailTitle.boundingBox()])
  expect(approveBox && titleBox && approveBox.y < titleBox.y && titleBox.y - approveBox.y < 200).toBe(true)

  // On a phone the bar keeps its place over the detail instead of covering the small screen.
  if (desktop) {
    await page.evaluate(() => window.scrollBy(0, 1500))
    const stuck = await approve.boundingBox()
    expect(stuck && stuck.y >= 40 && stuck.y + stuck.height <= 720).toBe(true)
  } else {
    await approve.scrollIntoViewIfNeeded()
  }

  await approve.click()
  await page.getByRole('alertdialog', { name: /Aprobar planilla de Teóricas/ }).getByRole('button', { name: 'Aprobar' }).click()
  await expect.poll(() => calls.approve).toEqual(['POST'])
})

test('an approved planilla offers publishing from the same bar, and a published one offers to unpublish', async ({ page }) => {
  const calls = await openPlanilla(page, { planillaStatus: 'approved' })

  await expect(page.getByRole('button', { name: 'Aprobar', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Publicar para Docentes' }).click()
  await page.getByRole('alertdialog', { name: /Publicar planilla de Teóricas/ }).getByRole('button', { name: 'Publicar', exact: true }).click()
  await expect.poll(() => calls.publish).toEqual(['POST'])
})

test('a published planilla shows Despublicar in the bar and no approval buttons', async ({ page }) => {
  await openPlanilla(page, { planillaStatus: 'approved', published: true })

  await expect(page.getByRole('button', { name: 'Despublicar' })).toHaveCount(1)
  await expect(page.getByRole('button', { name: 'Aprobar', exact: true })).toHaveCount(0)
})

test('with pending manual adjustments the generator opens by itself so they are not hidden', async ({ page }) => {
  await openPlanilla(page, { planillaStatus: 'generated' })

  await page.getByRole('button', { name: 'Ajustar monto de DOCENTE 60' }).click()
  await page.getByLabel('Monto del ajuste de DOCENTE 60').fill('1500')
  await page.getByLabel('Motivo del ajuste de DOCENTE 60').fill('Reemplazo')
  await page.getByRole('button', { name: 'Confirmar ajuste' }).click()

  await expect(page.getByRole('button', { name: 'Generar Planilla' })).toBeVisible()
  await expect(page.getByText('1 ajuste(s) de monto pendiente(s)')).toBeVisible()
})
