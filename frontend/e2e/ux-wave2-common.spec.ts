import { expect, test, type Page } from '@playwright/test'

import { authenticateAdmin } from './support/admin'

// UX wave 2, S4: one period/month context for the monthly close, the academic screens and the intensive courses,
// and a top-bar search that finds students and re-enrollment requests and opens every result.

test.describe.configure({ timeout: 60_000 })

const json = (data: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(data) })
const MONTHS = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre']
const CALENDAR_MONTH = MONTHS[new Date().getMonth()]
const CALENDAR_YEAR = new Date().getFullYear()

const PERIODS = {
  billing: { month: 11, year: 2026 },
  academic: { active: 'I/2027', periods: ['I/2027', 'II/2026', 'I/2026'] },
}

/** Every API call answers 404 unless a test routes it; routes registered later win. */
async function mockAdmin(page: Page, periods: unknown = PERIODS) {
  await page.route((url) => url.pathname.startsWith('/api/'), (route) => route.fulfill(json({ detail: 'sin mock' }, 404)))
  await authenticateAdmin(page)
  await page.route('**/api/periods', (route) => (periods ? route.fulfill(json(periods)) : route.fulfill(json({ detail: 'no disponible' }, 500))))
}

// ── Month of the monthly close ───────────────────────────────────────────────

const MONTHLY_CLOSE_ROUTES = [
  '/upload', '/attendance', '/practice-attendance', '/observations', '/attendance-audit', '/planilla', '/reports',
]

test('every monthly-close screen starts from the billing period and shows it as a fixed label', async ({ page }) => {
  await mockAdmin(page)
  for (const route of MONTHLY_CLOSE_ROUTES) {
    await page.goto(route)
    await expect(page.getByTestId('month-period-label'), route).toHaveText('Período: Noviembre 2026')
  }
})

test('the month chosen on one screen is kept in the URL and carried to the next screens', async ({ page }) => {
  await mockAdmin(page)
  await page.goto('/planilla')
  await expect(page.locator('#planilla-month')).toContainText('Noviembre')

  await page.locator('#planilla-month').click()
  await page.getByRole('option', { name: 'Octubre' }).click()
  await expect(page.getByTestId('month-period-label')).toHaveText('Período: Octubre 2026')
  await expect(page).toHaveURL(/[?&]mes=10&anio=2026/)

  for (const route of MONTHLY_CLOSE_ROUTES) {
    await page.goto(route)
    await expect(page.getByTestId('month-period-label'), route).toHaveText('Período: Octubre 2026')
  }
})

test('a link with ?mes= and ?anio= wins over the billing period and the session, and the next screens keep it', async ({ page }) => {
  await mockAdmin(page)
  await page.goto('/observations?mes=10&anio=2026')
  await expect(page.getByTestId('month-period-label')).toHaveText('Período: Octubre 2026')
  await page.goto('/attendance?mes=9&anio=2026')
  await expect(page.getByTestId('month-period-label')).toHaveText('Período: Septiembre 2026')
  await page.goto('/reports')
  await expect(page.getByTestId('month-period-label')).toHaveText('Período: Septiembre 2026')
})

test('a month in the link that is not a real month is ignored', async ({ page }) => {
  await mockAdmin(page)
  await page.goto('/attendance?mes=13&anio=2026')
  await expect(page.getByTestId('month-period-label')).toHaveText('Período: Noviembre 2026')
})

test('the planilla keeps its tab next to the chosen month', async ({ page }) => {
  await mockAdmin(page)
  await page.goto('/planilla?tab=practicas&mes=8&anio=2026')
  await expect(page.getByTestId('month-period-label')).toHaveText('Período: Agosto 2026')
  await expect(page.getByRole('tab', { name: 'Prácticas' })).toHaveAttribute('aria-selected', 'true')
  await page.locator('#planilla-month').click()
  await page.getByRole('option', { name: 'Julio' }).click()
  await expect(page).toHaveURL(/tab=practicas/)
  await expect(page).toHaveURL(/mes=7/)
})

test('without a billing period the screens still open on the calendar month, as before', async ({ page }) => {
  await mockAdmin(page, null)
  await page.goto('/planilla')
  await expect(page.locator('#planilla-month')).toContainText(CALENDAR_MONTH)
  await expect(page.locator('#planilla-year')).toHaveValue(String(CALENDAR_YEAR))
})

// ── Academic period ──────────────────────────────────────────────────────────

const view = (period: string) => ({
  academic_period: period, source: 'current', reference_date: '2026-12-20', draft_id: null,
  semesters: [{ semester: 1, groups: ['M-1', 'M-2'] }],
  blocks: [
    {
      key: 'a', semester: 1, group_code: 'M-1', subject_code: null, subject_name: 'Anatomía Humana I', activity_type: 'theory',
      weekday: 'lunes', start_time: '08:00', end_time: '09:30', teacher_ci: '1', teacher_name: 'Rosa Quispe', classroom_code: null,
      classroom_name: null, source_type: 'legacy',
    },
    {
      key: 'b', semester: 1, group_code: 'M-1', subject_code: null, subject_name: 'Bioquímica I', activity_type: 'theory',
      weekday: 'martes', start_time: '10:00', end_time: '11:30', teacher_ci: '2', teacher_name: 'Luis Rojas', classroom_code: null,
      classroom_name: null, source_type: 'legacy',
    },
  ],
})

async function mockAcademic(page: Page, periods: unknown = PERIODS) {
  const viewRequests: URLSearchParams[] = []
  await mockAdmin(page, periods)
  await page.route((url) => url.pathname === '/api/admin/academic-management/schedule-view', (route) => {
    const params = new URL(route.request().url()).searchParams
    viewRequests.push(params)
    return route.fulfill(json(view(params.get('academic_period') ?? '')))
  })
  await page.route('**/api/admin/academic-management/schedule-drafts', (route) => route.fulfill(json([])))
  for (const resource of ['programs', 'subjects', 'offerings', 'groups', 'classrooms']) {
    await page.route(`**/api/admin/academic-management/${resource}`, (route) => route.fulfill(json([])))
  }
  return viewRequests
}

test('the academic period starts from the active one and is chosen among the periods that exist', async ({ page }) => {
  const requests = await mockAcademic(page)
  await page.goto('/academic-management')

  await expect(page.locator('#schedule-period')).toContainText('I/2027 · activo')
  await expect.poll(() => requests.at(-1)?.get('academic_period')).toBe('I/2027')

  await page.locator('#schedule-period').click()
  await expect(page.getByRole('option')).toHaveText(['I/2027 · activo', 'II/2026', 'I/2026'])
  await page.getByRole('option', { name: 'II/2026' }).click()
  await expect.poll(() => requests.at(-1)?.get('academic_period')).toBe('II/2026')
  await expect(page).toHaveURL(/period=II%2F2026/)
})

test('the chosen academic period follows the staff through the five screens', async ({ page }) => {
  await mockAcademic(page)
  await page.goto('/academic-management?tab=schedules&period=I%2F2026')
  await expect(page.locator('#schedule-period')).toContainText('I/2026')

  const screens: Array<[string, string]> = [
    ['conflicts', '#conflicts-period'], ['designation-load', '#load-period'], ['subjects', '#catalog-period'],
    ['groups', '#catalog-period'], ['availability', '#availability-period'],
  ]
  for (const [tab, selector] of screens) {
    await page.goto(`/academic-management?tab=${tab}&period=I%2F2026`)
    await expect(page.locator(selector), tab).toContainText('I/2026')
  }

  await page.goto('/academic-management?tab=conflicts')
  await expect(page.locator('#conflicts-period')).toContainText('I/2026')
})

test('a typo cannot be typed: the period is a list, not a text box', async ({ page }) => {
  await mockAcademic(page)
  await page.goto('/academic-management')
  await expect(page.locator('#schedule-period')).toBeVisible()
  await expect(page.locator('input#schedule-period')).toHaveCount(0)
  await expect(page.locator('#schedule-period')).toHaveAttribute('role', 'combobox')
})

test('the designation load and the availability also offer the period that follows the newest', async ({ page }) => {
  await mockAcademic(page)
  await page.goto('/academic-management?tab=designation-load')
  await page.locator('#load-period').click()
  await expect(page.getByRole('option')).toHaveText(['II/2027', 'I/2027 · activo', 'II/2026', 'I/2026'])
})

test('without the periods endpoint the schedules still open, on the period of the calendar', async ({ page }) => {
  const requests = await mockAcademic(page, null)
  await page.goto('/academic-management')
  const expected = `${new Date().getMonth() < 6 ? 'I' : 'II'}/${CALENDAR_YEAR}`
  await expect.poll(() => requests.at(-1)?.get('academic_period')).toBe(expected)
})

// ── Intensive courses ────────────────────────────────────────────────────────

const subjectOf = (id: number, code: string, name: string) => ({ id, code, name })
const course = (id: number, term: string, name: string) => ({
  id, term_code: term, subject: subjectOf(id, `C-${id}`, name), teacher: { ci: '123', full_name: 'Ana Docente' }, price: 1650, required_enrolled: 4, paid_enrolled: 1, missing_enrolled: 3, is_covered: false, requested: 0, waiting_document_paid: 0,
  is_enrollment_open: true, status: 'open', payment_ends_on: '2027-01-23', room_capacity: null, over_room_capacity: false, payment_warning: null,
  enrollment_starts_on: '2027-01-10', enrollment_ends_on: '2027-01-20', theory_hours: 48, practice_hours: 16, teacher_pay: 2000, closed_at: null,
  classes_start_on: '2027-01-25', classes_end_on: '2027-02-26', payment_plantilla: null, cancel_reason: null, blocks: [],
})

async function mockIntensive(page: Page) {
  const courseRequests: URLSearchParams[] = []
  await mockAdmin(page)
  await page.route('**/api/admin/intensive-courses/settings', (route) => route.fulfill(json({
    theory_hourly_rate: 50, practice_hourly_rate: 40, price: 1650, enrollment_starts_on: null, enrollment_ends_on: null, payment_days: 3, is_configured: true,
  })))
  await page.route((url) => url.pathname === '/api/admin/intensive-courses', (route) => {
    courseRequests.push(new URL(route.request().url()).searchParams)
    return route.fulfill(json([course(7, 'VER/2027', 'Biología'), course(8, 'INV/2026', 'Química')]))
  })
  await page.route((url) => url.pathname === '/api/admin/intensive-courses/enrollments', (route) => route.fulfill(json({ items: [], total: 0, page: 1, page_size: 25 })))
  await page.route('**/api/admin/intensive-courses/staff', (route) => route.fulfill(json([])))
  await page.route('**/api/teachers*', (route) => route.fulfill(json({ items: [], total: 0, page: 1, per_page: 500 })))
  await page.route('**/api/admin/academic-records/curricula', (route) => route.fulfill(json([])))
  return courseRequests
}

test('the period filter of the courses and of the requests lists the periods that exist and is shared', async ({ page }) => {
  const requests = await mockIntensive(page)
  await page.goto('/intensive-courses')

  await page.locator('#course-filter-term').click()
  await expect(page.getByRole('option')).toHaveText(['Todos', 'Verano 2027', 'Invierno 2026'])
  await page.getByRole('option', { name: 'Invierno 2026' }).click()
  await expect.poll(() => requests.at(-1)?.get('term_code')).toBe('INV/2026')
  await expect(page).toHaveURL(/term=INV%2F2026/)

  await page.getByRole('tab', { name: 'Solicitudes' }).click()
  await expect(page.locator('#ticket-filter-term')).toContainText('Invierno 2026')
})

test('«Abrir curso» builds the period from season and year and never suggests a plantilla two courses would share', async ({ page }) => {
  await mockIntensive(page)
  await page.goto('/intensive-courses')
  await page.getByRole('button', { name: 'Abrir curso' }).click()

  await expect(page.locator('input#course-term')).toHaveCount(0)
  await page.locator('#course-season').click()
  await page.getByRole('option', { name: 'Verano' }).click()
  await page.locator('#course-year').click()
  await page.getByRole('option', { name: String(CALENDAR_YEAR + 1) }).click()

  await expect(page.getByText(`Se guarda como VER/${CALENDAR_YEAR + 1}.`)).toBeVisible()
  await expect(page.locator('#course-plantilla')).toHaveValue('')

  // What the staff write stays when the period changes.
  await page.locator('#course-plantilla').fill('PLANTILLA PROPIA')
  await page.locator('#course-season').click()
  await page.getByRole('option', { name: 'Invierno' }).click()
  await expect(page.getByText(`Se guarda como INV/${CALENDAR_YEAR + 1}.`)).toBeVisible()
  await expect(page.locator('#course-plantilla')).toHaveValue('PLANTILLA PROPIA')
})

// ── Top-bar search ───────────────────────────────────────────────────────────

const SEARCH_RESULTS = {
  academic_period: 'II/2026',
  teachers: [{ ci: '7001001', full_name: 'Rosa Quispe', email: null }],
  subjects: [{ subject: 'Anatomía Humana I', semester: 'PRIMERO' }],
  groups: [{ group_code: 'M-1', semester: 1 }],
  students: [{ id: 41, full_name: 'Antonio Abreu Da Rocha', document_number: 'I-036323682' }],
  requests: [{ id: 9, full_name: 'Antonio Abreu Da Rocha', document_number: 'I-036323682', status: 'pendiente', term_code: 'I/2027' }],
}

async function mockSearch(page: Page) {
  await mockAcademic(page)
  await page.route('**/api/search*', (route) => route.fulfill(json(SEARCH_RESULTS)))
  await page.route('**/api/admin/reenrollment/requests/9', (route) => route.fulfill(json({ detail: 'sin mock' }, 404)))
}

async function search(page: Page, text: string) {
  const box = page.getByRole('combobox', { name: /Buscar docente/ })
  await box.fill(text)
  await expect(page.getByRole('listbox')).toBeVisible()
}

test('the search box promises what it finds and finds students and requests', async ({ page }) => {
  await mockSearch(page)
  await page.goto('/users')
  await expect(page.getByPlaceholder('Buscar docente, materia, grupo, estudiante o solicitud...')).toBeVisible()
  await search(page, 'Abreu')
  const groupLabels = page.locator('[data-slot="autocomplete-group-label"]')
  await expect(groupLabels).toHaveText(['Docentes', 'Estudiantes', 'Solicitudes de rematrícula', 'Materias', 'Grupos'])
  await expect(page.getByRole('option', { name: /Antonio Abreu Da Rocha/ })).toHaveCount(2)
})

test('a student result opens the student', async ({ page }) => {
  await mockSearch(page)
  await page.goto('/users')
  await search(page, 'Abreu')
  await page.getByRole('option', { name: /Antonio Abreu Da Rocha.*I-036323682/ }).first().click()
  await expect(page).toHaveURL(/\/students\/41$/)
})

test('a request result opens the request sheet of the inbox', async ({ page }) => {
  await mockSearch(page)
  await page.goto('/users')
  await search(page, 'Abreu')
  await page.getByRole('option', { name: /Pendiente · I\/2027/ }).click()
  await expect(page).toHaveURL(/\/reenrollment\?request=9/)
  await expect(page.getByRole('dialog')).toBeVisible()
})

test('a teacher result keeps opening the teacher', async ({ page }) => {
  await mockSearch(page)
  await page.goto('/users')
  await search(page, 'Rosa')
  await page.getByRole('option', { name: /Rosa Quispe/ }).click()
  await expect(page).toHaveURL(/\/teachers\/7001001$/)
})

test('a subject result opens the schedules filtered by that subject', async ({ page }) => {
  await mockSearch(page)
  await page.goto('/users')
  await search(page, 'Anatomía')
  await page.getByRole('option', { name: /Anatomía Humana I/ }).click()

  await expect(page).toHaveURL(/\/academic-management\?tab=schedules&subject=Anatom%C3%ADa\+Humana\+I&period=II%2F2026/)
  await expect(page.getByTestId('subject-filter')).toContainText('Anatomía Humana I')
  await expect(page.getByLabel(/Horario de .*, grupo M-1/)).toBeVisible()
  await expect(page.getByText('Bioquímica I')).toHaveCount(0)

  await page.getByRole('button', { name: 'Quitar filtro' }).click()
  await expect(page.getByTestId('subject-filter')).toHaveCount(0)
  await expect(page.getByText('Bioquímica I').first()).toBeVisible()
})

test('a group result opens the schedules of its semester and group', async ({ page }) => {
  await mockSearch(page)
  await page.goto('/users')
  await search(page, 'M-1')
  await page.getByRole('option', { name: /M-1.*1\.º semestre/ }).click()

  await expect(page).toHaveURL(/\/academic-management\?tab=schedules&semester=1&group=M-1&period=II%2F2026/)
  await expect(page.locator('#schedule-semester')).toContainText('1.º semestre')
  await expect(page.locator('#schedule-group')).toContainText('M-1')
})
