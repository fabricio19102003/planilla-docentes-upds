import { expect, test } from '@playwright/test'

import { authenticateAdmin } from './support/admin'
import { mockAcademicCatalogs } from './support/academic-catalogs'

const sidebar = (page: import('@playwright/test').Page) => page.getByRole('complementary', { name: 'Navegación principal' })
const sections = (page: import('@playwright/test').Page) => sidebar(page).getByRole('navigation', { name: 'Secciones' })

test.describe('sidebar grouping (M11)', () => {
  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-chromium', 'The accordion sidebar is the desktop layout')
    await authenticateAdmin(page)
  })

  test('the curriculum and the group opening sit under Académico, not under Estudiantes', async ({ page }) => {
    await page.goto('/curriculum')
    const academic = sections(page).getByRole('button', { name: /^Académico/ })
    await expect(academic).toHaveAttribute('aria-expanded', 'true')
    for (const name of ['Malla curricular', 'Apertura de grupos']) {
      await expect(sections(page).getByRole('link', { name, exact: true })).toBeVisible()
    }
    await expect(sections(page).getByRole('button', { name: /^Estudiantes/ })).toHaveAttribute('aria-expanded', 'false')

    await sections(page).getByRole('button', { name: /^Estudiantes/ }).click()
    const students = sections(page).getByRole('link')
    await expect(students.filter({ hasText: /^(Estudiantes|Rematrícula|Cursos intensivos|Pagos|Tickets financieros|Documentos de identidad|Importar historial)$/ })).toHaveCount(7)
    await expect(academic).toHaveAttribute('aria-expanded', 'false')
  })

  test('the page title in the header is the sidebar label, and the screen heading says the same', async ({ page }) => {
    const cases: Array<[string, string]> = [
      ['/upload', 'Carga de datos'],
      ['/attendance', 'Asistencia teórica'],
      ['/practice-attendance', 'Asistencia prácticas'],
    ]
    for (const [path, label] of cases) {
      await page.goto(path)
      await expect(sections(page).getByRole('link', { name: label, exact: true }), `${path} sidebar`).toBeVisible()
      await expect(page.getByRole('heading', { name: label, exact: true }).first(), `${path} heading`).toBeVisible()
      await expect(page.getByRole('banner').getByText(label, { exact: true }), `${path} header`).toBeVisible()
    }
  })

  test('the quick access is one row of icons that keeps a name and a tooltip', async ({ page }) => {
    await page.goto('/curriculum')
    const quick = sidebar(page).getByRole('navigation', { name: 'Accesos rápidos' })
    const links = quick.getByRole('link')
    await expect(links).toHaveCount(5)
    for (const name of ['Dashboard', 'Planilla', 'Asistencia teórica', 'Mensajes', 'Exámenes']) {
      await expect(quick.getByRole('link', { name, exact: true })).toBeVisible()
    }
    const tops = await links.evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().top)))
    expect(new Set(tops).size, 'all five links share one row').toBe(1)
    const box = await quick.boundingBox()
    expect(box?.height ?? 999).toBeLessThan(90)

    await quick.getByRole('link', { name: 'Planilla', exact: true }).hover()
    await expect(page.locator('[data-slot="tooltip-popup"]')).toHaveText('Planilla')
    await quick.getByRole('link', { name: 'Planilla', exact: true }).click()
    await expect(page).toHaveURL(/\/planilla$/)
  })

  for (const [width, height] of [[1440, 900]]) {
    test(`with a group open every section stays in view at ${width}×${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height })
      for (const path of ['/upload', '/curriculum', '/students']) {
        await page.goto(path)
        await expect(sections(page).getByRole('button', { name: /^Estudiantes/ })).toBeVisible()
        const overflow = await sidebar(page).locator('[data-slot="sidebar-content"]').evaluate((node) => node.scrollHeight - node.clientHeight)
        expect(overflow, `${path} scrolls the sidebar by ${overflow}px`).toBeLessThanOrEqual(0)
      }
    })
  }
})

test('the subjects catalog is not a second door to the curriculum: it points at Malla curricular', async ({ page }) => {
  await mockAcademicCatalogs(page)
  await page.goto('/academic-management?tab=subjects')

  const section = page.getByRole('region', { name: 'Asignaturas' })
  await expect(section.getByRole('heading', { name: 'Asignaturas', exact: true })).toBeVisible()
  await expect(section).not.toContainText('Malla curricular:')
  const link = section.getByRole('link', { name: 'Malla curricular' })
  await expect(link).toHaveAttribute('href', '/curriculum')
  await link.click()
  await expect(page).toHaveURL(/\/curriculum$/)
})
