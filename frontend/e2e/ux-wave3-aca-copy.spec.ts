import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

import { json, mockAcademicCatalogs, program } from './support/academic-catalogs'

const HASH = 'd3770a4b50f7f80b878010810f17f6cffbaa734c5449d5417576241dcf94a4cc'
const published = (id: number, sequence: number, effectiveFrom: string, blocks: unknown[]) => ({
  id, program_id: 1, academic_period: 'II/2026', effective_from: effectiveFrom, sequence, content_digest: HASH,
  source_draft_id: 8, created_by: 1, created_at: '2026-12-11T10:00:00', blocks,
})
const publishedBlock = (id: number, weekday: string) => ({
  id, source_block_id: id, source_offering_id: 1, source_subject_id: 1, source_group_id: 1, source_classroom_id: 1,
  subject_code: 'MED 0800', subject_name: 'Anatomía', group_code: 'M-02', semester: 1, classroom_code: 'COB-NUEVO-P3-A22',
  classroom_name: 'Aula 22', activity_type: 'theory', weekday, start_time: '08:00:00', end_time: '09:30:00', notes: null,
  assignments: [{ teacher_name: 'Ana Pérez' }],
})

async function openHistory(page: Page, publications: unknown[]) {
  await mockAcademicCatalogs(page, async (path, route) => {
    if (path === '/schedule-publications') { await json(route, publications); return true }
    return false
  })
  await page.goto('/schedule-planner')
  await page.getByRole('button', { name: 'Más acciones' }).click()
  await page.getByRole('menuitem', { name: 'Historial de publicaciones' }).click()
  const dialog = page.getByRole('dialog', { name: 'Historial de publicaciones' })
  await expect(dialog).toBeVisible()
  return dialog
}

test.describe('M13 the publication history speaks to a director, not to a developer', () => {
  test('weekdays are Spanish, dates are dd/mm/yyyy and the block count agrees', async ({ page }) => {
    const dialog = await openHistory(page, [
      published(1, 1, '2026-12-11', [publishedBlock(1, 'friday'), publishedBlock(2, 'thursday')]),
      published(2, 2, '2026-11-09', [publishedBlock(3, 'wednesday')]),
    ])

    await expect(dialog.getByRole('button', { name: /11\/12\/2026/ })).toContainText('Rev. 1')
    await expect(dialog.getByRole('button', { name: /09\/11\/2026/ })).toContainText('Rev. 2')
    await expect(dialog).not.toContainText('2026-12-11')
    await expect(dialog.getByText('2 bloques', { exact: false })).toBeVisible()
    await expect(dialog).toContainText('Viernes 08:00–09:30 · COB-NUEVO-P3-A22')
    await expect(dialog).toContainText('Jueves 08:00–09:30')
    await expect(dialog).not.toContainText(/\b(friday|thursday)\b/)

    await dialog.getByRole('button', { name: /09\/11\/2026/ }).click()
    await expect(dialog.getByText('1 bloque', { exact: false })).toBeVisible()
    await expect(dialog).not.toContainText('1 bloques')
    await expect(dialog).toContainText('Miércoles 08:00–09:30')
  })

  test('the 64-character hash and the draft number live behind «Ver detalles técnicos»', async ({ page }) => {
    const dialog = await openHistory(page, [published(1, 1, '2026-12-11', [publishedBlock(1, 'friday')])])

    await expect(dialog).not.toContainText(HASH)
    await expect(dialog).not.toContainText('Fuente #8')
    const details = dialog.getByRole('button', { name: 'Ver detalles técnicos' })
    await expect(details).toBeVisible()
    await details.click()
    await expect(dialog).toContainText(HASH)
    await expect(dialog).toContainText('Borrador de origen: #8')
  })

  test('cloning a publication still asks for a name and sends the publication id', async ({ page }) => {
    const clones: unknown[] = []
    await mockAcademicCatalogs(page, async (path, route) => {
      if (path === '/schedule-publications') { await json(route, [published(7, 1, '2026-12-11', [publishedBlock(1, 'friday')])]); return true }
      if (path === '/schedule-publications/7/clone') { clones.push(route.request().postDataJSON()); await json(route, { id: 55, program_id: 1, academic_period: 'II/2026', name: 'Copia', status: 'draft', program, active: true, created_at: '', updated_at: '' }, 201); return true }
      return false
    })
    await page.goto('/schedule-planner')
    await page.getByRole('button', { name: 'Más acciones' }).click()
    await page.getByRole('menuitem', { name: 'Historial de publicaciones' }).click()
    const dialog = page.getByRole('dialog', { name: 'Historial de publicaciones' })

    const clone = dialog.getByRole('button', { name: 'Clonar como borrador editable' })
    await expect(clone).toBeDisabled()
    await dialog.getByLabel('Nombre del nuevo borrador').fill('Copia')
    await clone.click()
    await expect.poll(() => clones).toEqual([{ name: 'Copia' }])
  })
})

test.describe('M13 a catalog dialog names the one record it creates or edits', () => {
  const cases: Array<[tab: string, create: string, edit: string]> = [
    ['programs', 'Agregar programa', 'Editar programa'],
    ['subjects', 'Agregar asignatura', 'Editar asignatura'],
    ['offerings', 'Agregar oferta académica', 'Editar oferta académica'],
    ['groups', 'Agregar grupo', 'Editar grupo'],
    ['classrooms', 'Agregar aula', 'Editar aula'],
  ]
  for (const [tab, create, edit] of cases) {
    test(`${tab}: «${create}» / «${edit}»`, async ({ page }) => {
      await mockAcademicCatalogs(page)
      await page.goto(`/academic-management?tab=${tab}`)

      await page.getByRole('button', { name: 'Agregar', exact: true }).click()
      await expect(page.getByRole('dialog').getByRole('heading', { name: create, exact: true })).toBeVisible()
      await page.getByRole('dialog').getByRole('button', { name: 'Cancelar' }).click()

      await page.getByRole('button', { name: 'Editar', exact: true }).first().click()
      await expect(page.getByRole('dialog').getByRole('heading', { name: edit, exact: true })).toBeVisible()
    })
  }
})

test('M13 a group with a single block reads «1 bloque», many read «n bloques»', async ({ page }) => {
  const block = (key: string, weekday: string) => ({
    key, semester: 1, group_code: 'M-1', subject_code: null, subject_name: 'Anatomía', activity_type: 'theory', weekday,
    start_time: '08:00', end_time: '09:30', teacher_ci: '111', teacher_name: 'Ana Pérez', classroom_code: 'A1', classroom_name: 'Aula 1', source_type: 'legacy',
  })
  const respond = (blocks: unknown[]) => async (path: string, route: import('@playwright/test').Route) => {
    if (!path.endsWith('/schedule-view')) return false
    await json(route, { academic_period: 'II/2026', source: 'current', reference_date: '2026-12-21', draft_id: null, semesters: [{ semester: 1, groups: ['M-1'] }], blocks })
    return true
  }
  await mockAcademicCatalogs(page, respond([block('a', 'lunes')]))
  await page.goto('/academic-management')
  await expect(page.getByRole('heading', { name: /Grupo M-1/ })).toContainText('1 bloque')
  await expect(page.getByRole('heading', { name: /Grupo M-1/ })).not.toContainText('1 bloques')

  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await mockAcademicCatalogs(page, respond([block('a', 'lunes'), block('b', 'martes')]))
  await page.goto('/academic-management')
  await expect(page.getByRole('heading', { name: /Grupo M-1/ })).toContainText('2 bloques')
})
