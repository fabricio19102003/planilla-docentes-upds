import { expect, test } from '@playwright/test'
import type { Page, Route } from '@playwright/test'

import { authenticateAdmin } from './support/admin'

const json = (route: Route, data: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) })

const entry = (id: number, status: string, start: string, teacher = 'Ana Docente') => ({
  id, teacher_ci: '111', teacher_name: teacher, designation_id: 1, published_schedule_assignment_id: null,
  source_kind: 'legacy', source_key: 'legacy:1', activity_type: 'practice', subject: 'Clínica Médica Integrada', group_code: 'A',
  semester: '5', date: '2020-03-02', scheduled_start: start, scheduled_end: '10:00:00', actual_start: null,
  actual_end: null, academic_hours: 2, status, observation: null, registered_by: 'ADMIN-E2E', created_at: null,
})

/** The select under a filter label; «Año» was spelt «Anio» before. */
const filterSelect = (page: Page, label: RegExp) => page.locator('[data-slot="field"]', { has: page.getByText(label) }).getByRole('combobox')

async function mockPractice(page: Page) {
  const queries: string[] = []
  const entries = [entry(1, 'pending', '08:00:00'), entry(2, 'absent', '09:00:00', 'Luis Docente Con Nombre Largo'), entry(3, 'attended', '10:00:00')]
  await authenticateAdmin(page)
  await page.route((url) => url.pathname.startsWith('/api/practice-attendance'), async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (request.method() === 'PUT') return json(route, entries[0])
    queries.push(`${url.pathname.split('/').pop()}?${url.searchParams.toString()}`)
    if (url.pathname.endsWith('/summary')) {
      return json(route, [{
        teacher_ci: '111', teacher_name: 'Ana Docente', total_scheduled: 3, total_attended: 1, total_absent: 1, total_late: 0,
        total_justified: 0, total_pending: 1, total_hours_scheduled: 6, total_hours_attended: 2, attendance_rate: 50,
      }])
    }
    return json(route, entries)
  })
  return queries
}

test('at 1280 px the day table fits: arrival and departure times and observations are in view', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Desktop widths')
  await page.setViewportSize({ width: 1280, height: 720 })
  await mockPractice(page)
  await page.goto('/practice-attendance')

  const table = page.getByRole('table').first()
  await expect(table).toBeVisible()
  const overflow = await table.evaluate((element) => {
    const scroller = element.parentElement as HTMLElement
    return { scroll: scroller.scrollWidth, client: scroller.clientWidth }
  })
  expect(overflow.scroll).toBeLessThanOrEqual(overflow.client)
  for (const label of ['Hora de llegada de Ana Docente', 'Hora de salida de Ana Docente']) {
    const box = await page.getByLabel(label).first().boundingBox()
    expect(box && box.x + box.width <= 1280).toBe(true)
  }
  const observation = await page.getByRole('button', { name: /sin obs\./ }).first().boundingBox()
  expect(observation && observation.x + observation.width <= 1280).toBe(true)
  await page.screenshot({ path: testInfo.outputPath('practice-day-1280.png'), fullPage: true })
})

test('the day and the month summary are two tabs, the day first', async ({ page }) => {
  await mockPractice(page)
  await page.goto('/practice-attendance')

  const day = page.getByRole('tab', { name: 'Día' })
  const summary = page.getByRole('tab', { name: 'Resumen del mes' })
  await expect(day).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByText('Asistencia del Lunes 2 de Marzo de 2020')).toBeVisible()
  await expect(page.getByText('Resumen por Docente')).toHaveCount(0)

  await summary.click()
  await expect(summary).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByText('Resumen por Docente')).toBeVisible()
  await expect(page.getByText('3 registros')).toBeVisible()
  await expect(page.getByText('Asistencia del Lunes 2 de Marzo de 2020')).toHaveCount(0)

  await day.click()
  await expect(page.getByText('Asistencia del Lunes 2 de Marzo de 2020')).toBeVisible()
})

test('the «×» that clears the date sits inside the field and does not cover its label', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Desktop widths')
  await mockPractice(page)
  await page.goto('/practice-attendance')

  const label = await page.getByText('Fecha específica', { exact: true }).boundingBox()
  const clear = await page.getByRole('button', { name: 'Limpiar fecha' }).boundingBox()
  const field = await page.locator('input[type="date"]').last().boundingBox()
  expect(label && clear && field).toBeTruthy()
  const overlap = !(clear!.x + clear!.width <= label!.x || clear!.x >= label!.x + label!.width || clear!.y + clear!.height <= label!.y || clear!.y >= label!.y + label!.height)
  expect(overlap).toBe(false)
  expect(clear!.y).toBeGreaterThanOrEqual(field!.y)
  expect(clear!.y + clear!.height).toBeLessThanOrEqual(field!.y + field!.height + 1)
})

test('«Desde» and «Hasta» say they replace Mes and Año, and half a range is not sent', async ({ page }) => {
  const queries = await mockPractice(page)
  await page.goto('/practice-attendance')
  await expect(page.getByText('Asistencia del Lunes 2 de Marzo de 2020')).toBeVisible()

  await page.getByLabel('Desde', { exact: true }).fill('2020-03-01')
  await expect(page.getByText('Completa Desde y Hasta: el rango reemplaza a Mes y Año y solo se aplica con las dos fechas.')).toBeVisible()
  await page.waitForTimeout(300)
  expect(queries.filter((query) => query.includes('start_date'))).toEqual([])

  await page.getByLabel('Hasta', { exact: true }).fill('2020-03-15')
  await expect(page.getByText('Se usa el rango Desde–Hasta; Mes y Año no se aplican.')).toBeVisible()
  await expect(filterSelect(page, /^Mes$/)).toBeDisabled()
  await expect(filterSelect(page, /^(Año|Anio)$/)).toBeDisabled()
  await expect.poll(() => queries.some((query) => query.includes('start_date=2020-03-01') && query.includes('end_date=2020-03-15'))).toBe(true)
})

test('with only the month in play there is no hint and Mes and Año can be changed', async ({ page }) => {
  await mockPractice(page)
  await page.goto('/practice-attendance')
  await expect(page.getByText('Asistencia del Lunes 2 de Marzo de 2020')).toBeVisible()

  await expect(page.getByText(/Mes y Año/)).toHaveCount(0)
  await expect(filterSelect(page, /^Mes$/)).toBeEnabled()
  await expect(filterSelect(page, /^(Año|Anio)$/)).toBeEnabled()
})
