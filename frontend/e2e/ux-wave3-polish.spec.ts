import { expect, test } from '@playwright/test'
import type { Page, Route } from '@playwright/test'

import { authenticateAdmin } from './support/admin'

// T5 advisory: the planner shows dates as dd/mm/yyyy, also inside the name of a draft that was created with an ISO date.

const json = (route: Route, data: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) })
const stamp = { created_at: '', updated_at: '' }
const program = { id: 1, code: 'MED', name: 'Medicina', active: true, ...stamp }
const NAME = 'Designación vigente II/2026 según el Excel desde 2026-11-21'
const drafts = [{ id: 7, program_id: 1, academic_period: 'II/2026', name: NAME, status: 'draft', program, ...stamp }]

async function mockPlanner(page: Page) {
  await authenticateAdmin(page)
  await page.route((url) => url.pathname.startsWith('/api/admin/academic-management'), async (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api/admin/academic-management', '')
    if (path === '/programs') return json(route, [program])
    if (path === '/schedule-drafts') return json(route, drafts)
    if (path.endsWith('/workload')) return json(route, { draft_id: 7, reference_date: '2026-12-21', items: [] })
    if (path === '/schedule-conflicts') return json(route, { summary: { conflicts: 0 }, clashes: [] })
    return json(route, [])
  })
}

test('the planner shows the date of a draft name as dd/mm/yyyy, never ISO', async ({ page }) => {
  await mockPlanner(page)
  await page.goto('/schedule-planner')

  const selector = page.getByRole('combobox', { name: 'Borrador activo' })
  await expect(selector).toContainText('desde 21/11/2026')
  await expect(selector).not.toContainText('2026-11-21')

  await selector.click()
  await expect(page.getByRole('option').first()).toContainText('desde 21/11/2026')
  await expect(page.getByRole('option').first()).not.toContainText('2026-11-21')
})
