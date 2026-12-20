import { expect, test } from '@playwright/test'
import type { Page, Route } from '@playwright/test'

import { authenticateAdmin } from './support/admin'

const program = { id: 1, code: 'MED', name: 'Medicina', active: true, created_at: '', updated_at: '' }
const group = (id: number, code: string, active: boolean) => ({
  id, code, active, program_id: 1, academic_period: 'II/2026', semester: 1, shift: 'Mañana', expected_size: 30,
  program, created_at: '', updated_at: '',
})

const json = (route: Route, data: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) })

interface Call { method: string; path: string; body: unknown }

async function mockCatalog(page: Page, { reactivateError }: { reactivateError?: string } = {}) {
  const calls: Call[] = []
  const groups = [group(1, 'M-01', true), group(2, 'M-02', false)]
  await authenticateAdmin(page)
  await page.route((url) => url.pathname.startsWith('/api/admin/academic-management'), async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname.replace('/api/admin/academic-management', '')
    const method = request.method()
    if (method !== 'GET') calls.push({ method, path, body: request.postDataJSON() })
    if (path === '/groups' && method === 'GET') return json(route, groups)
    if (path === '/groups/1/usage') return json(route, { published_blocks: 4, draft_blocks: 0, active_offerings: 0, active_groups: 0 })
    const action = /^\/groups\/(\d+)\/(deactivate|reactivate)$/.exec(path)
    if (action && method === 'POST') {
      const target = groups.find((item) => item.id === Number(action[1]))!
      if (action[2] === 'reactivate' && reactivateError) return json(route, { detail: reactivateError }, 409)
      target.active = action[2] === 'reactivate'
      return json(route, target)
    }
    return json(route, [])
  })
  return calls
}

test('deactivating a group asks first, names it and its use, and an inactive row offers Reactivar', async ({ page }) => {
  const calls = await mockCatalog(page)
  await page.goto('/academic-management?tab=groups')
  const active = page.getByRole('row', { name: /M-01/ })
  const inactive = page.getByRole('row', { name: /M-02/ })
  await expect(inactive.getByRole('button', { name: 'Reactivar' })).toBeVisible()
  await expect(inactive.getByRole('button', { name: 'Desactivar' })).toHaveCount(0)
  await expect(active.getByRole('button', { name: 'Reactivar' })).toHaveCount(0)

  await active.getByRole('button', { name: 'Desactivar' }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog.getByText('Desactivar grupo')).toBeVisible()
  await expect(dialog).toContainText('M-01 (MED · II/2026) tiene 4 bloques publicados.')
  await expect(dialog).toContainText('Reactivar')
  expect(calls.filter((call) => call.path.endsWith('/deactivate'))).toHaveLength(0)

  await dialog.getByRole('button', { name: 'Cancelar' }).click()
  await expect(dialog).toHaveCount(0)
  expect(calls.filter((call) => call.path.endsWith('/deactivate'))).toHaveLength(0)
  await expect(active).toContainText('Activo')

  await active.getByRole('button', { name: 'Desactivar' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Desactivar' }).click()
  await expect.poll(() => calls.filter((call) => call.path === '/groups/1/deactivate')).toHaveLength(1)
  await expect(active).toContainText('Inactivo')
  await expect(active.getByRole('button', { name: 'Reactivar' })).toBeVisible()

  await inactive.getByRole('button', { name: 'Reactivar' }).click()
  await expect.poll(() => calls.filter((call) => call.path === '/groups/2/reactivate')).toHaveLength(1)
  await expect(inactive).toContainText('Activo')
  await expect(inactive.getByRole('button', { name: 'Desactivar' })).toBeVisible()
})

test('a refused reactivation shows the server reason and leaves the row inactive', async ({ page }) => {
  const reason = 'No se puede reactivar el grupo porque su programa está inactivo.'
  const calls = await mockCatalog(page, { reactivateError: reason })
  await page.goto('/academic-management?tab=groups')
  await page.getByRole('row', { name: /M-02/ }).getByRole('button', { name: 'Reactivar' }).click()
  await expect(page.getByRole('alert').filter({ hasText: reason })).toBeVisible()
  await expect(page.getByRole('row', { name: /M-02/ })).toContainText('Inactivo')
  expect(calls.filter((call) => call.path === '/groups/2/reactivate')).toHaveLength(1)
})

// ── Practice attendance «Pendiente» ──────────────────────────────────────────

const entry = (id: number, status: string, start: string) => ({
  id, teacher_ci: '111', teacher_name: 'Ana Docente', designation_id: 1, published_schedule_assignment_id: null,
  source_kind: 'legacy', source_key: 'legacy:1', activity_type: 'practice', subject: 'Clínica I', group_code: 'A',
  semester: '5', date: '2020-03-02', scheduled_start: start, scheduled_end: '10:00:00', actual_start: null,
  actual_end: null, academic_hours: 2, status, observation: null, registered_by: 'ADMIN-E2E', created_at: null,
})

async function mockPractice(page: Page) {
  const puts: Array<{ id: number; body: unknown }> = []
  const entries = [entry(1, 'pending', '08:00:00'), entry(2, 'absent', '09:00:00'), entry(3, 'attended', '10:00:00')]
  await authenticateAdmin(page)
  await page.route((url) => url.pathname.startsWith('/api/practice-attendance'), async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (request.method() === 'PUT') {
      const id = Number(path.split('/').pop())
      const body = request.postDataJSON() as { status: string }
      puts.push({ id, body })
      Object.assign(entries.find((item) => item.id === id)!, body)
      return json(route, entries.find((item) => item.id === id))
    }
    if (path.endsWith('/summary')) {
      const count = (status: string) => entries.filter((item) => item.status === status).length
      return json(route, [{
        teacher_ci: '111', teacher_name: 'Ana Docente', total_scheduled: 3, total_attended: count('attended'),
        total_absent: count('absent'), total_late: 0, total_justified: 0, total_pending: count('pending'),
        total_hours_scheduled: 6, total_hours_attended: 2, attendance_rate: 50,
      }])
    }
    return json(route, entries)
  })
  return puts
}

test('practice attendance opens on the day with bulk actions, shows Pendiente in neutral and keeps it out of Ausentes', async ({ page }, testInfo) => {
  const puts = await mockPractice(page)
  await page.goto('/practice-attendance')

  await expect(page.getByText('Asistencia del Lunes 2 de Marzo de 2020')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Todos Asistieron' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Todos Ausentes' })).toBeVisible()

  const status = page.getByRole('combobox', { name: 'Estado de Ana Docente' })
  await expect(status).toHaveCount(3)
  await expect(status.first()).toHaveText('PENDIENTE')
  await expect(status.nth(1)).toHaveText('AUSENTE')

  const cards = page.locator('main')
  await expect(cards.getByText('Pendientes').first()).toBeVisible()
  await expect(page.getByText('Sin registrar').first()).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('practice-day-pending.png'), fullPage: true })

  await page.getByRole('button', { name: 'Todos Asistieron' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Todos Asistieron' }).click()
  await expect.poll(() => puts.map((put) => put.id)).toEqual([1, 2])
  expect(puts.every((put) => (put.body as { status: string }).status === 'attended')).toBe(true)
})

test('the whole month is one click away from the day panel', async ({ page }) => {
  await mockPractice(page)
  await page.goto('/practice-attendance')
  await page.getByRole('button', { name: 'Ver mes completo' }).click()
  await expect(page.getByText('Asistencia del Lunes 2 de Marzo de 2020')).toHaveCount(0)
  await expect(page.getByText('3 registros')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Todos Asistieron' })).toHaveCount(0)
})

// ── «Nuevo borrador» ─────────────────────────────────────────────────────────

test('«Nuevo borrador» validates itself: asterisks, no browser bubble, one message with every missing field', async ({ page }, testInfo) => {
  const posts: unknown[] = []
  await authenticateAdmin(page)
  await page.route((url) => url.pathname.startsWith('/api/admin/academic-management'), async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname.replace('/api/admin/academic-management', '')
    if (request.method() === 'POST' && path === '/schedule-drafts') {
      posts.push(request.postDataJSON())
      return json(route, { id: 9, program_id: 1, academic_period: 'II/2026', name: 'Base', status: 'draft', created_at: '', updated_at: '', program }, 201)
    }
    if (path === '/programs') return json(route, [program])
    return json(route, [])
  })
  await page.goto('/schedule-planner')
  await page.getByRole('button', { name: 'Nuevo borrador' }).click()
  const dialog = page.getByRole('dialog', { name: 'Nuevo borrador' })
  await expect(dialog.getByText('Programa *')).toBeVisible()
  await expect(dialog.getByText('Período académico *')).toBeVisible()
  await expect(dialog.getByText('Nombre *')).toBeVisible()

  await dialog.getByRole('button', { name: 'Crear borrador' }).click()
  await expect(dialog.getByRole('alert')).toHaveText('Completá programa, período académico y nombre antes de guardar.')
  await expect(dialog.getByLabel('Período académico *')).toHaveAttribute('aria-invalid', 'true')
  await expect(dialog.getByLabel('Nombre *')).toHaveAttribute('aria-invalid', 'true')
  await expect(dialog.getByRole('combobox', { name: /Programa/ })).toHaveAttribute('aria-invalid', 'true')
  expect(posts).toHaveLength(0)
  await page.screenshot({ path: testInfo.outputPath('draft-validation.png') })

  await dialog.getByLabel('Período académico *').fill('II/2026')
  await expect(dialog.getByLabel('Período académico *')).not.toHaveAttribute('aria-invalid', 'true')
  await dialog.getByLabel('Nombre *').fill('Base')
  await dialog.getByRole('button', { name: 'Crear borrador' }).click()
  await expect(dialog.getByRole('alert')).toHaveText('Completá programa antes de guardar.')

  await dialog.getByRole('combobox', { name: /Programa/ }).click()
  await page.getByRole('option', { name: /MED/ }).click()
  await dialog.getByRole('button', { name: 'Crear borrador' }).click()
  await expect.poll(() => posts).toEqual([{ program_id: 1, academic_period: 'II/2026', name: 'Base' }])
})
