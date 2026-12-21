import { expect, test } from '@playwright/test'
import type { Page, Route } from '@playwright/test'

import { authenticateAdmin } from './support/admin'

const json = (route: Route, data: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) })

const stamp = { created_at: '', updated_at: '' }
const program = { id: 1, code: 'MED', name: 'Medicina', active: true, ...stamp }
const draft = (id: number, status: 'draft' | 'published' | 'archived', name: string) => ({
  id, program_id: 1, academic_period: 'II/2026', name, status, program, ...stamp,
})
// The API lists the oldest first: the published one is first, as in production.
const drafts = [draft(1, 'published', 'Publicado II/2026'), draft(2, 'draft', 'Borrador A'), draft(3, 'draft', 'Borrador B'), draft(4, 'archived', 'Viejo')]

const subject = (id: number) => ({ id, code: `MAT ${100 + id}`, name: `Materia ${id}`, description: null, category: null, active: true, ...stamp })
const offerings = Array.from({ length: 40 }, (_, index) => ({
  id: index + 1, subject_id: index + 1, program_id: 1, academic_period: 'II/2026', semester: (index % 8) + 1,
  theory_hours: 2, practice_hours: index === 0 ? 2 : 0, subject: subject(index + 1), program, active: true, ...stamp,
}))
const group = (id: number, code: string, semester: number, size: number) => ({
  id, program_id: 1, academic_period: 'II/2026', semester, shift: 'Mañana', code, expected_size: size, program, active: true, ...stamp,
})
const groups = [group(1, 'M-01', 1, 45), group(2, 'M-02', 1, 45), group(3, 'M-01', 2, 45)]
const room = (id: number, code: string, name: string, capacity: number | null) => ({
  id, code, name, campus: 'Cobija', capacity, classroom_type: 'classroom', resources: [], active: true, ...stamp,
})
const classrooms = [room(11, 'COB-NUEVO-P4-A29', 'Nuevo / Piso 4 / Aula 29', 30), room(12, 'COB-ANTIGUO-P1-A5', 'Antiguo / Piso 1 / Aula 5', 60)]

const block = (id: number, weekday: string, start: string, end: string, groupId = 1, roomId = 12, offeringId = 1) => ({
  id, draft_id: 3, offering_id: offeringId, group_id: groupId, classroom_id: roomId, activity_type: 'theory', weekday,
  start_time: `${start}:00`, end_time: `${end}:00`, academic_hours: 2, paid_hours: 2, ...stamp,
  offering: offerings[offeringId - 1], group: groups[groupId - 1], classroom: classrooms.find((item) => item.id === roomId),
})
const blocks = [block(100, 'monday', '08:00', '09:30'), block(101, 'saturday', '08:00', '09:30', 2, 11, 2)]

interface Seen {
  compatible: URLSearchParams[]
  blockPosts: unknown[]
  draftBlockRequests: string[]
}

async function mockPlanner(page: Page, { compatible }: { compatible?: (params: URLSearchParams) => unknown } = {}): Promise<Seen> {
  const seen: Seen = { compatible: [], blockPosts: [], draftBlockRequests: [] }
  await authenticateAdmin(page)
  await page.route((url) => url.pathname.startsWith('/api/admin/academic-management'), async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname.replace('/api/admin/academic-management', '')
    if (path === '/programs') return json(route, [program])
    if (path === '/offerings') return json(route, offerings)
    if (path === '/groups') return json(route, groups)
    if (path === '/classrooms') return json(route, classrooms)
    if (path === '/schedule-drafts') return json(route, drafts)
    const draftPath = /^\/schedule-drafts\/(\d+)\/(.+)$/.exec(path)
    if (draftPath) {
      const [, id, rest] = draftPath
      if (rest === 'blocks' && request.method() === 'GET') { seen.draftBlockRequests.push(id); return json(route, id === '3' ? blocks : []) }
      if (rest === 'blocks') { seen.blockPosts.push(request.postDataJSON()); return json(route, { ...blocks[0], id: 200 }, 201) }
      if (rest === 'assignments') return json(route, [])
      if (rest === 'workload') return json(route, { draft_id: Number(id), reference_date: '2026-12-21', items: [] })
      if (/^blocks\/\d+\/compatible-teachers$/.test(rest)) {
        seen.compatible.push(url.searchParams)
        return json(route, compatible ? compatible(url.searchParams) : { items: [], total: 0, page: 1, per_page: 20 })
      }
    }
    if (path === '/schedule-conflicts') return json(route, { summary: { conflicts: 0 }, clashes: [] })
    return json(route, [])
  })
  return seen
}

test('the planner opens on the newest editable draft and the selector shows each draft with its state and program', async ({ page }) => {
  const seen = await mockPlanner(page)
  await page.goto('/schedule-planner')

  await expect(page.getByRole('combobox', { name: 'Borrador activo' })).toContainText('Borrador B')
  await expect(page.getByText('Este borrador no se puede modificar')).toHaveCount(0)
  expect(seen.draftBlockRequests[0]).toBe('3')

  await page.getByRole('combobox', { name: 'Borrador activo' }).click()
  const options = page.getByRole('option')
  await expect(options).toHaveCount(4)
  await expect(options.nth(0)).toContainText('Borrador B · II/2026 · MED')
  await expect(options.nth(0)).toContainText('Borrador')
  await expect(options.nth(1)).toContainText('Borrador A')
  await expect(options.nth(2)).toContainText('Publicado e inmutable')
  await expect(options.nth(3)).toContainText('Archivado')
})

test('at 1280 px the week shows Saturday without a sideways scroll and the title keeps one line', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Desktop widths')
  await page.setViewportSize({ width: 1280, height: 720 })
  await mockPlanner(page)
  await page.goto('/schedule-planner?draft=3')

  const grid = page.getByRole('region', { name: 'Horario semanal' }).locator('table').first()
  await expect(grid.getByRole('columnheader', { name: 'Sábado' })).toBeVisible()
  const overflow = await grid.evaluate((table) => {
    const scroller = table.parentElement as HTMLElement
    return { scroll: scroller.scrollWidth, client: scroller.clientWidth }
  })
  expect(overflow.scroll).toBeLessThanOrEqual(overflow.client)
  const header = await grid.getByRole('columnheader', { name: 'Sábado' }).boundingBox()
  expect(header && header.x + header.width <= 1280).toBe(true)

  const title = await page.getByRole('heading', { name: 'Planificador de horarios', level: 2 }).boundingBox()
  expect(title && title.height < 40).toBe(true)
  await page.screenshot({ path: testInfo.outputPath('planner-1280.png') })
})

test('only the two frequent actions stay in the header; the rest live under «Más acciones»', async ({ page }) => {
  await mockPlanner(page)
  await page.goto('/schedule-planner?draft=3')

  const header = page.locator('header').filter({ has: page.getByRole('heading', { name: 'Planificador de horarios', level: 2 }) })
  await expect(header.getByRole('button', { name: 'Revisar publicación' })).toBeVisible()
  await expect(header.getByRole('button', { name: 'Nuevo borrador' })).toBeVisible()
  await expect(header.getByRole('button', { name: 'Historial de publicaciones' })).toHaveCount(0)
  await expect(header.getByRole('button', { name: 'Importación inicial' })).toHaveCount(0)

  await header.getByRole('button', { name: 'Más acciones' }).click()
  await expect(page.getByRole('menuitem', { name: 'Importación inicial' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Reemplazar docente' })).toBeVisible()
  await page.getByRole('menuitem', { name: 'Historial de publicaciones' }).click()
  await expect(page.getByRole('dialog').getByText('Historial de publicaciones')).toBeVisible()
})

test('on a narrow screen an arrow names the days that are out of view and scrolls to them', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile-chromium', 'Phone width')
  await mockPlanner(page)
  await page.goto('/schedule-planner?draft=3')

  const region = page.getByRole('region', { name: 'Horario semanal' })
  const hint = region.getByRole('button', { name: /más días|→/ })
  await expect(hint).toBeVisible()
  const scroller = region.locator('table').first().locator('xpath=..')
  const before = await scroller.evaluate((element) => element.scrollLeft)
  await hint.click()
  await expect.poll(() => scroller.evaluate((element) => element.scrollLeft)).toBeGreaterThan(before)
})

test('the activities panel has its own search, a semester filter and folded semesters', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Panel layout')
  await mockPlanner(page)
  await page.goto('/schedule-planner?draft=3')

  const panel = page.getByRole('complementary')
  await expect(panel.getByRole('searchbox', { name: 'Buscar actividad' })).toBeVisible()
  await expect(panel.getByRole('button', { name: /1\.º semestre/ })).toBeVisible()
  // Only the first semester starts open: its five subjects (six activities) are in view, the other 35 are folded.
  await expect(panel.getByRole('button', { name: 'Agregar al horario' })).toHaveCount(6)
  const height = await panel.getByRole('region', { name: 'Actividades disponibles' }).evaluate((element) => element.getBoundingClientRect().height)
  expect(height).toBeLessThan(700)

  await panel.getByRole('searchbox', { name: 'Buscar actividad' }).fill('materia 9')
  await expect(panel.getByRole('button', { name: 'Agregar al horario' })).toHaveCount(1)
  await panel.getByRole('searchbox', { name: 'Buscar actividad' }).fill('')
  await panel.getByRole('combobox', { name: 'Semestre' }).click()
  await page.getByRole('option', { name: '3.º semestre' }).click()
  await expect(panel.getByRole('button', { name: 'Agregar al horario' })).toHaveCount(5)
  await expect(panel.getByRole('button', { name: /1\.º semestre/ })).toHaveCount(0)
})

test('the weekly load is one click away instead of buried under the activities', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Panel layout')
  await mockPlanner(page)
  await page.goto('/schedule-planner?draft=3')

  const panel = page.getByRole('complementary')
  await expect(panel.getByRole('tab', { name: 'Actividades' })).toHaveAttribute('aria-selected', 'true')
  await panel.getByRole('tab', { name: 'Carga docente' }).click()
  await expect(panel.getByText('Carga docente semanal')).toBeVisible()
  await expect(panel.getByRole('button', { name: 'Agregar al horario' })).toHaveCount(0)
})

test('«Agregar bloque» leaves the room to choose, shows readable rooms and a duration that is one of the buttons', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Panel layout')
  const seen = await mockPlanner(page)
  await page.goto('/schedule-planner?draft=3')

  // 2.º semestre / M-01 has no class yet: no room is guessed for it.
  await page.getByRole('complementary').getByRole('combobox', { name: 'Semestre' }).click()
  await page.getByRole('option', { name: '2.º semestre' }).click()
  await page.getByRole('complementary').getByRole('button', { name: 'Agregar al horario' }).first().click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('combobox', { name: 'Aula' })).toContainText('Elegí…')
  await dialog.getByRole('button', { name: 'Guardar bloque' }).click()
  await expect(dialog.getByRole('alert')).toContainText('el aula')
  expect(seen.blockPosts).toHaveLength(0)

  await dialog.getByRole('combobox', { name: 'Aula' }).click()
  await expect(page.getByRole('option').nth(0)).toHaveText('Antiguo / Piso 1 / Aula 5 · 60 personas')
  await expect(page.getByRole('option').nth(1)).toHaveText('Nuevo / Piso 4 / Aula 29 · 30 personas · no alcanza para 45')
  await page.getByRole('option').nth(0).click()

  const group = dialog.getByRole('group', { name: 'Duración rápida' })
  await expect(group.getByRole('button', { name: '45 min' })).toBeVisible()
  await expect(group.getByRole('button', { pressed: true })).toHaveText('90 min')
  await expect(dialog.getByLabel('Fin')).toHaveValue('08:30')
})

test('a group keeps the room of its last class when another block is added', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Panel layout')
  await mockPlanner(page)
  await page.goto('/schedule-planner?draft=3')

  // 1.º semestre / M-01 already has a class in Aula 5.
  await page.getByRole('complementary').getByRole('button', { name: 'Agregar al horario' }).first().click()
  await expect(page.getByRole('dialog').getByRole('combobox', { name: 'Aula' })).toContainText('Antiguo / Piso 1 / Aula 5 · 60 personas')
})

test('«Asignar docente» says why nobody is listed and links to the availability tab', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Dialog flow')
  const seen = await mockPlanner(page, {
    compatible: (params) => ({
      items: params.get('include_unavailable') === 'true'
        ? [{ ci: '900', full_name: 'Dora Sin Datos', availability: 'none' }, { ci: '901', full_name: 'Cris Fuera', availability: 'outside' }]
        : [],
      total: params.get('include_unavailable') === 'true' ? 2 : 0, page: 1, per_page: 20,
      diagnostics: { without_availability: 7, outside_availability: 3, with_conflicts: 2 },
    }),
  })
  await page.goto('/schedule-planner?draft=3')

  await page.getByRole('button', { name: /Acciones del bloque/ }).first().click()
  await page.getByRole('menuitem', { name: 'Asignar docente' }).click()
  const dialog = page.getByRole('dialog')
  expect(seen.compatible[0].get('explain')).toBe('true')
  await expect(dialog.getByText('7 docentes no tienen disponibilidad cargada para este período; 3 no la tienen en este horario; 2 tienen cruces.')).toBeVisible()
  const link = dialog.getByRole('link', { name: 'Cargar disponibilidad' })
  await expect(link).toHaveAttribute('href', '/academic-management?tab=availability')

  await dialog.getByRole('checkbox', { name: 'Mostrar también docentes sin disponibilidad cargada' }).click()
  await expect.poll(() => seen.compatible.at(-1)?.get('include_unavailable')).toBe('true')
  await dialog.getByRole('combobox', { name: 'Docente compatible' }).click()
  await expect(page.getByRole('option', { name: /Dora Sin Datos/ })).toContainText('Sin disponibilidad cargada')
  await expect(page.getByRole('option', { name: /Cris Fuera/ })).toContainText('Fuera de su disponibilidad')
  await page.getByRole('option', { name: /Dora Sin Datos/ }).click()
  await expect(dialog.getByRole('button', { name: 'Asignar docente' })).toBeDisabled()
  await expect(dialog.getByText('Dora Sin Datos no tiene disponibilidad que cubra este bloque.')).toBeVisible()
})

test('when teachers are compatible the dialog still lists them as before, without extra warnings', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Dialog flow')
  await mockPlanner(page, {
    compatible: () => ({ items: [{ ci: '1', full_name: 'Ana Compatible' }], total: 1, page: 1, per_page: 20, diagnostics: { without_availability: 0, outside_availability: 0, with_conflicts: 0 } }),
  })
  await page.goto('/schedule-planner?draft=3')

  await page.getByRole('button', { name: /Acciones del bloque/ }).first().click()
  await page.getByRole('menuitem', { name: 'Asignar docente' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('Solo se listan docentes con disponibilidad completa y sin cruces en este bloque.')).toBeVisible()
  await expect(dialog.getByRole('link', { name: 'Cargar disponibilidad' })).toHaveCount(0)
  await dialog.getByRole('combobox', { name: 'Docente compatible' }).click()
  await page.getByRole('option', { name: /Ana Compatible/ }).click()
  await expect(dialog.getByRole('button', { name: 'Asignar docente' })).toBeEnabled()
})
