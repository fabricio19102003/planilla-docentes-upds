import { expect, test } from '@playwright/test'
import type { Page, Route } from '@playwright/test'

import { authenticateAdmin } from './support/admin'

const json = (route: Route, data: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) })

const subject = (id: number, name: string) => ({ id, subject_id: id, code: `MED ${String(id).padStart(4, '0')}`, name, theory_hours: 40, practice_hours: 20, credits: 4, is_elective: false })
const plan = {
  id: 1, code: 'MED-510-01', name: 'Medicina 510-01', program_code: 'MED', total_semesters: 10,
  semesters: Array.from({ length: 10 }, (_, index) => ({
    semester: index + 1,
    subjects: [subject(index * 10 + 1, `Materia ${index + 1}A`), subject(index * 10 + 2, `Materia ${index + 1}B`)],
  })),
}

async function mockCurriculum(page: Page) {
  await authenticateAdmin(page)
  await page.route((url) => url.pathname.startsWith('/api/admin/academic-records/curricula'), (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/prerequisites')) return json(route, { count: 0, items: [] })
    if (path.endsWith('/curricula/1')) return json(route, plan)
    return json(route, [{ id: 1, code: plan.code, name: plan.name, program_code: 'MED', total_semesters: 10, subject_count: 20 }])
  })
}

test.describe('subject actions in edit mode (M10)', () => {
  test('the move, edit and remove buttons are visible without hovering, and each one names itself in a tooltip', async ({ page }, testInfo) => {
    await mockCurriculum(page)
    await page.goto('/curriculum')
    await page.getByRole('button', { name: 'Editar malla' }).click()

    for (const name of ['Subir Materia 1A', 'Bajar Materia 1A', 'Editar Materia 1A', 'Quitar Materia 1A']) {
      const button = page.getByRole('button', { name, exact: true })
      await expect(button).toBeVisible()
      const opacity = await button.evaluate((node) => Number(getComputedStyle(node.parentElement as HTMLElement).opacity))
      expect(opacity, `${name} sits in a hidden container`).toBe(1)
    }

    // Touch screens have no hover: the labelled buttons above are all they offer there.
    if (testInfo.project.name !== 'desktop-chromium') return
    const tooltip = page.locator('[data-slot="tooltip-popup"]')
    await page.getByRole('button', { name: 'Editar Materia 1A', exact: true }).hover()
    await expect(tooltip).toHaveText('Editar')
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Quitar Materia 1A', exact: true }).focus()
    await expect(tooltip).toHaveText('Quitar')
  })

  test('outside edit mode the cards carry no action buttons', async ({ page }) => {
    await mockCurriculum(page)
    await page.goto('/curriculum')
    await expect(page.getByRole('region', { name: 'Semestre 1', exact: true })).toContainText('Materia 1A')
    await expect(page.getByRole('button', { name: /^(Subir|Bajar|Editar|Quitar) Materia/ })).toHaveCount(0)
  })

  test('the board points at the first semester that is out of view and the pointer scrolls to it', async ({ page }) => {
    await mockCurriculum(page)
    await page.goto('/curriculum')
    const board = page.getByRole('region', { name: 'Tablero de semestres' })
    await expect(board).toBeVisible()

    const next = page.getByRole('button', { name: /^Semestre \d+$/ })
    await expect(next).toBeVisible()
    const label = (await next.textContent())?.trim() ?? ''
    const number = Number(label.replace(/\D/g, ''))
    expect(number).toBeGreaterThan(1)

    await next.click()
    await expect.poll(async () => {
      const column = page.getByRole('region', { name: `Semestre ${number}`, exact: true })
      const [box, area] = await Promise.all([column.boundingBox(), board.boundingBox()])
      return box && area ? box.x >= area.x - 1 && box.x + box.width <= area.x + area.width + 1 : false
    }).toBe(true)
  })

  test('at the end of the board there is no pointer left', async ({ page }) => {
    await mockCurriculum(page)
    await page.goto('/curriculum')
    const board = page.getByRole('region', { name: 'Tablero de semestres' })
    await board.evaluate((node) => { node.scrollTo({ left: node.scrollWidth }) })
    await expect(page.getByRole('button', { name: /^Semestre \d+$/ })).toHaveCount(0)
  })
})
