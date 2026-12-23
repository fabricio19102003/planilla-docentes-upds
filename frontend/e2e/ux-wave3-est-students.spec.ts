import { expect, test, type Page } from '@playwright/test'

import { authenticateAdmin } from './support/admin'

// UX wave 3 (S4) · EST M-9 import preview, B-1 student not found, B-7 student list on a phone.

test.describe.configure({ timeout: 60_000 })
test.beforeEach(({ page }) => { page.on('pageerror', (error) => console.log(`PAGEERROR ${error.message}`)) })

const phoneOnly = (name: string) => name !== 'mobile-chromium'
const desktopOnly = (name: string) => name !== 'desktop-chromium'
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

// ── M-9 · import history ─────────────────────────────────────────────────────────────────────────

const counts = (over: Record<string, number> = {}) => ({
  rows: 3, valid_rows: 1, error_rows: 2, students_new: 0, students_updated: 0, students_unchanged: 1, records_new: 0, records_updated: 0,
  records_unchanged: 1, terms_new: 0, subjects_new: 0, teachers_linked: 0, warnings: 1, ...over,
})
const issues = [
  { level: 'warning', row: null, rows: 1, message: 'Materia fuera de malla: ANA 0100 (Anatomía I)' },
  { level: 'error', row: 3, rows: 1, message: 'Estado de materia desconocido: En curso' },
  { level: 'error', row: 4, rows: 1, message: 'Estado de materia desconocido: Estado raro' },
]
const preview = (over: Record<string, unknown> = {}) => ({ file_name: 'gestion-2027.csv', file_sha256: 'a'.repeat(64), counts: counts(), terms: ['I/2027'], issues, ...over })
const MISSING = ['EstudianteNombre', 'EstudianteApellidos', 'EstudianteNroDocumento', 'GrupoNombre', 'OfertaGestion']

async function mockImport(page: Page, { previewBody, previewError }: { previewBody?: unknown; previewError?: string } = {}) {
  await authenticateAdmin(page)
  await page.route((url) => url.pathname.startsWith('/api/admin/academic-records'), (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/imports/preview')) return route.fulfill(previewError ? json({ detail: previewError }, 422) : json(previewBody ?? preview()))
    if (path.endsWith('/imports/apply')) return route.fulfill(json({ ...preview({ counts: counts({ rows: 1, valid_rows: 1, error_rows: 0, students_new: 1, records_new: 1, students_unchanged: 0, records_unchanged: 0, warnings: 0 }), issues: [] }), import_id: 9 }))
    if (path.endsWith('/imports')) return route.fulfill(json([]))
    return route.fulfill(json({ detail: `Unmocked E2E request: ${path}` }, 404))
  })
}

async function chooseAndPreview(page: Page) {
  await page.goto('/academic-history-import')
  await page.locator('#history-file').setInputFiles({ name: 'gestion-2027.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b\n1,2\n') })
  await page.getByRole('button', { name: 'Ver vista previa' }).click()
}

test('M-9 a file with missing columns lists them as bullets under one headline', async ({ page }) => {
  await mockImport(page, { previewError: `Faltan columnas: ${MISSING.join(', ')}` })
  await chooseAndPreview(page)
  const alert = page.getByRole('alert').filter({ hasText: 'Faltan 5 columnas' })
  await expect(alert).toBeVisible()
  await expect(alert.getByRole('listitem')).toHaveText(MISSING)
  await expect(alert).not.toContainText('EstudianteNombre, EstudianteApellidos')
})

test('M-9 previous behaviour: any other error of the file keeps the server message as the headline, with no list', async ({ page }) => {
  await mockImport(page, { previewError: 'El archivo no es un CSV válido' })
  await chooseAndPreview(page)
  const alert = page.getByRole('alert').filter({ hasText: 'El archivo no es un CSV válido' })
  await expect(alert).toBeVisible()
  await expect(alert.getByRole('listitem')).toHaveCount(0)
})

test('M-9 the preview opens with one headline, shows only the counters that are not zero and keeps the error and warning lists', async ({ page }) => {
  await mockImport(page)
  await chooseAndPreview(page)
  const review = page.getByRole('region', { name: '2. Revisar y confirmar' })
  await expect(review.getByRole('heading', { name: '2 filas con error no se importan; la fila válida sí' })).toBeVisible()
  for (const label of ['Filas leídas', 'Filas con error (se omiten)', 'Estudiantes sin cambios', 'Materias cursadas sin cambios']) await expect(review.getByText(label, { exact: true })).toBeVisible()
  for (const label of ['Estudiantes nuevos', 'Estudiantes actualizados', 'Materias cursadas nuevas', 'Períodos nuevos', 'Materias nuevas en el catálogo']) await expect(review.getByText(label, { exact: true })).toHaveCount(0)
  await expect(review).toContainText('Materia fuera de malla: ANA 0100 (Anatomía I) · 1 fila(s)')
  await expect(review).toContainText('Fila 3: Estado de materia desconocido: En curso')
  await expect(review).toContainText('Períodos del archivo: I/2027')
  await expect(review.getByRole('button', { name: 'Importar 1 fila(s)' })).toBeEnabled()
})

test('M-9 with no valid row the headline says to fix the file and the button stays off with its reason', async ({ page }) => {
  await mockImport(page, { previewBody: preview({ counts: counts({ valid_rows: 0, error_rows: 3, students_unchanged: 0, records_unchanged: 0 }) }) })
  await chooseAndPreview(page)
  const review = page.getByRole('region', { name: '2. Revisar y confirmar' })
  await expect(review.getByRole('heading', { name: '3 filas con error: corrige el archivo y vuelve a cargarlo' })).toBeVisible()
  await expect(review.getByRole('button', { name: 'Importar 0 fila(s)' })).toBeDisabled()
  await expect(review.getByRole('status').filter({ hasText: 'No hay filas válidas para importar' })).toBeVisible()
})

test('M-9 a clean file has no error headline and the success after importing shows only the counters that moved', async ({ page }) => {
  await mockImport(page, { previewBody: preview({ counts: counts({ rows: 1, valid_rows: 1, error_rows: 0, students_new: 1, records_new: 1, students_unchanged: 0, records_unchanged: 0, warnings: 0 }), issues: [] }) })
  await chooseAndPreview(page)
  const review = page.getByRole('region', { name: '2. Revisar y confirmar' })
  await expect(review.getByRole('button', { name: 'Importar 1 fila(s)' })).toBeEnabled()
  await expect(review.getByRole('heading', { name: /con error/ })).toHaveCount(0)
  await review.getByRole('button', { name: 'Importar 1 fila(s)' }).click()
  const done = page.getByRole('status').filter({ hasText: 'Historial importado desde gestion-2027.csv' })
  await expect(done).toBeVisible()
  await expect(done.getByText('Estudiantes nuevos', { exact: true })).toBeVisible()
  await expect(done.getByText('Estudiantes actualizados', { exact: true })).toHaveCount(0)
  await expect(done.getByText('Períodos nuevos', { exact: true })).toHaveCount(0)
})

// ── B-1 · student not found ──────────────────────────────────────────────────────────────────────

test('B-1 an unknown student offers «Volver a estudiantes» and no «Reintentar»', async ({ page }) => {
  await authenticateAdmin(page)
  await page.route((url) => url.pathname === '/api/admin/academic-records/students/999', (route) => route.fulfill(json({ detail: 'Estudiante no encontrado' }, 404)))
  await page.goto('/students/999')
  const alert = page.getByRole('alert').filter({ hasText: 'Estudiante no encontrado' })
  await expect(alert).toBeVisible()
  await expect(page.getByRole('button', { name: 'Reintentar' })).toHaveCount(0)
  await alert.getByRole('link', { name: 'Volver a estudiantes' }).click()
  await expect(page).toHaveURL('/students')
})

test('B-1 previous behaviour: a failure that can pass (server error) keeps «Reintentar» and asks the server again', async ({ page }) => {
  await authenticateAdmin(page)
  let calls = 0
  await page.route((url) => url.pathname === '/api/admin/academic-records/students/999', (route) => { calls += 1; return route.fulfill(json({ detail: 'Error interno' }, 500)) })
  await page.goto('/students/999')
  const alert = page.getByRole('alert').filter({ hasText: 'Error interno' })
  await expect(alert.getByRole('button', { name: 'Reintentar' })).toBeVisible()
  await expect(alert.getByRole('link', { name: 'Volver a estudiantes' })).toHaveCount(0)
  const before = calls
  await alert.getByRole('button', { name: 'Reintentar' }).click()
  await expect.poll(() => calls).toBeGreaterThan(before)
  await expect(page.getByRole('link', { name: 'Volver a estudiantes' })).toHaveCount(1)
})

// ── B-7 · the list on a phone ────────────────────────────────────────────────────────────────────

const account = { is_active: true, must_change_password: false, temporary_issued_at: null, last_login: '2026-12-10T10:00:00' }
const student = (index: number, over: Record<string, unknown> = {}) => ({
  id: 100 + index, document_number: `I-${5000000 + index}`, full_name: `Alumno ${String(index + 1).padStart(2, '0')} Rojas`, nationality: 'Boliviana', is_foreign: false,
  legacy_enrollment_status: 'Antiguo', last_term: 'II/2026', record_count: 6, account: null, reenrollment: null, ...over,
})
const students = [student(0, { account, reenrollment: { request_id: 41, status: 'pendiente', term_code: 'I/2027' }, is_foreign: true, nationality: 'Brasileña' }), ...Array.from({ length: 11 }, (_, index) => student(index + 1))]

async function mockStudents(page: Page) {
  const posted: unknown[] = []
  const urls: URL[] = []
  await authenticateAdmin(page)
  await page.route((url) => url.pathname.startsWith('/api/admin/academic-records'), (route) => {
    urls.push(new URL(route.request().url()))
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/student-accounts/temporary-passwords')) { posted.push(route.request().postDataJSON()); return route.fulfill(json({ credentials: [] })) }
    if (path.endsWith('/students')) return route.fulfill(json({ items: students, total: students.length, page: 1, page_size: 25 }))
    return route.fulfill(json({ detail: `Unmocked E2E request: ${path}` }, 404))
  })
  return { posted, urls }
}

test('B-7 on a phone each student is a two-line row and the list does not scroll sideways', async ({ page }, testInfo) => {
  test.skip(phoneOnly(testInfo.project.name), 'Phone layout')
  await mockStudents(page)
  await page.goto('/students')
  const region = page.getByRole('region', { name: 'Estudiantes' })
  const row = region.getByRole('listitem').filter({ hasText: 'Alumno 01 Rojas' })
  await expect(row.getByRole('link', { name: 'Alumno 01 Rojas' })).toBeVisible()
  await expect(row).toContainText('I-5000000 · Antiguo · II/2026')
  await expect(row).toContainText('Extranjero')
  await expect(page.getByRole('table')).toHaveCount(0)
  await expect(region.getByRole('checkbox', { name: /^Seleccionar a / })).toHaveCount(12)
  expect(await region.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  // Two lines: name, then document · status · period; a row stays compact (the table row was about 56 px).
  expect((await row.boundingBox())!.height).toBeLessThanOrEqual(72)
})

test('B-7 on a phone one selector and one button sort the list on the server, as the headings did', async ({ page }, testInfo) => {
  test.skip(phoneOnly(testInfo.project.name), 'Phone layout')
  const { urls } = await mockStudents(page)
  await page.goto('/students')
  await expect(page.getByRole('link', { name: 'Alumno 01 Rojas' })).toBeVisible()
  const last = () => urls.filter((url) => url.pathname.endsWith('/students')).at(-1)!
  await page.getByRole('combobox', { name: 'Ordenar por' }).click()
  await page.getByRole('option', { name: 'Último período' }).click()
  await expect.poll(() => [last().searchParams.get('sort'), last().searchParams.get('dir')]).toEqual(['last_term', 'asc'])
  await page.getByRole('button', { name: 'Invertir el orden' }).click()
  await expect.poll(() => [last().searchParams.get('sort'), last().searchParams.get('dir')]).toEqual(['last_term', 'desc'])
})

test('B-7 on a phone the header has one «Acciones» menu with the key generation (fed by the marked rows) and the import', async ({ page }, testInfo) => {
  test.skip(phoneOnly(testInfo.project.name), 'Phone layout')
  const { posted } = await mockStudents(page)
  await page.goto('/students')
  await expect(page.getByRole('main').getByRole('link', { name: 'Importar historial' })).toBeHidden()
  const trigger = page.getByRole('button', { name: 'Acciones' })
  // The two stacked buttons took ~90 px before the filters: one menu button now.
  expect((await trigger.boundingBox())!.height).toBeLessThanOrEqual(44)
  await trigger.click()
  await expect(page.getByRole('menuitem', { name: 'Importar historial' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Generar claves temporales' })).toBeDisabled()
  await page.keyboard.press('Escape')

  await page.getByRole('checkbox', { name: 'Seleccionar a Alumno 01 Rojas' }).check()
  await page.getByRole('checkbox', { name: 'Seleccionar a Alumno 02 Rojas' }).check()
  await expect(page.getByRole('status').filter({ hasText: '2 seleccionados' })).toBeVisible()
  await trigger.click()
  await page.getByRole('menuitem', { name: 'Generar claves temporales (2)' }).click()
  await expect.poll(() => (posted[0] as { student_ids: number[] } | undefined)?.student_ids).toEqual([100, 101])

  await trigger.click()
  await page.getByRole('menuitem', { name: 'Importar historial' }).click()
  await expect(page).toHaveURL('/academic-history-import')
})

test('B-7 previous behaviour: from the tablet width the table and both header buttons stay, with no «Acciones» menu', async ({ page }, testInfo) => {
  test.skip(desktopOnly(testInfo.project.name), 'Desktop layout')
  await mockStudents(page)
  await page.goto('/students')
  await expect(page.getByRole('table')).toBeVisible()
  await expect(page.getByRole('columnheader', { name: 'Materias cursadas' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Generar claves temporales' })).toBeVisible()
  await expect(page.getByRole('main').getByRole('link', { name: 'Importar historial' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Acciones' })).toBeHidden()
})
