import { expect, test } from '@playwright/test'
import type { Page, Route } from '@playwright/test'

import { authenticateAdmin } from './support/admin'

const json = (route: Route, data: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) })

const block = (key: string, patch: Record<string, unknown> = {}) => ({
  key, semester: 1, group_code: 'M-1', subject_code: 'ANA', subject_name: 'Anatomía', activity_type: 'theory',
  weekday: 'lunes', start_time: '08:00', end_time: '09:30', teacher_ci: '111', teacher_name: 'Ana Pérez',
  classroom_code: 'COB-ANTIGUO-P1-A2', classroom_name: 'Antiguo / Piso 1 / Aula 2', source_type: 'legacy', ...patch,
})

const blocks = [
  block('a'),
  block('b', { group_code: 'M-2', subject_name: 'Histología', weekday: 'martes', start_time: '10:00', end_time: '11:30' }),
  block('c', { semester: 2, group_code: 'M-1', subject_name: 'Fisiología', teacher_ci: '222', teacher_name: 'Luis Rojas', classroom_code: 'COB-ANTIGUO-P1-A10', classroom_name: 'Antiguo / Piso 1 / Aula 10' }),
  block('d', { semester: 3, group_code: 'T-1', subject_name: 'Bioquímica', teacher_ci: '222', teacher_name: 'Luis Rojas', weekday: 'jueves' }),
]

async function mockSchedules(page: Page) {
  const views: URLSearchParams[] = []
  await authenticateAdmin(page)
  // The academic period is chosen among the existing ones (S4): the active one is the starting point.
  await page.route('**/api/periods', (route) => json(route, { billing: null, academic: { active: 'II/2026', periods: ['II/2026', 'I/2026'] } }))
  await page.addInitScript(() => {
    ;(window as unknown as { __printClasses: string[] }).__printClasses = []
    window.print = () => { (window as unknown as { __printClasses: string[] }).__printClasses.push(document.documentElement.className) }
  })
  await page.route((url) => url.pathname.startsWith('/api/admin/academic-management'), async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname.endsWith('/schedule-view')) {
      views.push(url.searchParams)
      const semester = url.searchParams.get('semester')
      const shown = semester ? blocks.filter((item) => String(item.semester) === semester) : blocks
      const semesters = [1, 2, 3].map((value) => ({ semester: value, groups: [...new Set(blocks.filter((item) => item.semester === value).map((item) => item.group_code))] }))
      return json(route, { academic_period: 'II/2026', source: 'current', reference_date: '2026-12-21', draft_id: null, semesters, blocks: shown })
    }
    return json(route, [])
  })
  return views
}

test('by group only the first semester starts open and the others fold away', async ({ page }, testInfo) => {
  await mockSchedules(page)
  await page.goto('/academic-management')

  await expect(page.getByRole('region', { name: 'Horario de 1.º semestre, grupo M-1' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Horario de 1.º semestre, grupo M-2' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Horario de 2.º semestre, grupo M-1' })).toBeHidden()
  const second = page.getByRole('button', { name: /2\.º semestre/ })
  await expect(second).toBeVisible()
  await second.click()
  await expect(page.getByRole('region', { name: 'Horario de 2.º semestre, grupo M-1' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Horario de 3.º semestre, grupo T-1' })).toBeHidden()
  await page.screenshot({ path: testInfo.outputPath('schedules-by-group.png'), fullPage: true })
})

test('by teacher shows one weekly grid with every class of that person, whatever the group', async ({ page }) => {
  await mockSchedules(page)
  await page.goto('/academic-management')

  await page.getByRole('button', { name: 'Docente', exact: true }).click()
  await expect(page.getByText('Elige un docente para ver su horario.')).toBeVisible()
  await page.getByRole('combobox', { name: 'Docente', exact: true }).click()
  await page.getByRole('option', { name: /Luis Rojas/ }).click()

  const grid = page.getByRole('region', { name: 'Horario de Luis Rojas' })
  await expect(grid).toBeVisible()
  await expect(grid).toContainText('Fisiología')
  await expect(grid).toContainText('Bioquímica')
  await expect(grid).not.toContainText('Anatomía')
  await expect(grid).toContainText('M-1')
  await expect(grid).toContainText('T-1')
  await expect(page.getByRole('region', { name: /grupo M-1/ })).toHaveCount(0)
})

test('by room shows one weekly grid with the classes given in that room', async ({ page }) => {
  await mockSchedules(page)
  await page.goto('/academic-management')

  await page.getByRole('button', { name: 'Aula', exact: true }).click()
  await page.getByRole('combobox', { name: 'Aula', exact: true }).click()
  await page.getByRole('option', { name: 'Antiguo / Piso 1 / Aula 2' }).click()

  const grid = page.getByRole('region', { name: 'Horario del aula Antiguo / Piso 1 / Aula 2' })
  await expect(grid).toContainText('Anatomía')
  await expect(grid).toContainText('Histología')
  await expect(grid).not.toContainText('Fisiología')
})

test('«Imprimir / PDF» prints only the schedule: the menu and filters are hidden in the print layout', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Print layout is checked once')
  await mockSchedules(page)
  await page.goto('/academic-management')
  await page.getByRole('button', { name: 'Docente', exact: true }).click()
  await page.getByRole('combobox', { name: 'Docente', exact: true }).click()
  await page.getByRole('option', { name: /Ana Pérez/ }).click()
  await expect(page.getByRole('region', { name: 'Horario de Ana Pérez' })).toBeVisible()

  await page.getByRole('button', { name: 'Imprimir / PDF' }).click()
  const printed = await page.evaluate(() => (window as unknown as { __printClasses: string[] }).__printClasses)
  expect(printed).toHaveLength(1)
  expect(printed[0]).toContain('printing-schedule')

  await page.evaluate(() => document.documentElement.classList.add('printing-schedule'))
  await page.emulateMedia({ media: 'print' })
  await expect(page.getByRole('region', { name: 'Horario de Ana Pérez' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Descargar Excel' })).toBeHidden()
  await expect(page.getByText('Gestión académica').first()).toBeHidden()
})

test('the period, source, date and semester filters, and the Excel download, keep working', async ({ page }) => {
  const views = await mockSchedules(page)
  await page.goto('/academic-management')

  await expect(page.getByRole('combobox', { name: 'Período' })).toContainText('II/2026')
  await expect(page.getByRole('combobox', { name: 'Fuente' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Descargar Excel' })).toBeEnabled()
  await page.getByRole('combobox', { name: 'Semestre' }).click()
  await page.getByRole('option', { name: /2\.º semestre/ }).click()
  await expect.poll(() => views.at(-1)?.get('semester')).toBe('2')
  await expect(page.getByRole('region', { name: 'Horario de 2.º semestre, grupo M-1' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Horario de 1.º semestre, grupo M-1' })).toHaveCount(0)
})
