import { expect, test } from '@playwright/test'
import type { Page, Route } from '@playwright/test'

import { authenticateAdmin } from './support/admin'

const json = (route: Route, data: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) })
const stamp = { active: true, created_at: '', updated_at: '' }

const programs = [
  { id: 1, code: 'MED', name: 'Medicina', ...stamp },
  { id: 2, code: 'ENF', name: 'Enfermería', ...stamp },
]
const subject = (id: number, code: string, name: string, category: string | null) => ({ id, code, name, description: null, category, ...stamp })
const subjects = [
  subject(1, 'ANA 101', 'Anatomía', 'troncal'),
  subject(2, 'FIS 102', 'Fisiología', 'complementaria'),
  subject(3, 'BIO 103', 'Bioquímica', null),
  subject(4, 'HIS 104', 'Histología', null),
]
const offering = (id: number, subjectIndex: number, period: string, semester: number) => ({
  id, subject_id: subjects[subjectIndex].id, program_id: 1, academic_period: period, semester, theory_hours: 60, practice_hours: 20,
  subject: subjects[subjectIndex], program: programs[0], ...stamp,
})
const offerings = [offering(1, 0, 'II/2026', 1), offering(2, 1, 'II/2026', 2), offering(3, 2, 'I/2026', 1), offering(4, 3, 'I/2026', 3)]
const room = (id: number, code: string, name: string, capacity: number | null, type: string, resources: string[]) => ({
  id, code, name, campus: 'Cobija', capacity, classroom_type: type, resources, ...stamp,
})
const classrooms = [
  room(1, 'COB-ANTIGUO-P1-A1', 'Antiguo / Piso 1 / Aula 1', 54, 'classroom', ['proyector', 'pizarra']),
  room(2, 'LAB-ANAT', 'Laboratorio de Anatomía', 30, 'laboratory', []),
  room(3, 'VIRT-1', 'Aula virtual', null, 'virtual', []),
]

interface Seen { availabilityPosts: unknown[]; availabilityGets: string[] }

async function mockCatalogs(page: Page): Promise<Seen> {
  const seen: Seen = { availabilityPosts: [], availabilityGets: [] }
  await authenticateAdmin(page)
  // The academic period is chosen among the existing ones (S4): the active one is the starting point.
  await page.route('**/api/periods', (route) => json(route, { billing: null, academic: { active: 'II/2026', periods: ['II/2026', 'I/2026'] } }))
  await page.route((url) => url.pathname === '/api/teachers', (route) => json(route, {
    items: [{ ci: '111', full_name: 'Ana Pérez' }, { ci: '222', full_name: 'Luis Rojas' }], total: 2, page: 1, per_page: 20,
  }))
  await page.route((url) => url.pathname.startsWith('/api/admin/academic-management'), async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname.replace('/api/admin/academic-management', '')
    if (path === '/programs') return json(route, programs)
    if (path === '/subjects') return json(route, subjects)
    if (path === '/offerings') return json(route, offerings)
    if (path === '/classrooms') return json(route, classrooms)
    if (path === '/groups') return json(route, [])
    if (path === '/availability' && request.method() === 'POST') {
      seen.availabilityPosts.push(request.postDataJSON())
      return json(route, { id: 90 + seen.availabilityPosts.length, ...(request.postDataJSON() as object), ...stamp }, 201)
    }
    if (path === '/availability') { seen.availabilityGets.push(url.search); return json(route, []) }
    return json(route, [])
  })
  return seen
}

test('Ofertas is a table with a column per fact, one section per period and a search', async ({ page }) => {
  await mockCatalogs(page)
  await page.goto('/academic-management?tab=offerings')

  for (const name of ['Asignatura', 'Programa', 'Período', 'Semestre', 'Horas teóricas', 'Horas prácticas']) {
    await expect(page.getByRole('columnheader', { name }).first()).toBeVisible()
  }
  await expect(page.getByRole('columnheader', { name: 'Detalle' })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: /Período II\/2026/ })).toBeVisible()
  await expect(page.getByRole('heading', { name: /Período I\/2026/ })).toBeVisible()
  const row = page.getByRole('row', { name: /ANA 101/ })
  await expect(row).toContainText('MED')
  await expect(row).toContainText('II/2026')
  await expect(row).toContainText('60')

  await page.getByRole('searchbox', { name: 'Buscar' }).fill('histologia')
  await expect(page.getByRole('row', { name: /HIS 104/ })).toBeVisible()
  await expect(page.getByRole('row', { name: /ANA 101/ })).toHaveCount(0)
})

test('Ofertas can be narrowed to one period without typing it', async ({ page }) => {
  await mockCatalogs(page)
  await page.goto('/academic-management?tab=offerings')

  await page.getByRole('combobox', { name: 'Período de las ofertas' }).click()
  await page.getByRole('option', { name: 'I/2026', exact: true }).click()
  await expect(page.getByRole('row', { name: /BIO 103/ })).toBeVisible()
  await expect(page.getByRole('row', { name: /ANA 101/ })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: /Período II\/2026/ })).toHaveCount(0)
})

test('Aulas is a table with code, name, campus, capacity, type and resources, and a search', async ({ page }) => {
  await mockCatalogs(page)
  await page.goto('/academic-management?tab=classrooms')

  for (const name of ['Código', 'Nombre', 'Campus', 'Capacidad', 'Tipo', 'Recursos']) {
    await expect(page.getByRole('columnheader', { name }).first()).toBeVisible()
  }
  const lab = page.getByRole('row', { name: /LAB-ANAT/ })
  await expect(lab).toContainText('Laboratorio')
  await expect(page.getByRole('row', { name: /COB-ANTIGUO-P1-A1/ })).toContainText('proyector, pizarra')
  await expect(page.getByRole('row', { name: /VIRT-1/ })).toContainText('No aplica')

  await page.getByRole('searchbox', { name: 'Buscar' }).fill('anatomia')
  await expect(lab).toBeVisible()
  await expect(page.getByRole('row', { name: /VIRT-1/ })).toHaveCount(0)
})

test('Programas keeps its two columns and gains the search', async ({ page }) => {
  await mockCatalogs(page)
  await page.goto('/academic-management?tab=programs')

  await expect(page.getByRole('columnheader', { name: 'Código' }).first()).toBeVisible()
  await expect(page.getByRole('columnheader', { name: 'Nombre' }).first()).toBeVisible()
  await page.getByRole('searchbox', { name: 'Buscar' }).fill('enferm')
  await expect(page.getByRole('row', { name: /ENF/ })).toBeVisible()
  await expect(page.getByRole('row', { name: /MED/ })).toHaveCount(0)
})

test('Asignaturas counts the unclassified subjects, filters by category and warns on «Sin clasificar»', async ({ page }) => {
  await mockCatalogs(page)
  await page.goto('/academic-management?tab=subjects')

  await expect(page.getByText('2 materias sin clasificar')).toBeVisible()
  const unclassified = page.getByRole('row', { name: /BIO 103/ }).getByText('Sin clasificar')
  await expect(unclassified).toBeVisible()
  await expect(unclassified).toHaveClass(/warning/)

  await page.getByRole('combobox', { name: 'Categoría' }).click()
  await page.getByRole('option', { name: 'Sin clasificar' }).click()
  await expect(page.getByRole('row', { name: /BIO 103/ })).toBeVisible()
  await expect(page.getByRole('row', { name: /HIS 104/ })).toBeVisible()
  await expect(page.getByRole('row', { name: /ANA 101/ })).toHaveCount(0)

  await page.getByRole('combobox', { name: 'Categoría' }).click()
  await page.getByRole('option', { name: 'Troncal' }).click()
  await expect(page.getByRole('row', { name: /ANA 101/ })).toBeVisible()
  await expect(page.getByRole('row', { name: /BIO 103/ })).toHaveCount(0)
})

test('Asignaturas keeps its columns, its search and its edit dialog', async ({ page }) => {
  await mockCatalogs(page)
  await page.goto('/academic-management?tab=subjects')

  await expect(page.getByRole('columnheader', { name: 'Categoría' }).first()).toBeVisible()
  await page.getByRole('searchbox', { name: 'Buscar' }).fill('fisio')
  await expect(page.getByRole('row', { name: /FIS 102/ })).toBeVisible()
  await expect(page.getByRole('row', { name: /ANA 101/ })).toHaveCount(0)
  await page.getByRole('row', { name: /FIS 102/ }).getByRole('button', { name: 'Editar' }).click()
  await expect(page.getByRole('dialog').getByLabel('Nombre *')).toHaveValue('Fisiología')
})

test('the category filter and the edit dialog\'s category field do not share an id, so the dialog field keeps its label', async ({ page }) => {
  await mockCatalogs(page)
  await page.goto('/academic-management?tab=subjects')

  await page.getByRole('row', { name: /BIO 103/ }).getByRole('button', { name: 'Editar' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('combobox', { name: /Categoría/ })).toContainText('Sin clasificar')
  const duplicated = await page.evaluate(() => {
    const seen = new Set<string>()
    return [...document.querySelectorAll('[id]')].map((element) => element.id).filter((id) => seen.has(id) || !seen.add(id))
  })
  expect(duplicated).toEqual([])
})

test('Ofertas keeps its «Agregar» dialog', async ({ page }) => {
  await mockCatalogs(page)
  await page.goto('/academic-management?tab=offerings')

  await page.getByRole('button', { name: 'Agregar' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('Asignatura *')).toBeVisible()
  await expect(dialog.getByText('Programa *')).toBeVisible()
  await expect(dialog.getByLabel('Horas de teoría *')).toBeVisible()
})

test('availability picks the teacher with one control instead of a search box, a list and a pager', async ({ page }) => {
  const seen = await mockCatalogs(page)
  await page.goto('/academic-management?tab=availability')

  await expect(page.getByRole('combobox', { name: 'Período académico *' })).toBeVisible()
  // No always-visible search box: the search lives inside the one teacher control.
  await expect(page.getByPlaceholder('Nombre o C.I.')).toHaveCount(0)
  await expect(page.getByText(/Página \d+ de \d+/)).toHaveCount(0)
  await page.getByRole('combobox', { name: /^Docente \*/ }).click()
  await page.getByRole('option', { name: /Luis Rojas/ }).click()
  await page.getByRole('combobox', { name: 'Período académico *' }).click()
  await page.getByRole('option', { name: /^II\/2026/ }).click()
  await expect.poll(() => seen.availabilityGets.at(-1)).toContain('teacher_ci=222')
})

test('availability loads the same hours for several days in one go, one block per day', async ({ page }) => {
  const seen = await mockCatalogs(page)
  await page.goto('/academic-management?tab=availability')

  await page.getByRole('combobox', { name: /^Docente \*/ }).click()
  await page.getByRole('option', { name: /Ana Pérez/ }).click()
  await page.getByRole('combobox', { name: 'Período académico *' }).click()
  await page.getByRole('option', { name: /^II\/2026/ }).click()
  const days = page.getByRole('group', { name: 'Días *' })
  // Monday is on from the start, as the single day was before; Wednesday joins it.
  await expect(days.getByRole('button', { name: 'Lunes' })).toHaveAttribute('aria-pressed', 'true')
  await days.getByRole('button', { name: 'Miércoles' }).click()
  await expect(days.getByRole('button', { name: 'Miércoles' })).toHaveAttribute('aria-pressed', 'true')
  await page.getByLabel('Hora de inicio *').fill('08:00')
  await page.getByLabel('Hora de fin *').fill('10:00')
  await page.getByRole('button', { name: 'Agregar bloques' }).click()

  await expect.poll(() => seen.availabilityPosts).toEqual([
    { teacher_ci: '111', academic_period: 'II/2026', weekday: 'monday', start_time: '08:00', end_time: '10:00' },
    { teacher_ci: '111', academic_period: 'II/2026', weekday: 'wednesday', start_time: '08:00', end_time: '10:00' },
  ])
})

test('availability with a single day still adds one block', async ({ page }) => {
  const seen = await mockCatalogs(page)
  await page.goto('/academic-management?tab=availability')

  await page.getByRole('combobox', { name: /^Docente \*/ }).click()
  await page.getByRole('option', { name: /Ana Pérez/ }).click()
  await page.getByRole('combobox', { name: 'Período académico *' }).click()
  await page.getByRole('option', { name: /^II\/2026/ }).click()
  await page.getByLabel('Hora de inicio *').fill('14:00')
  await page.getByLabel('Hora de fin *').fill('16:00')
  await page.getByRole('button', { name: /^Agregar bloque/ }).click()

  await expect.poll(() => seen.availabilityPosts).toEqual([
    { teacher_ci: '111', academic_period: 'II/2026', weekday: 'monday', start_time: '14:00', end_time: '16:00' },
  ])
})
