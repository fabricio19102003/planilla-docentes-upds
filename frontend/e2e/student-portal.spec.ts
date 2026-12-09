import { expect, test, type Page } from '@playwright/test'

import { es } from '../src/i18n/student/es'
import { ptBR } from '../src/i18n/student/pt-BR'

// S1/S2/S4/S6/S9: the redesigned student shell (desktop top nav, mobile notch bar, 404).

const studentProfile = {
  id: 7,
  document_number: '9876543',
  document_type: 'CI',
  first_names: 'Valeria',
  last_names: 'Mamani',
  full_name: 'Valeria Mamani',
  is_foreign: false,
  must_change_password: false,
}

const reenrollment = {
  window: { id: 1, term_code: 'I/2027', starts_on: '2027-01-10', ends_on: '2027-01-25', is_open: true },
  eligibility: {
    last_term: 'II/2026', graded_term: 'II/2026', primary_semester: 3, target_semester: 4, regular: [], recursado: [], pending: [],
    scholarship: { category: 'sin_beca', label: 'Sin beca', average: 72, cuota: 1150, cuotas: 5, total: 5750, never_failed: true },
    recursado_fee: {},
  },
  main_groups: [], groups_by_semester: {}, request: null,
  payment: { status: 'al_dia', reasons: [], manual_review: [], last_import_at: null, paid: { plantillas: [], totals: { monto_total: 0, monto_pagado: 0, monto_pendiente: 0 } } },
  gates: { is_foreign: false, migration_regularizado: null },
}

async function mockStudent(page: Page, extra: Record<string, unknown> = {}) {
  await page.addInitScript(() => {
    window.localStorage.setItem('student_token', 'e2e-student-token')
  })
  // Filter by pathname: a '**/api/**' glob also catches Vite's /src/api modules.
  await page.route((url) => url.pathname.startsWith('/api/'), async (route) => {
    const pathname = new URL(route.request().url()).pathname
    const mocks: Record<string, unknown> = { '/api/student-portal/me': studentProfile, ...extra }
    const [status, body] =
      pathname in mocks ? [200, mocks[pathname]] : [404, { detail: `Unmocked E2E request: ${pathname}` }]
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

const noHorizontalOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

test('desktop top nav marks the active destination and follows navigation', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Desktop navigation behavior')
  await mockStudent(page)
  await page.goto('/estudiante')

  const nav = page.getByRole('navigation', { name: 'Principal' })
  await expect(nav.getByRole('link')).toHaveCount(5)
  await expect(nav.getByRole('link', { name: 'Inicio' })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('navigation', { name: 'Navegación' })).toBeHidden()

  await nav.getByRole('link', { name: 'Mi horario' }).click()
  await expect(page).toHaveURL('/estudiante/horario')
  await expect(nav.getByRole('link', { name: 'Mi horario' })).toHaveAttribute('aria-current', 'page')
  await expect(nav.getByRole('link', { name: 'Inicio' })).not.toHaveAttribute('aria-current', 'page')
  expect(await noHorizontalOverflow(page)).toBe(true)
})

test('desktop nav links show a focus ring', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Desktop navigation behavior')
  await mockStudent(page)
  await page.goto('/estudiante')

  const second = page.getByRole('navigation', { name: 'Principal' }).getByRole('link', { name: 'Mi horario' })
  await second.focus()
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Tab')
  await expect(second).toBeFocused()
  expect(await second.evaluate((el) => getComputedStyle(el).outlineStyle)).not.toBe('none')
})

test('desktop account menu holds Cambiar contraseña and Salir', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Desktop navigation behavior')
  await mockStudent(page)
  await page.goto('/estudiante')

  await page.getByRole('button', { name: 'Cuenta de Valeria Mamani' }).click()
  await expect(page.getByRole('menuitem', { name: 'Cambiar contraseña' })).toBeVisible()
  await page.getByRole('menuitem', { name: 'Salir' }).click()
  await expect(page).toHaveURL('/estudiante/login')
})

for (const size of [{ width: 390, height: 844 }, { width: 320, height: 640 }]) {
  test(`mobile notch bar at ${size.width}px is visible and nothing overflows`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile-chromium', 'Mobile navigation behavior')
    await page.setViewportSize(size)
    await mockStudent(page)
    await page.goto('/estudiante')

    const bar = page.getByRole('navigation', { name: 'Navegación' })
    await expect(bar).toBeVisible()
    await expect(bar.getByRole('link')).toHaveCount(5)
    await expect(bar.getByRole('link', { name: 'Inicio' })).toHaveAttribute('aria-current', 'page')
    await expect(page.getByRole('navigation', { name: 'Principal' })).toBeHidden()
    expect(await noHorizontalOverflow(page)).toBe(true)

    for (const link of await bar.getByRole('link').all()) {
      const box = await link.boundingBox()
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
    }

    // Tab reaches the active tab and the ring (on its bubble) is visible; arrows move it on.
    const home = bar.getByRole('link', { name: 'Inicio' })
    await home.focus()
    await page.keyboard.press('ArrowRight')
    const next = bar.getByRole('link', { name: 'Horario' })
    await expect(next).toBeFocused()
    expect(await next.locator('.sp-notch-icon').evaluate((el) => getComputedStyle(el).outlineStyle)).not.toBe('none')

    await bar.getByRole('link', { name: 'Historial' }).click()
    await expect(page).toHaveURL('/estudiante/historial')
    await expect(bar.getByRole('link', { name: 'Historial' })).toHaveAttribute('aria-current', 'page')

    // Salir is two taps away: the avatar, then the menu item.
    await page.getByRole('button', { name: 'Cuenta de Valeria Mamani' }).click()
    await expect(page.getByRole('menuitem', { name: 'Salir' })).toBeVisible()
  })
}

test('unknown /estudiante route renders the contained 404 inside the shell', async ({ page }) => {
  await mockStudent(page)
  await page.goto('/estudiante/no-existe')

  await expect(page.getByRole('heading', { name: 'Esta página no tiene pulso.' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Volver a recepción' })).toHaveAttribute('href', '/estudiante')
  expect(await noHorizontalOverflow(page)).toBe(true)
  await page.getByRole('link', { name: 'Volver a recepción' }).click()
  await expect(page).toHaveURL('/estudiante')
})

test('Inicio shows the glass hero, the stats strip and does not overflow', async ({ page }, testInfo) => {
  await page.setViewportSize(testInfo.project.name === 'mobile-chromium' ? { width: 320, height: 640 } : { width: 1280, height: 800 })
  await mockStudent(page, {
    '/api/student-portal/reenrollment': reenrollment,
    '/api/student-portal/schedule': { status: { code: 'ok', message: null }, effective_from: null, entries: [], unscheduled: [] },
    '/api/student-portal/history': { history: [] },
    '/api/student-portal/migration-documents': { applies: false },
  })
  await page.goto('/estudiante')

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Hola, Valeria')
  // The hero follows the enablement steps: payments up to date and no request yet, so the next action is the group.
  await expect(page.getByRole('link', { name: es['cta.choose'] })).toHaveAttribute('href', '/estudiante/rematricula')
  await expect(page.getByRole('heading', { level: 2, name: 'Rematrícula' })).toBeVisible()
  // The cuota is a stat of the strip: its label, the figure with the Bs prefix and the number of cuotas.
  const cuota = page.getByRole('list', { name: 'Resumen académico' }).getByRole('listitem').filter({ hasText: 'Cuota mensual' })
  await expect(cuota).toContainText('Bs')
  await expect(cuota).toContainText('1.150')
  await expect(cuota).toContainText('× 5')
  await expect(cuota).toContainText(es['stats.informative'])
  // No published schedule: the «Hoy» card is hidden instead of saying there are no classes.
  await expect(page.getByText(es['today.eyebrow'])).toHaveCount(0)
  await expect(page.getByText(es['history.emptyText'])).toBeVisible()
  expect(await noHorizontalOverflow(page)).toBe(true)
})

test('Inicio with a completed request offers «Ver mi horario» and no deadline; the logo reads «Portal del estudiante»', async ({ page }) => {
  const done = {
    id: 5, window_id: 1, term_code: 'I/2027', target_semester: 4, status: 'realizada',
    main_group: { id: 7, code: 'M-01', shift: 'M' }, items: [], unscheduled_count: 0,
    observation_reason: null, observation_label: null, observation_message: null,
    snapshot: { scholarship: reenrollment.eligibility.scholarship, recursado_fee: {}, regular: [], recursado: [], pending: [] },
    submitted_at: '2027-01-12T14:00:00Z', handled_at: '2027-01-13T14:00:00Z',
  }
  await mockStudent(page, {
    '/api/student-portal/reenrollment': { ...reenrollment, request: done },
    '/api/student-portal/schedule': { status: { code: 'ok', message: null }, effective_from: null, entries: [], unscheduled: [] },
    '/api/student-portal/history': history,
    '/api/student-portal/migration-documents': { applies: false },
  })
  await page.goto('/estudiante')

  const hero = page.locator('.sph-hero-copy')
  await expect(hero.getByRole('link', { name: es['cta.schedule'] })).toHaveAttribute('href', '/estudiante/horario')
  await expect(hero).toContainText('realizada')
  await expect(hero).not.toContainText('25/01/2027')
  await expect(page.getByText(es['career.editBefore'])).toHaveCount(0)
  await expect(page.locator('header').getByText(es['logo.subtitle'])).toBeVisible()
  await expect(page.getByText('Sistema de Pago', { exact: false })).toHaveCount(0)
  // The big average is the one of the period that defines the scholarship (I/2026: 90), with comma decimals elsewhere.
  const average = page.getByRole('list', { name: 'Resumen académico' }).getByRole('listitem').filter({ hasText: 'Promedio' }).first()
  await expect(average).toContainText('90')
  await expect(average).toContainText('I/2026')
})

// S1/S2/S8/S9: Rematrícula receipt + sending state, Horario switch.

const group = (id: number, code: string, semester: number) => ({ id, code, shift: 'M', semester, capacity: 40, taken: 10, free: 30, is_full: false })
const reenrollmentWithRecursado = {
  window: { id: 1, term_code: 'I/2027', starts_on: '2027-01-10', ends_on: '2027-01-25', is_open: true },
  eligibility: {
    last_term: 'II/2026', graded_term: 'II/2026', primary_semester: 3, target_semester: 4,
    regular: [], pending: [{ code: 'CBC 0200', name: 'Bioquímica', semester: 2 }],
    recursado: [{ code: 'LIN 0130', name: 'Lingüística', semester: 2 }],
    scholarship: { category: 'sin_beca', label: 'Sin beca', average: 72, cuota: 1600, cuotas: 5, total: 8000, never_failed: false },
    recursado_fee: { per_subject: 1200, subjects: 1, charged_subjects: 1, total: 1200 },
  },
  main_groups: [group(7, 'M-01', 4)],
  groups_by_semester: { '2': [group(3, 'R-01', 2)] },
  request: null,
  payment: { status: 'al_dia', reasons: [], manual_review: [], last_import_at: null, paid: { plantillas: [], totals: { monto_total: 0, monto_pagado: 0, monto_pendiente: 0 } } },
  gates: { is_foreign: false, migration_regularizado: null },
}

test('Rematrícula prints the receipt with the total, shows the sending state and does not overflow', async ({ page }, testInfo) => {
  await page.setViewportSize(testInfo.project.name === 'mobile-chromium' ? { width: 320, height: 640 } : { width: 1280, height: 800 })
  const mocks: Record<string, unknown> = { '/api/student-portal/reenrollment': reenrollmentWithRecursado }
  await mockStudent(page, mocks)
  // The request takes a moment, so the sending state can be seen; afterwards the page reads the pending request.
  await page.route((url) => url.pathname === '/api/student-portal/reenrollment/request', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500))
    mocks['/api/student-portal/reenrollment'] = { ...reenrollmentWithRecursado, request: pendingRequest() }
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
  })
  await page.goto('/estudiante/rematricula')

  // S1: the estimate is labelled as such, the recursado rule in normal text, no «Total a pagar en caja».
  await expect(page.getByRole('heading', { name: 'Costo estimado del semestre' })).toBeVisible()
  await expect(page.getByText('Recursado: 1 materia · se cobra 1 × 1.200 Bs')).toBeVisible()
  await expect(page.getByText('Total a pagar en caja')).toHaveCount(0)
  const receipt = page.locator('.sp-receipt-ticket')
  await expect(receipt).toContainText('UPDS COBIJA')
  await expect(receipt).toContainText('Valeria Mamani · 9876543')
  await expect(receipt).toContainText('Cuotas × 1.600 Bs')
  // The subtotal column holds only the amount, on one line.
  const subtotal = receipt.locator('li').first().locator('span').last()
  await expect(subtotal).toHaveText('8.000 Bs')
  const lineHeight = await subtotal.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight))
  expect((await subtotal.boundingBox())?.height ?? 0).toBeLessThanOrEqual(lineHeight * 1.2)
  await expect(receipt.locator('.sp-receipt-total')).toContainText('9.200 Bs')
  await expect(receipt).toContainText('Montos informativos')

  // Registro adds and schedules the recursado and pendiente subjects: the student picks nothing for them.
  await expect(page.locator('select')).toHaveCount(0)
  await expect(page.getByRole('switch')).toHaveCount(0)
  await expect(page.getByText('Materias que vas a cursar además de tu semestre')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Lingüística' })).toBeVisible()
  await expect(page.getByText('Horario por asignar').first()).toBeVisible()
  await expect(receipt).toContainText('Recursado: Lingüística')
  await expect(receipt.locator('.sp-receipt-total')).toContainText('9.200 Bs')
  expect(await noHorizontalOverflow(page)).toBe(true)

  await page.getByRole('main').getByRole('radio').check()
  await page.getByRole('button', { name: 'Enviar solicitud' }).click()
  // A confirmation dialog summarizes the choice before sending.
  const confirm = page.getByRole('alertdialog')
  await expect(confirm).toContainText('Costo estimado del semestre')
  await expect(confirm).toContainText('1 materia · se cobra 1 × 1.200 Bs (1.200 Bs, en caja)')
  await confirm.getByRole('button', { name: 'Enviar solicitud' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Enviando tu solicitud a Registro…' })).toBeVisible()
  // The loader is a centered panel, fully inside the viewport and above the bottom bar.
  const loader = page.locator('.sp-printer')
  const loaderBox = (await loader.boundingBox())!
  const viewport = page.viewportSize()!
  expect(loaderBox.y).toBeGreaterThanOrEqual(0)
  expect(loaderBox.y + loaderBox.height).toBeLessThanOrEqual(viewport.height)
  const bar = page.getByRole('navigation', { name: 'Navegación' })
  if (await bar.isVisible()) expect(loaderBox.y + loaderBox.height).toBeLessThanOrEqual((await bar.boundingBox())!.y)
  await expect(page.getByText('Enviando tu solicitud a Registro…')).toHaveCount(2)
  await expect(page.getByRole('button', { name: /Enviar solicitud/ })).toBeDisabled()
  // S2/S3: one status block says it was sent and what is still needed: the recursado, en caja.
  const block = page.getByRole('status', { name: 'Qué sigue' })
  await expect(block).toContainText(es['sent.sent.title'])
  await expect(block).toContainText('En revisión')
  await expect(block).toContainText('Paga el recursado en caja (1 materia, 1.200 Bs) para que Registro complete tu rematrícula.')
  await expect(block).not.toContainText('No tienes que hacer nada más')
  expect(await noHorizontalOverflow(page)).toBe(true)
})

const pendingRequest = (over: Record<string, unknown> = {}) => ({
  id: 41, window_id: 1, term_code: 'I/2027', target_semester: 4, status: 'pendiente',
  main_group: { id: 7, code: 'M-01', shift: 'M' },
  items: [{ id: 1, kind: 'recursado', subject_code: 'LIN 0130', subject_name: 'Lingüística', semester: 2, group: null }],
  unscheduled_count: 1, observation_reason: null, observation_label: null, observation_message: null,
  snapshot: { ...reenrollmentWithRecursado.eligibility, regular: [{ code: 'FUN 0400', name: 'Fisiología II', semester: 4, is_elective: false }] },
  submitted_at: '2027-01-12T10:00:00', handled_at: null, ...over,
})

test('Rematrícula: an observed request leads with its reason-based step; a completed one shows the final view only', async ({ page }) => {
  const mocks: Record<string, unknown> = {
    '/api/student-portal/reenrollment': { ...reenrollmentWithRecursado, request: pendingRequest({
      status: 'observada', observation_reason: 'pago_pendiente', observation_label: 'Pago pendiente', observation_message: 'Falta la cuota 5.',
    }) },
  }
  await mockStudent(page, mocks)
  await page.goto('/estudiante/rematricula')
  const alert = page.getByRole('alert', { name: 'Qué sigue' })
  await expect(alert).toContainText('Registro observó tu solicitud: Pago pendiente.')
  await expect(alert).toContainText('Falta la cuota 5. Paga lo pendiente: las cuotas en pagos.upds.edu.bo y el recursado en caja.')
  const tracker = page.getByRole('list', { name: 'Pasos para tu rematrícula' })
  await expect(tracker.locator('.gt-step[data-tone="bad"]')).toContainText('Observada')
  const alertBox = (await alert.boundingBox())!
  expect(alertBox.y).toBeLessThan((await tracker.boundingBox())!.y)

  mocks['/api/student-portal/reenrollment'] = { ...reenrollmentWithRecursado, request: pendingRequest({ status: 'realizada', handled_at: '2027-01-14T10:00:00',
    items: [{ id: 1, kind: 'recursado', subject_code: 'LIN 0130', subject_name: 'Lingüística', semester: 2, group: { id: 3, code: 'R-01', shift: 'M', blocks: [] } }] }) }
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Tu grupo: M-01 · Mañana' })).toBeVisible()
  await expect(page.getByText('Fisiología II')).toBeVisible()
  await expect(page.getByRole('main').getByRole('radio')).toHaveCount(0)
  await expect(page.getByText('Costo estimado del semestre')).toHaveCount(0)
  await expect(page.getByText(/Abierta del/)).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Ver mi horario' })).toBeVisible()
  expect(await noHorizontalOverflow(page)).toBe(true)
})

const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
const scheduleEntry = (weekday: string, over: Record<string, unknown> = {}) => ({
  source: 'grupo', subject_code: 'MED 100', subject_name: `Anatomía ${weekday}`, group_code: 'M-01', weekday,
  start_time: '08:00', end_time: '09:30', classroom: { code: 'A-1', name: 'Aula 1' }, activity_type: 'theory',
  teacher_name: 'Docente A', term_code: 'I/2027', effective_from: '2027-02-01', is_upcoming: false, ...over,
})

test('Horario switches between Hoy, Semana and Próximo and does not overflow', async ({ page }, testInfo) => {
  await page.setViewportSize(testInfo.project.name === 'mobile-chromium' ? { width: 320, height: 640 } : { width: 1280, height: 800 })
  await mockStudent(page, {
    '/api/student-portal/schedule': {
      status: { code: 'ok', message: null }, effective_from: null, unscheduled: [],
      entries: [...WEEKDAYS.map((weekday) => scheduleEntry(weekday)), scheduleEntry('monday', { subject_name: 'Genética', start_time: '10:00', end_time: '11:00', is_upcoming: true, effective_from: '2099-03-01' })],
    },
  })
  await page.goto('/estudiante/horario')

  const tabs = page.getByRole('tablist', { name: 'Vista del horario' })
  await expect(tabs.getByRole('tab')).toHaveCount(3)
  // Every weekday has a class, so the switch starts on Hoy: one card for today.
  await expect(tabs.getByRole('tab', { name: 'Hoy' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('tabpanel').getByText(/^Hoy · /)).toHaveCount(1)
  expect(await noHorizontalOverflow(page)).toBe(true)

  // Labels do not touch, the targets are at least 44px and the strip fits the switch.
  const boxes = await Promise.all((await tabs.getByRole('tab').all()).map((tab) => tab.boundingBox()))
  for (const box of boxes) {
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(44)
  }
  for (let i = 1; i < boxes.length; i += 1) expect(boxes[i]!.x).toBeGreaterThanOrEqual(boxes[i - 1]!.x + boxes[i - 1]!.width - 0.5)
  const labels = await Promise.all((await tabs.locator('.sp-glass-switch-label').all()).map((label) => label.boundingBox()))
  for (let i = 1; i < labels.length; i += 1) expect(labels[i]!.x - (labels[i - 1]!.x + labels[i - 1]!.width)).toBeGreaterThanOrEqual(2)
  const strip = await page.locator('.sp-glass-stage').boundingBox()
  const switchBox = await tabs.boundingBox()
  expect(strip!.height - switchBox!.height).toBeLessThanOrEqual(48)
  expect(switchBox!.x).toBeGreaterThanOrEqual(strip!.x)
  expect(switchBox!.x + switchBox!.width).toBeLessThanOrEqual(strip!.x + strip!.width)

  await tabs.getByRole('tab', { name: 'Semana' }).click()
  await expect(tabs.getByRole('tab', { name: 'Semana' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('tabpanel').getByText('Anatomía monday')).toBeVisible()
  await expect(page.getByRole('tabpanel').getByText('Anatomía sunday')).toBeVisible()

  await tabs.getByRole('tab', { name: 'Próximo' }).click()
  await expect(page.getByRole('tabpanel').getByText('Genética')).toBeVisible()
  await expect(page.getByRole('tabpanel').getByText('Anatomía monday')).toHaveCount(0)
  await expect(page.getByText('Este horario todavía no empezó a regir; puede cambiar hasta esa fecha.')).toBeVisible()
  expect(await noHorizontalOverflow(page)).toBe(true)
})

// T9 (S2/S3): tooltips, collapsible Historial, the Hoy timeline and 320px on every upgraded screen.

const phone = { width: 320, height: 640 }
const history = {
  history: [
    {
      term: { code: 'II/2026', name: 'Segundo semestre 2026', year: 2026, kind: 'II', is_intensive: false },
      records: [
        { legacy_registration_id: 1, subject_code: 'MED 210', subject_name: 'Fisiología humana con laboratorio integrado', group_code: 'M-01', shift: 'M', teacher_name: 'Docente A', status: 'aprobado', grade: 82, in_curriculum: true },
        { legacy_registration_id: 2, subject_code: 'MED 220', subject_name: 'Bioquímica', group_code: 'M-02', shift: 'M', teacher_name: 'Docente B', status: 'reprobado', grade: 41, in_curriculum: false },
      ],
    },
    {
      term: { code: 'I/2026', name: 'Primer semestre 2026', year: 2026, kind: 'I', is_intensive: false },
      records: [
        { legacy_registration_id: 3, subject_code: 'MED 110', subject_name: 'Anatomía', group_code: 'M-01', shift: 'M', teacher_name: 'Docente A', status: 'aprobado', grade: 90, in_curriculum: true },
      ],
    },
  ],
  period_average: { term_code: 'I/2026', average: 90, subjects: 1 },
}
const intensiveCourse = (id: number, term: string, over: Record<string, unknown> = {}) => ({
  id, term_code: term, subject: { id, code: `MED 3${id}0`, name: id === 1 ? 'Fisiología humana con laboratorio integrado' : 'Bioquímica' },
  capacity: 30, enrolled: 12, free: 18, is_full: false, enrollment_starts_on: '2099-01-05', enrollment_ends_on: '2099-01-20',
  is_enrollment_open: true, theory_hours: 40, practice_hours: 20, status: 'open', price: { amount: 450, is_final: false },
  teacher_name: 'Docente con un nombre bastante largo', ...over,
})
const intensive = {
  courses: [intensiveCourse(1, 'VER/2099'), intensiveCourse(2, 'INV/2099', { is_full: true, free: 0, enrolled: 30 })],
  enrollments: [{ ...intensiveCourse(3, 'VER/2099'), enrolled_at: '2099-01-06T12:00:00Z' }],
}

test('Inicio tooltips open on keyboard focus and close with Escape', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Keyboard behavior')
  await mockStudent(page, {
    '/api/student-portal/reenrollment': reenrollment,
    '/api/student-portal/schedule': { status: { code: 'ok', message: null }, effective_from: null, entries: [], unscheduled: [] },
    '/api/student-portal/history': history,
    '/api/student-portal/migration-documents': { applies: false },
  })
  await page.goto('/estudiante')

  const trigger = page.getByRole('button', { name: 'Qué es el promedio', exact: true })
  await expect(trigger).toBeVisible()
  await expect(page.getByRole('tooltip')).toHaveCount(0)
  await trigger.focus()
  await expect(page.getByRole('tooltip')).toBeVisible()
  await expect(page.getByRole('tooltip')).toContainText('Promedio')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('tooltip')).toHaveCount(0)
})

test('Historial collapses a period and keeps the metrics', async ({ page }) => {
  await mockStudent(page, { '/api/student-portal/history': history })
  await page.goto('/estudiante/historial')

  await expect(page.getByText('Promedio del período I/2026').first()).toBeVisible()
  await expect(page.getByText('Materias aprobadas').first()).toBeVisible()
  const first = page.getByRole('button', { name: /^II\/2026/ })
  await expect(first).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByText('Bioquímica')).toBeVisible()
  await first.click()
  await expect(first).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByText('Bioquímica')).toBeHidden()
  await first.click()
  await expect(first).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByText('Bioquímica')).toBeVisible()
})

test('Horario Hoy renders the day timeline with a block for today\'s class', async ({ page }) => {
  await mockStudent(page, {
    '/api/student-portal/schedule': {
      status: { code: 'ok', message: null }, effective_from: null, unscheduled: [],
      entries: WEEKDAYS.map((weekday) => scheduleEntry(weekday)),
    },
  })
  await page.goto('/estudiante/horario')

  await expect(page.getByRole('tab', { name: 'Hoy' })).toHaveAttribute('aria-selected', 'true')
  const block = page.locator('.sp-day-block')
  await expect(block).toHaveCount(1)
  await expect(block.getByRole('heading', { level: 3 })).toContainText('Anatomía')
  await expect(block).toContainText('08:00')
})

// Compared with clientWidth: the phone emulation can report an innerWidth wider than the 320px layout.
const fitsLayoutWidth = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)

for (const [name, path] of [['Inicio', '/estudiante'], ['Rematrícula', '/estudiante/rematricula'], ['Historial', '/estudiante/historial'], ['Horario', '/estudiante/horario'], ['Cursos', '/estudiante/intensivos']]) {
  test(`${name} does not overflow at 320px`, async ({ page }) => {
    await page.setViewportSize(phone)
    await mockStudent(page, {
      '/api/student-portal/reenrollment': reenrollmentWithRecursado,
      '/api/student-portal/schedule': {
        status: { code: 'ok', message: null }, effective_from: null, unscheduled: [],
        entries: WEEKDAYS.map((weekday) => scheduleEntry(weekday, { subject_name: 'Fisiología humana con laboratorio integrado', teacher_name: 'Docente con un nombre bastante largo' })),
      },
      '/api/student-portal/history': history,
      '/api/student-portal/migration-documents': { applies: false },
      '/api/student-portal/intensive-courses': intensive,
    })
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.locator('[role=status][aria-label^="Cargando"]')).toHaveCount(0)
    expect(await fitsLayoutWidth(page), `${path} overflows at 320px`).toBe(true)
  })
}

test('the language switch changes the portal to Português, persists and sends Accept-Language', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Desktop navigation behavior')
  await mockStudent(page)
  const sent: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('/api/student-portal/')) sent.push(request.headers()['accept-language'] ?? '')
  })
  await page.goto('/estudiante')

  const nav = page.getByRole('navigation', { name: 'Principal' })
  const group = page.getByRole('radiogroup', { name: es['lang.label'] })
  await expect(group.getByRole('radio', { name: es['lang.es'] })).toBeChecked()
  await expect(group.getByRole('img', { name: es['lang.flag.es'] })).toBeVisible()
  await expect(group.getByRole('img', { name: es['lang.flag.pt'] })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', 'es')

  await group.getByRole('radio', { name: ptBR['lang.pt'] }).click()
  await expect(page.getByRole('radiogroup', { name: ptBR['lang.label'] })).toBeVisible()
  await expect(nav.getByRole('link', { name: ptBR['nav.schedule'] })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', 'pt-BR')
  expect(await page.evaluate(() => window.localStorage.getItem('sipad.student.lang'))).toBe('pt-BR')
  await expect.poll(() => sent.at(-1)).toBe('pt-BR')

  await page.reload()
  await expect(nav.getByRole('link', { name: ptBR['nav.schedule'] })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', 'pt-BR')
})

test('the login page offers the language switch', async ({ page }) => {
  await page.goto('/estudiante/login')
  const group = page.getByRole('radiogroup', { name: es['lang.label'] })
  await group.getByRole('radio', { name: ptBR['lang.pt'] }).click()
  await expect(page.getByRole('heading', { name: ptBR['portal.title'] })).toBeVisible()
  await expect(page.getByRole('button', { name: ptBR['login.submit'] })).toBeVisible()
})
