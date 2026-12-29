import { expect, test, type Page } from '@playwright/test'

import { authenticateAdmin } from './support/admin'
import { mockInbox } from './support/reenrollment-inbox'
import { FIRST_RENDER_MS } from './support/timing'

// UX wave 2 (S3, S5) · EST M-5 student list (sort, sticky head, portal and request columns, selection chip),
// M-8 student file (summary strip, older periods folded), M-11 intensive courses (amounts folded, no sideways table).

test.describe.configure({ timeout: 60_000 })
test.beforeEach(({ page }) => { page.on('pageerror', (error) => console.log(`PAGEERROR ${error.message}`)) })

const desktopOnly = (name: string) => name !== 'desktop-chromium'

// ── M-5 · student list ───────────────────────────────────────────────────────────────────────────

const account = (over: Record<string, unknown> = {}) => ({ is_active: true, must_change_password: false, temporary_issued_at: null, last_login: '2026-12-10T10:00:00', ...over })
const student = (index: number, over: Record<string, unknown> = {}) => ({
  id: 100 + index, document_number: String(5000000 + index), full_name: `Alumno ${String(index + 1).padStart(2, '0')} Rojas`, nationality: 'Boliviana', is_foreign: false,
  legacy_enrollment_status: 'Antiguo', last_term: 'II/2026', record_count: 6, account: null, reenrollment: null, ...over,
})
const students = [
  student(0, { account: account(), reenrollment: { request_id: 41, status: 'pendiente', term_code: 'I/2027' } }),
  student(1, { account: account({ must_change_password: true }), reenrollment: { request_id: 42, status: 'observada', term_code: 'I/2027' } }),
  student(2, { account: account({ is_active: false }), reenrollment: { request_id: 43, status: 'realizada', term_code: 'I/2027' } }),
  ...Array.from({ length: 27 }, (_, index) => student(index + 3)),
]

async function mockStudents(page: Page) {
  const urls: URL[] = []
  const posted: unknown[] = []
  await authenticateAdmin(page)
  await page.route((url) => url.pathname.startsWith('/api/admin/academic-records'), async (route) => {
    const url = new URL(route.request().url())
    urls.push(url)
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    if (url.pathname.endsWith('/student-accounts/temporary-passwords')) {
      posted.push(route.request().postDataJSON())
      return json({ credentials: [] })
    }
    if (url.pathname.endsWith('/students')) {
      const size = Number(url.searchParams.get('page_size') ?? 25)
      return json({ items: students.slice(0, size), total: students.length, page: 1, page_size: size })
    }
    return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ detail: `Unmocked E2E request: ${url.pathname}` }) })
  })
  return { urls, posted }
}

test('M-5 previous behaviour: the first request carries no sort and the old columns are still there', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'mobile-chromium', 'A phone shows two-line rows instead of the table (wave 3 B-7, ux-wave3-est-students.spec.ts)')
  const { urls } = await mockStudents(page)
  await page.goto('/students')
  await expect(page.getByRole('link', { name: 'Alumno 01 Rojas' })).toBeVisible()
  const listed = urls.filter((url) => url.pathname.endsWith('/students'))
  expect(listed.every((url) => !url.searchParams.has('sort') && !url.searchParams.has('dir'))).toBe(true)
  for (const name of ['Estudiante', 'Nacionalidad', 'Estado', 'Último período', 'Materias cursadas']) await expect(page.getByRole('columnheader', { name })).toBeVisible()
  await expect(page.getByRole('combobox', { name: 'Estado de inscripción' })).toBeVisible()
})

test('M-5 the list shows the portal account and the re-enrollment request of each student', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'mobile-chromium', 'A phone shows two-line rows instead of the table (wave 3 B-7, ux-wave3-est-students.spec.ts)')
  const { urls } = await mockStudents(page)
  await page.goto('/students')
  await expect(page.getByRole('columnheader', { name: 'Portal' })).toBeVisible()
  await expect(page.getByRole('columnheader', { name: 'Rematrícula' })).toBeVisible()
  expect(urls.filter((url) => url.pathname.endsWith('/students')).every((url) => url.searchParams.get('overview') === 'true')).toBe(true)

  const first = page.getByRole('row').filter({ hasText: 'Alumno 01 Rojas' })
  await expect(first).toContainText('Activa')
  await expect(first).toContainText('Pendiente')
  await expect(page.getByRole('row').filter({ hasText: 'Alumno 02 Rojas' })).toContainText('Con clave temporal')
  await expect(page.getByRole('row').filter({ hasText: 'Alumno 02 Rojas' })).toContainText('Observada')
  await expect(page.getByRole('row').filter({ hasText: 'Alumno 03 Rojas' })).toContainText('Deshabilitada')
  await expect(page.getByRole('row').filter({ hasText: 'Alumno 03 Rojas' })).toContainText('Realizada')
  const none = page.getByRole('row').filter({ hasText: 'Alumno 04 Rojas' })
  await expect(none).toContainText('Sin cuenta')
  await expect(none).toContainText('Sin solicitud')
})

test('M-5 the headings sort on the server and say which one is in force', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'mobile-chromium', 'A phone shows two-line rows instead of the table (wave 3 B-7, ux-wave3-est-students.spec.ts)')
  const { urls } = await mockStudents(page)
  await page.goto('/students')
  const last = () => urls.filter((url) => url.pathname.endsWith('/students')).at(-1)!
  await expect(page.getByRole('columnheader', { name: 'Estudiante' })).toHaveAttribute('aria-sort', 'ascending')

  await page.getByRole('button', { name: 'Estudiante', exact: true }).click()
  await expect.poll(() => [last().searchParams.get('sort'), last().searchParams.get('dir')]).toEqual(['name', 'desc'])
  await expect(page.getByRole('columnheader', { name: 'Estudiante' })).toHaveAttribute('aria-sort', 'descending')

  await page.getByRole('button', { name: 'Materias cursadas' }).click()
  await expect.poll(() => [last().searchParams.get('sort'), last().searchParams.get('dir')]).toEqual(['records', 'asc'])
  await page.getByRole('button', { name: 'Último período' }).click()
  await expect.poll(() => last().searchParams.get('sort')).toBe('last_term')
  await page.getByRole('button', { name: 'Nacionalidad' }).click()
  await expect.poll(() => last().searchParams.get('sort')).toBe('nationality')
  await page.getByRole('button', { name: 'Estado', exact: true }).click()
  await expect.poll(() => last().searchParams.get('sort')).toBe('status')
  expect(last().searchParams.get('page')).toBe('1')
})

test('M-5 the column heading stays at the top of the list while the rows scroll', async ({ page }, testInfo) => {
  test.skip(desktopOnly(testInfo.project.name), 'Desktop layout')
  await page.setViewportSize({ width: 1280, height: 720 })
  await mockStudents(page)
  await page.goto('/students')
  const region = page.getByRole('region', { name: 'Estudiantes' })
  await expect(region.getByRole('row')).toHaveCount(26)
  const box = (await region.boundingBox())!
  expect(box.y + box.height).toBeLessThanOrEqual(720)
  expect(await region.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)

  await region.hover()
  await page.mouse.wheel(0, 900)
  await expect.poll(() => region.evaluate((el) => el.scrollTop)).toBeGreaterThan(300)
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
  const head = region.getByRole('columnheader', { name: 'Estudiante' })
  expect((await head.boundingBox())!.y).toBeLessThanOrEqual(box.y + 2)
  await expect(head).toBeInViewport()
  await expect(page.getByRole('button', { name: 'Siguiente' })).toBeInViewport()
})

test('M-5 marked students show «N seleccionados · Limpiar» next to the filters and keep feeding «Generar claves»', async ({ page }, testInfo) => {
  const { posted } = await mockStudents(page)
  await page.goto('/students')
  await expect(page.getByText('seleccionados')).toHaveCount(0)
  await page.getByRole('checkbox', { name: 'Seleccionar a Alumno 01 Rojas' }).check()
  await page.getByRole('checkbox', { name: 'Seleccionar a Alumno 02 Rojas' }).check()
  const chip = page.getByRole('status').filter({ hasText: '2 seleccionados' })
  await expect(chip).toBeVisible()
  // On a phone the key generation sits in the «Acciones» menu (wave 3 B-7); the rule is the same.
  const phone = testInfo.project.name === 'mobile-chromium'
  const generate = (count: number) => (phone ? page.getByRole('menuitem', { name: `Generar claves temporales (${count})` }) : page.getByRole('button', { name: `Generar claves temporales (${count})` }))
  const openActions = async () => { if (phone) await page.getByRole('button', { name: 'Acciones' }).click() }
  await openActions()
  await expect(generate(2)).toBeEnabled()
  if (phone) await page.keyboard.press('Escape')

  await chip.getByRole('button', { name: 'Limpiar' }).click()
  await expect(page.getByText('2 seleccionados')).toHaveCount(0)
  await expect(page.getByRole('checkbox', { name: 'Seleccionar a Alumno 01 Rojas' })).not.toBeChecked()

  await page.getByRole('checkbox', { name: 'Seleccionar la página' }).check()
  await expect(page.getByRole('status').filter({ hasText: '25 seleccionados' })).toBeVisible()
  await openActions()
  await generate(25).click()
  await expect.poll(() => (posted[0] as { student_ids: number[] } | undefined)?.student_ids.length).toBe(25)
})

test('M-5 the list fits a phone without the page scrolling sideways', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile-chromium', 'Phone layout')
  await mockStudents(page)
  await page.goto('/students')
  await expect(page.getByRole('link', { name: 'Alumno 01 Rojas' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
})

// ── M-8 · student file ───────────────────────────────────────────────────────────────────────────

const record = (id: number, name: string, grade: number) => ({
  legacy_registration_id: id, subject_code: `MAT ${id}`, subject_name: name, group_code: 'M-01', shift: 'M', teacher_name: 'Ana Docente', status: 'aprobado', grade, in_curriculum: true,
})
const term = (code: string, year: number, kind: string, intensive = false) => ({ code, name: code, year, kind, is_intensive: intensive })
const detail = (withRequest: boolean) => ({
  student: {
    id: 100, document_number: '5000000', document_type: 'CI', first_names: 'Alumno', last_names: 'Rojas', full_name: 'Alumno 01 Rojas', birth_date: null, gender: null,
    nationality: 'Boliviana', birth_country: null, phone: null, personal_email: null, academic_email: null, school: null, address: null,
    curriculum_plan: 'Medicina', legacy_enrollment_status: 'Antiguo', is_foreign: false,
  },
  history: [
    { term: term('II/2026', 2026, 'II'), records: [record(1, 'Anatomía II', 80), record(2, 'Fisiología II', 70)] },
    { term: term('I/2026', 2026, 'I'), records: [record(3, 'Anatomía I', 60)] },
    { term: term('II/2025', 2025, 'II'), records: [record(4, 'Química', 90)] },
  ],
  account: account({ must_change_password: true }),
  reenrollment: withRequest ? { request_id: 41, status: 'pendiente', term_code: 'I/2027', target_semester: 4, window_id: 1 } : null,
})

async function mockStudentFile(page: Page, withRequest: boolean) {
  await page.route((url) => url.pathname === '/api/admin/academic-records/students/100', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify(detail(withRequest)),
  }))
}

test('M-8 the student file opens with a summary strip: semester, request with a link, portal and last average', async ({ page }) => {
  await mockInbox(page, { rows: 3 })
  await mockStudentFile(page, true)
  await page.goto('/students/100')
  const strip = page.getByRole('list', { name: 'Resumen del estudiante' })
  await expect(strip).toBeVisible()
  await expect(strip).toContainText('Semestre')
  await expect(strip).toContainText('4.º')
  await expect(strip).toContainText('Rematrícula I/2027')
  await expect(strip).toContainText('Pendiente')
  await expect(strip).toContainText('Portal')
  await expect(strip).toContainText('Con clave temporal')
  await expect(strip).toContainText('Promedio II/2026')
  await expect(strip).toContainText('75')
  // The strip is the first thing under the title: above the personal data.
  expect((await strip.boundingBox())!.y).toBeLessThan((await page.getByText('Datos personales').boundingBox())!.y)

  await strip.getByRole('link', { name: 'Ver solicitud' }).click()
  await expect(page).toHaveURL(/\/reenrollment\?request=41$/)
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'Valeria Mamani Quispe' })).toBeVisible()
})

// Wave-2 integration: the student file and the top-bar search both link with ?request=<id>; the old ?solicitud=<id> still opens it.
for (const param of ['request', 'solicitud']) {
  test(`the inbox opens request 41 from ?${param}= and drops the parameter when the sheet closes`, async ({ page }) => {
    await mockInbox(page, { rows: 3 })
    await page.goto(`/reenrollment?${param}=41&tab=requests`)
    const sheet = page.getByRole('dialog')
    await expect(sheet.getByRole('heading', { name: 'Valeria Mamani Quispe' })).toBeVisible({ timeout: FIRST_RENDER_MS })
    await page.keyboard.press('Escape')
    await expect(sheet).toBeHidden()
    await expect(page).not.toHaveURL(/request=|solicitud=/)
    await expect(page).toHaveURL(/tab=requests/)
  })
}

test('M-8 a student without a request says so and links nowhere', async ({ page }) => {
  await authenticateAdmin(page)
  await mockStudentFile(page, false)
  await page.goto('/students/100')
  const strip = page.getByRole('list', { name: 'Resumen del estudiante' })
  await expect(strip).toContainText('Sin solicitud de rematrícula')
  await expect(strip.getByRole('link')).toHaveCount(0)
})

test('M-8 the periods before the last one are folded and one click shows them all', async ({ page }) => {
  await authenticateAdmin(page)
  await mockStudentFile(page, false)
  await page.goto('/students/100')
  await expect(page.getByRole('heading', { name: 'Historial académico' })).toBeVisible()
  await expect(page.getByText('Fisiología II')).toBeVisible()
  await expect(page.getByText('Anatomía I', { exact: true })).toHaveCount(0)
  await expect(page.getByText('Química')).toHaveCount(0)

  await page.getByRole('button', { name: /Ver períodos anteriores \(2\)/ }).click()
  await expect(page.getByText('Anatomía I', { exact: true })).toBeVisible()
  await expect(page.getByText('Química')).toBeVisible()
  await expect(page.getByRole('button', { name: /Ocultar períodos anteriores/ })).toBeVisible()
})

test('M-8 previous behaviour: a student with a single period has nothing folded and the personal data and portal card remain', async ({ page }) => {
  await authenticateAdmin(page)
  await page.route((url) => url.pathname === '/api/admin/academic-records/students/100', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ ...detail(false), history: detail(false).history.slice(0, 1) }),
  }))
  await page.goto('/students/100')
  await expect(page.getByText('Datos personales')).toBeVisible()
  await expect(page.getByText('Portal del estudiante')).toBeVisible()
  await expect(page.getByRole('button', { name: /períodos anteriores/ })).toHaveCount(0)
  await expect(page.getByText('Fisiología II')).toBeVisible()
})

// ── M-11 · intensive courses ─────────────────────────────────────────────────────────────────────

const course = (id: number, name: string) => ({
  id, term_code: 'VER/2027', subject: { id, code: `BIO ${id}`, name }, teacher: { ci: '1', full_name: 'Ana Docente' }, price: 1650, required_enrolled: 4, paid_enrolled: 1, missing_enrolled: 3,
  is_covered: false, requested: 0, waiting_document_paid: 0, payment_ends_on: '2027-01-23', room_capacity: null, over_room_capacity: false, payment_warning: null, enrollment_starts_on: '2027-01-10', enrollment_ends_on: '2027-01-20',
  is_enrollment_open: true, status: 'open', closed_at: null, cancel_reason: null, blocks: [], theory_hours: 48, practice_hours: 16, teacher_pay: 2000,
  classes_start_on: '2027-01-25', classes_end_on: '2027-02-26', payment_plantilla: 'VERANO 2027',
})
async function mockIntensive(page: Page, calls: string[] = []) {
  await authenticateAdmin(page)
  await page.route((url) => url.pathname.startsWith('/api/admin/intensive-courses'), async (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api/admin/intensive-courses', '')
    calls.push(`${route.request().method()} ${path}`)
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    if (path === '/settings') return json({ theory_hourly_rate: 80, practice_hourly_rate: 60, price: 1650, enrollment_starts_on: null, enrollment_ends_on: null, payment_days: 3, is_configured: true })
    if (path === '') return json(Array.from({ length: 8 }, (_, index) => course(index + 1, `Curso de prueba ${index + 1}`)))
    return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ detail: `Unmocked E2E request: ${path}` }) })
  })
}

test('M-11 the amounts are one line you can unfold and the first courses are on screen', async ({ page }, testInfo) => {
  test.skip(desktopOnly(testInfo.project.name), 'Desktop layout')
  await page.setViewportSize({ width: 1280, height: 720 })
  await mockIntensive(page)
  await page.goto('/intensive-courses')
  const first = page.getByRole('row').filter({ hasText: 'Curso de prueba 1' })
  await expect(first).toBeVisible()
  const summary = page.getByRole('button', { name: /Montos de cursos intensivos/ })
  await expect(summary).toContainText('80')
  await expect(summary).toContainText('1.650 Bs')
  await expect(summary).toContainText('3 días para pagar')
  // The explanation is folded away, and three courses fit without scrolling.
  await expect(page.getByText('El precio por materia es fijo')).toBeHidden()
  for (const index of [1, 2, 3]) {
    const box = (await page.getByRole('row').filter({ hasText: `Curso de prueba ${index}` }).boundingBox())!
    expect(box.y + box.height).toBeLessThanOrEqual(720)
  }
  await summary.click()
  await expect(page.getByText('El precio por materia es fijo')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Cambiar montos' })).toBeVisible()
})

test('M-11 «Cambiar montos» is reachable from the folded line and opens the same form', async ({ page }) => {
  await mockIntensive(page)
  await page.goto('/intensive-courses')
  await page.getByRole('button', { name: 'Cambiar montos' }).click()
  await expect(page.getByLabel('Tarifa por hora de teoría (Bs)')).toHaveValue('80')
  await expect(page.getByRole('button', { name: 'Guardar montos' })).toBeVisible()
})

test('M-11 the course table fits the screen: Estado and Precio are visible and the enrollment dates live under «Inscritos para abrir»', async ({ page }, testInfo) => {
  test.skip(desktopOnly(testInfo.project.name), 'Desktop layout')
  await page.setViewportSize({ width: 1280, height: 720 })
  await mockIntensive(page)
  await page.goto('/intensive-courses')
  const table = page.locator('[data-slot="table-container"]').first()
  await expect(page.getByRole('columnheader', { name: 'Estado' })).toBeVisible()
  expect(await table.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  for (const name of ['Materia', 'Docente', 'Período', 'Inscritos para abrir', 'Precio', 'Estado']) await expect(page.getByRole('columnheader', { name, exact: true })).toBeVisible()
  await expect(page.getByRole('columnheader', { name: 'Inscripción', exact: true })).toHaveCount(0)
  const row = page.getByRole('row').filter({ hasText: 'Curso de prueba 1' })
  await expect(row).toContainText('1 de 4 pagados')
  await expect(row).toContainText('10/01')
  await expect(row).toContainText('20/01')
})
