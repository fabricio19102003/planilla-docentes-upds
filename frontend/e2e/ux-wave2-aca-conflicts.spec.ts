import { expect, test } from '@playwright/test'
import type { Page, Route } from '@playwright/test'

import { authenticateAdmin } from './support/admin'

const json = (route: Route, data: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) })

const block = (key: string, group: string, semester: number, patch: Record<string, unknown> = {}) => ({
  key, semester, group_code: group, subject_name: 'Anatomía', activity_type: 'theory', start_time: '08:00', end_time: '09:30',
  teacher_ci: 'T1', teacher_name: 'Ana Pérez', classroom_code: 'COB-NUEVO-P3-A22', ...patch,
})
const pair = (a: ReturnType<typeof block>, b: ReturnType<typeof block>, patch: Record<string, unknown> = {}) => ({
  kind: 'classroom', severity: 'conflict', weekday: 'lunes', start_time: '08:00', end_time: '09:30', overlap_minutes: 90,
  teacher_ci: null, group_code: null, semester: null, classroom_code: 'COB-NUEVO-P3-A22', keys: [a.key, b.key], blocks: [a, b], ...patch,
})

const roomBlocks = [block('a', 'M-1', 5), block('b', 'M-3', 6), block('c', 'M-1', 7), block('d', 'M-4', 8)]
const roomPairs = roomBlocks.flatMap((left, index) => roomBlocks.slice(index + 1).map((right) => pair(left, right)))
const teacherPair = pair(block('t1', 'M-1', 1), block('t2', 'M-2', 1, { subject_name: 'Fisiología' }), {
  kind: 'teacher', teacher_ci: 'T1', classroom_code: null, weekday: 'martes',
})
const splitPair = pair(block('s1', 'T-1', 2), block('s2', 'T-1', 2, { activity_type: 'practice' }), {
  kind: 'split_group', severity: 'warning', group_code: 'T-1', semester: 2, classroom_code: null, weekday: 'jueves',
})

const report = (clashes: unknown[], source: 'current' | 'draft' = 'draft') => ({
  academic_period: 'II/2026', source, reference_date: '2026-12-21', draft_id: source === 'draft' ? 7 : null, tolerance_minutes: 5,
  day_window: { start_time: '06:30', end_time: '23:05', min_free_minutes: 60 }, load_threshold: 40,
  summary: { conflicts: 8, warnings: 1, unassigned: 0, overloaded_teachers: 0, blocks: 9, blocks_without_room: 0 },
  clashes, unassigned: [], teacher_loads: [], free_slots: { groups: [], rooms: [] },
})

async function mockConflicts(page: Page, clashes: unknown[], source: 'current' | 'draft' = 'draft') {
  await authenticateAdmin(page)
  await page.route((url) => url.pathname.startsWith('/api/admin/academic-management'), (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/schedule-conflicts')) return json(route, report(clashes, source))
    return json(route, [])
  })
}

const OPEN = '/academic-management?tab=conflicts&source=draft&draft=7&period=II/2026'

test('six pairs of one room become one row that lists the groups stacked on it', async ({ page }) => {
  await mockConflicts(page, [...roomPairs, teacherPair, splitPair])
  await page.goto(OPEN)

  const rows = page.getByRole('table', { name: /Choques/ }).getByRole('row')
  await expect(rows).toHaveCount(4) // header + room + teacher + split group
  const room = page.getByRole('row', { name: /COB-NUEVO-P3-A22/ })
  await expect(room).toContainText('Lunes 08:00–09:30')
  await expect(room).toContainText('4 grupos a la vez: 5.º M-1, 6.º M-3, 7.º M-1, 8.º M-4.')
  await expect(page.getByText('Anatomía').first()).toBeVisible()
})

test('the Choques tile counts causes, not pairs', async ({ page }) => {
  await mockConflicts(page, [...roomPairs, teacherPair, splitPair])
  await page.goto(OPEN)

  const tile = page.locator('dt', { hasText: /^Choques$/ }).locator('xpath=..')
  await expect(tile.locator('dd')).toHaveText('2')
  await expect(tile).toContainText('8 pares de bloques')
})

test('rows can be filtered by type and each one opens the planner on the draft', async ({ page }) => {
  await mockConflicts(page, [...roomPairs, teacherPair, splitPair])
  await page.goto(OPEN)

  await page.getByRole('combobox', { name: 'Tipo de choque' }).click()
  await page.getByRole('option', { name: 'Aula' }).click()
  await expect(page.getByRole('row', { name: /COB-NUEVO-P3-A22/ })).toBeVisible()
  await expect(page.getByRole('row', { name: /Fisiología/ })).toHaveCount(0)

  const link = page.getByRole('row', { name: /COB-NUEVO-P3-A22/ }).getByRole('link', { name: 'Abrir en el planificador' })
  await expect(link).toHaveAttribute('href', '/schedule-planner?draft=7')
})

test('the current schedule has no planner link, because the planner edits drafts', async ({ page }) => {
  await mockConflicts(page, roomPairs, 'current')
  await page.goto('/academic-management?tab=conflicts')

  await expect(page.getByRole('row', { name: /COB-NUEVO-P3-A22/ }).first()).toBeVisible()
  await expect(page.getByRole('link', { name: 'Abrir en el planificador' })).toHaveCount(0)
})

test('with no clashes the section still says so and keeps its other cards', async ({ page }) => {
  await mockConflicts(page, [])
  await page.goto(OPEN)

  await expect(page.getByText('No hay choques de más de 5 minutos.')).toBeVisible()
  await expect(page.getByText('Carga docente', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('Horarios libres', { exact: true }).first()).toBeVisible()
})
