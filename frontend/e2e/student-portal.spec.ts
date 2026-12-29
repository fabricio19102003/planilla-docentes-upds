import { expect, test, type FileChooser, type Page, type Route } from '@playwright/test'

import { es } from '../src/i18n/student/es'
import { ptBR } from '../src/i18n/student/pt-BR'
import { MIGRATORY, acceptTerms, addSides, chooseDocument, fileInput, flow, nextButton, openFlow, submitButton } from './support/document-flow'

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
  window: { id: 1, term_code: 'I/2027', starts_on: '2027-01-10', ends_on: '2027-01-25', is_open: true, seat_days: 3, payment_days: 5, payment_deadline: '2027-01-30' },
  eligibility: {
    last_term: 'II/2026', graded_term: 'II/2026', primary_semester: 3, target_semester: 4, regular: [], recursado: [], pending: [],
    scholarship: { category: 'sin_beca', label: 'Sin beca', average: 72, cuota: 1150, cuotas: 5, total: 5750, never_failed: true },
    recursado_fee: {},
  },
  main_groups: [], groups_by_semester: {}, request: null,
  to_pay: null, financial_status: 'en_orden', financial_message: null,
  payment: { status: 'al_dia', reasons: [], manual_review: [], last_import_at: null, paid: { plantillas: [], totals: { monto_total: 0, monto_pagado: 0, monto_pendiente: 0 } } },
  gates: { is_foreign: false, migration_regularizado: null, document_status: 'aprobado', step: 'eleccion', can_edit: true, can_cancel: false, payment_registered: false },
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
  // Each label is on screen twice (short below lg, full from lg up); the accessible name is the visible one.
  const destinations = ['Inicio', 'Mi horario', 'Rematrícula', 'Historial académico', 'Cursos de verano e invierno', 'Exámenes']
  await expect(nav.getByRole('link')).toHaveCount(destinations.length)
  for (const name of destinations) await expect(nav.getByRole('link', { name, exact: true })).toBeVisible()
  await expect(nav.getByRole('link', { name: 'Inicio' })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('navigation', { name: 'Navegación' })).toBeHidden()

  await nav.getByRole('link', { name: 'Mi horario' }).click()
  await expect(page).toHaveURL('/estudiante/horario')
  await expect(nav.getByRole('link', { name: 'Mi horario' })).toHaveAttribute('aria-current', 'page')
  await expect(nav.getByRole('link', { name: 'Inicio' })).not.toHaveAttribute('aria-current', 'page')
  expect(await noHorizontalOverflow(page)).toBe(true)

  await nav.getByRole('link', { name: 'Exámenes' }).click()
  await expect(page).toHaveURL('/estudiante/examenes')
  await expect(nav.getByRole('link', { name: 'Exámenes' })).toHaveAttribute('aria-current', 'page')
  await expect(nav.getByRole('link', { name: 'Mi horario' })).not.toHaveAttribute('aria-current', 'page')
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
    // ux-wave2 M-1: Exámenes moved to the account menu so the five tabs are wide enough not to touch
    await expect(bar.getByRole('link')).toHaveText(['Inicio', 'Horario', 'Rematrícula', 'Historial', 'Cursos'])
    await expect(bar.getByRole('link', { name: 'Inicio' })).toHaveAttribute('aria-current', 'page')
    await expect(page.getByRole('navigation', { name: 'Principal' })).toBeHidden()
    expect(await noHorizontalOverflow(page)).toBe(true)

    for (const link of await bar.getByRole('link').all()) {
      const box = await link.boundingBox()
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
      // Every destination, Exámenes included, sits fully inside the viewport.
      expect(box?.x ?? -1).toBeGreaterThanOrEqual(0)
      expect((box?.x ?? 0) + (box?.width ?? Infinity)).toBeLessThanOrEqual(size.width)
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

    await page.getByRole('button', { name: 'Cuenta de Valeria Mamani' }).click()
    await page.getByRole('menuitem', { name: 'Exámenes' }).click()
    await expect(page).toHaveURL('/estudiante/examenes')
    expect(await noHorizontalOverflow(page)).toBe(true)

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
const subject = (code: string, name: string, semester: number) => ({ code, name, semester, is_elective: false })
const plansOf = (reprobadas: number) => ({
  semester: { category: 'diferenciado_20', label: 'Diferenciado 20%', cuota: 1320, cuotas: 5, total: 6600, counted_subjects: 2 + reprobadas },
  reprobadas: reprobadas === 0 ? null : { subjects: reprobadas, charged: reprobadas, cuota: 240 * reprobadas, cuotas: 5, total: 1200 * reprobadas },
})
const firstPaymentOf = (reprobadas: number) => ({
  amount: 1570 + 240 * reprobadas, source: 'computed',
  lines: [
    { label: 'Cuota 1 del plan Diferenciado 20%', amount: 1320 },
    ...(reprobadas > 0 ? [{ label: 'Cuota 1 de materias reprobadas', amount: 240 * reprobadas }] : []),
    { label: 'Carnet universitario', amount: 250 },
  ],
})
const alDia = { status: 'al_dia', reasons: [], manual_review: [], last_import_at: null, due: { amount: 0, source: 'report', lines: [] }, paid: { plantillas: [], totals: { monto_total: 0, monto_pagado: 0, monto_pendiente: 0 } } }
const reenrollmentWithRecursado = {
  window: { id: 1, term_code: 'I/2027', starts_on: '2027-01-10', ends_on: '2027-01-25', is_open: true, seat_days: 3, payment_days: 5, payment_deadline: '2027-01-30' },
  eligibility: {
    last_term: 'II/2026', graded_term: 'II/2026', primary_semester: 3, target_semester: 4,
    regular: [subject('FUN 0400', 'Fisiología II', 4), subject('INF 0410', 'Informática II', 4)],
    pending: [subject('CBC 0200', 'Bioquímica', 2)],
    recursado: [subject('LIN 0130', 'Lingüística', 2), subject('MRF 0110', 'Morfología', 2)],
    blocked: [{ code: 'MRF 0300', name: 'Fisiopatología', semester: 4, missing: ['MRF 0110'] }],
    scholarship: { category: 'sin_beca', label: 'Sin beca', average: 72, cuota: 1600, cuotas: 5, total: 8000, never_failed: false },
    recursado_fee: { per_subject: 1200, subjects: 2, charged_subjects: 2, total: 2400 },
  },
  plans: plansOf(2),
  first_payment: firstPaymentOf(2),
  main_groups: [group(7, 'M-01', 4)],
  groups_by_semester: { '2': [group(3, 'R-01', 2)] },
  request: null,
  payment: alDia,
  to_pay: null, financial_status: 'en_orden', financial_message: null,
  gates: { is_foreign: false, migration_regularizado: null, document_status: 'aprobado', step: 'eleccion', can_edit: true, can_cancel: true, payment_registered: false },
}
const debtPayment = {
  status: 'no_al_dia', reasons: ['Cuota 1 de MED SIN BECA sin pagar'], manual_review: [], last_import_at: '2026-12-07T12:35:00',
  due: { amount: 1560, source: 'report', lines: [{ label: 'MED SIN BECA · Cuota 1', amount: 1320 }, { label: 'CARNET · Cuota 1', amount: 240 }] },
  paid: {
    plantillas: [
      { plantilla: 'MED SIN BECA', cuotas: 5, pagadas: 0, monto_total: 6600, monto_pagado: 0 },
      { plantilla: 'CARNET', cuotas: 1, pagadas: 0, monto_total: 240, monto_pagado: 0 },
    ],
    totals: { monto_total: 6840, monto_pagado: 0, monto_pendiente: 6840 },
  },
}
const pdf = { status: 200, contentType: 'application/pdf', headers: { 'content-disposition': 'attachment; filename="comprobante-rematricula-I-2027.pdf"' }, body: '%PDF-1.4\n' }

test('Rematrícula shows the comprobante as a receipt ticket with the plan, shows the sending state and does not overflow', async ({ page }, testInfo) => {
  await page.setViewportSize(testInfo.project.name === 'mobile-chromium' ? { width: 320, height: 640 } : { width: 1280, height: 800 })
  const mocks: Record<string, unknown> = { '/api/student-portal/reenrollment': reenrollmentWithRecursado }
  await mockStudent(page, mocks)
  // The request takes a moment, so the sending state can be seen; afterwards the page reads the pending request.
  let sentBody: unknown = null
  await page.route((url) => url.pathname === '/api/student-portal/reenrollment/request', async (route) => {
    sentBody = route.request().postDataJSON()
    await new Promise((resolve) => setTimeout(resolve, 1500))
    mocks['/api/student-portal/reenrollment'] = { ...reenrollmentWithRecursado, request: pendingRequest() }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(pendingRequest()) })
  })
  await page.goto('/estudiante/rematricula')

  // S1/S2: the estimate is labelled as such and the comprobante is a ticket with header, student, subjects, plan lines and total.
  await expect(page.getByRole('heading', { name: 'Costo estimado del semestre' })).toBeVisible()
  await expect(page.getByText('Total a pagar en caja')).toHaveCount(0)
  const receipt = page.locator('.rm-ticket')
  await expect(receipt).toContainText('UPDS COBIJA')
  await expect(receipt).toContainText('Sistema académico y administrativo de la sede Cobija')
  await expect(receipt).toContainText('Rematrícula I/2027')
  await expect(receipt).toContainText('Valeria Mamani')
  await expect(receipt).toContainText('9876543')
  await expect(receipt).toContainText('Materias (5)')
  await expect(receipt).toContainText('Plan diferenciado 20%')
  await expect(receipt).toContainText('5 cuotas × 1.320 Bs')
  await expect(receipt).toContainText('Reprobadas · 2 materias')
  await expect(receipt.locator('.rm-ticket-total')).toContainText('9.000 Bs')
  await expect(receipt).toContainText('Todas las cuotas se pagan en pagos.upds.edu.bo')
  await expect(receipt.locator('.rm-ticket-sep').first()).toHaveCSS('border-top-style', 'dashed')
  // The amounts column holds only the amount, on one line.
  const subtotal = receipt.locator('.rm-ticket-lines b').first()
  await expect(subtotal).toHaveText('6.600 Bs')
  const lineHeight = await subtotal.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight))
  expect((await subtotal.boundingBox())?.height ?? 0).toBeLessThanOrEqual(lineHeight * 1.2)

  // S4/S12: the regular and recursado subjects are checked checkboxes with counts; pendientes are included; blocked ones are apart.
  await expect(page.locator('select')).toHaveCount(0)
  await expect(page.getByRole('switch')).toHaveCount(0)
  const regular = page.getByRole('group', { name: /Materias del semestre 4/ })
  await expect(regular.getByRole('checkbox')).toHaveCount(2)
  await expect(regular).toContainText('2 de 2 elegidas')
  for (const box of await regular.getByRole('checkbox').all()) await expect(box).toBeChecked()
  const recursado = page.getByRole('group', { name: /Materias para recursar/ })
  await expect(recursado.getByRole('checkbox', { name: /Lingüística/ })).toBeChecked()
  await expect(recursado).toContainText('2 de 2 elegidas')
  await expect(page.getByRole('heading', { name: 'Bioquímica' })).toBeVisible()
  await expect(page.getByText('Incluida automáticamente')).toBeVisible()
  const blockedSection = page.locator('#rm-blocked')
  await expect(blockedSection.getByRole('heading', { name: 'Materias bloqueadas (1)' })).toBeVisible()
  await expect(blockedSection.getByRole('listitem').filter({ hasText: 'Fisiopatología' }).first()).toContainText('Aprueba Morfología para poder llevarla.')
  expect(await noHorizontalOverflow(page)).toBe(true)

  // S15: before confirming, the first payment with every line and until when the seat is kept.
  const first = page.locator('.rm-first')
  await expect(first).toContainText('Carnet universitario')
  await expect(first).toContainText('2.050 Bs')
  await expect(first).toContainText(/Tu lugar queda reservado hasta el \d{2}\/\d{2}\/\d{4} inclusive\./)
  await page.getByRole('main').getByRole('radio').check()
  await page.getByRole('button', { name: 'Confirmar elección' }).click()
  // A confirmation dialog summarizes the choice and the plan before sending.
  const confirm = page.getByRole('alertdialog')
  await expect(confirm).toContainText('Costo estimado del semestre')
  await expect(confirm).toContainText('Plan de pagos')
  await expect(confirm).toContainText('Plan diferenciado 20%: 5 cuotas × 1.320 Bs = 6.600 Bs')
  await expect(confirm).toContainText('Carnet universitario')
  await expect(confirm).toContainText('Primer pago')
  await confirm.getByRole('button', { name: 'Confirmar elección' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Guardando tu elección…' })).toBeVisible()
  // The loader is a centered panel, fully inside the viewport and above the bottom bar.
  const loader = page.locator('.sp-printer')
  const loaderBox = (await loader.boundingBox())!
  const viewport = page.viewportSize()!
  expect(loaderBox.y).toBeGreaterThanOrEqual(0)
  expect(loaderBox.y + loaderBox.height).toBeLessThanOrEqual(viewport.height)
  const bar = page.getByRole('navigation', { name: 'Navegación' })
  if (await bar.isVisible()) expect(loaderBox.y + loaderBox.height).toBeLessThanOrEqual((await bar.boundingBox())!.y)
  await expect(page.getByText('Guardando tu elección…')).toHaveCount(2)
  await expect(page.locator('.rm-sbar').getByRole('button', { name: /Confirmar elección/ })).toBeDisabled()
  // S12: the request carries the chosen lists; S2/S3: one status block says it was sent.
  expect(sentBody).toEqual({ main_group_id: 7, regular: ['FUN 0400', 'INF 0410'], recursado: ['LIN 0130', 'MRF 0110'] })
  const block = page.getByRole('status', { name: 'Qué sigue' })
  await expect(block).toContainText(es['sent.sent.title'])
  await expect(block).toContainText('En revisión')
  await expect(block).not.toContainText('caja')
  expect(await noHorizontalOverflow(page)).toBe(true)
})

const pendingRequest = (over: Record<string, unknown> = {}) => ({
  id: 41, window_id: 1, term_code: 'I/2027', target_semester: 4, status: 'pendiente', locked: true,
  main_group: { id: 7, code: 'M-01', shift: 'M' },
  items: [{ id: 1, kind: 'recursado', subject_code: 'LIN 0130', subject_name: 'Lingüística', semester: 2, group: null }],
  unscheduled_count: 1, observation_reason: null, observation_label: null, observation_message: null,
  snapshot: {
    ...reenrollmentWithRecursado.eligibility, plans: plansOf(1),
    regular: [subject('FUN 0400', 'Fisiología II', 4)], recursado: [subject('LIN 0130', 'Lingüística', 2)],
  },
  submitted_at: '2027-01-12T10:00:00', handled_at: null, receipt_available: false, ...over,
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
  await expect(alert).toContainText('Falta la cuota 5. Paga lo pendiente en pagos.upds.edu.bo.')
  const tracker = page.getByRole('list', { name: 'Pasos para tu rematrícula' })
  await expect(tracker.locator('.gt-step[data-tone="bad"]')).toContainText('Observada')
  const alertBox = (await alert.boundingBox())!
  expect(alertBox.y).toBeLessThan((await tracker.boundingBox())!.y)

  mocks['/api/student-portal/reenrollment'] = { ...reenrollmentWithRecursado, request: pendingRequest({ status: 'realizada', locked: false, handled_at: '2027-01-14T10:00:00', receipt_available: true,
    items: [{ id: 1, kind: 'recursado', subject_code: 'LIN 0130', subject_name: 'Lingüística', semester: 2, group: { id: 3, code: 'R-01', shift: 'M', blocks: [] } }] }) }
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Rematrícula realizada' })).toBeVisible()
  await expect(page.getByText('Fisiología II')).toBeVisible()
  await expect(page.getByRole('main').getByRole('radio')).toHaveCount(0)
  await expect(page.getByText('Costo estimado del semestre')).toHaveCount(0)
  await expect(page.getByText(/Abierta del/)).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Ver mi horario' })).toBeVisible()
  expect(await noHorizontalOverflow(page)).toBe(true)
})

test('S6 while Registro reviews the request the group and the subjects are read-only and the page says why and how to change them', async ({ page }, testInfo) => {
  await page.setViewportSize(testInfo.project.name === 'mobile-chromium' ? { width: 320, height: 640 } : { width: 1280, height: 800 })
  await mockStudent(page, { '/api/student-portal/reenrollment': { ...reenrollmentWithRecursado, request: pendingRequest() } })
  await page.goto('/estudiante/rematricula')

  const notice = page.locator('.rm-lock')
  await expect(notice).toBeVisible()
  await expect(notice).toContainText('Solo lectura')
  await expect(notice).toContainText(es['lock.title'])
  await expect(notice).toContainText(es['lock.body'])
  await expect(notice).toContainText(es['lock.how'])
  // ux-wave2 M-2: nothing can be touched, so the page shows what was sent instead of a disabled form; the sticky send bar is gone.
  await expect(page.getByRole('main').getByRole('radio')).toHaveCount(0)
  await expect(page.getByRole('main').getByRole('checkbox')).toHaveCount(0)
  await expect(page.getByRole('region', { name: es['rm.review.title'], exact: true })).toContainText('M-01')
  await expect(page.getByRole('button', { name: 'Confirmar elección' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Guardar cambios' })).toHaveCount(0)
  // A sent request is paid: only Registro can undo it (S25).
  await expect(page.getByRole('button', { name: es['rm.cancelButton'] })).toHaveCount(0)
  // The notice is unmistakable: a thick outline in the warning colour.
  expect(parseFloat(await notice.evaluate((el) => getComputedStyle(el).borderTopWidth))).toBeGreaterThanOrEqual(3)
  expect(await noHorizontalOverflow(page)).toBe(true)
})

test('S14/S15 the student chooses before paying: the payment report never blocks the choice', async ({ page }) => {
  await mockStudent(page, { '/api/student-portal/reenrollment': { ...reenrollmentWithRecursado, payment: debtPayment } })
  await page.goto('/estudiante/rematricula')

  await expect(page.getByRole('main').getByRole('radio', { name: /M-01/ })).toBeEnabled()
  await expect(page.getByRole('main').getByRole('checkbox').first()).toBeEnabled()
  const bar = page.getByRole('region', { name: 'Confirmar elección' })
  await expect(bar).toContainText(es['sub.pickGroup'])
  await page.getByRole('main').getByRole('radio', { name: /M-01/ }).check()
  await expect(bar.getByRole('button', { name: 'Confirmar elección' })).toBeEnabled()
  // Nothing to pay yet: no «Por pagar» card until the choice is confirmed.
  await expect(page.locator('.gt-due')).toHaveCount(0)
})

test('S12 unchecking a subject asks the quote and shows its plan; the choice survives a reload; at least one subject is required', async ({ page }) => {
  await mockStudent(page, { '/api/student-portal/reenrollment': reenrollmentWithRecursado })
  const quotes: unknown[] = []
  await page.route((url) => url.pathname === '/api/student-portal/reenrollment/quote', async (route) => {
    const body = route.request().postDataJSON() as { regular: string[]; recursado: string[] }
    quotes.push(body)
    const plans = plansOf(body.recursado.length)
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      plans, first_payment: firstPaymentOf(body.recursado.length), due: { amount: 0, source: 'report', lines: [] },
      to_pay: null, financial_status: 'en_orden', financial_message: null,
    }) })
  })
  await page.goto('/estudiante/rematricula')

  const receipt = page.locator('.rm-ticket')
  await expect(receipt.locator('.rm-ticket-total')).toContainText('9.000 Bs')
  expect(quotes).toHaveLength(0)

  await page.getByRole('checkbox', { name: /Morfología/ }).uncheck()
  await expect(receipt.locator('.rm-ticket-total')).toContainText('7.800 Bs')
  await expect(receipt).toContainText('Reprobadas · 1 materia')
  await expect(page.getByRole('group', { name: /Materias para recursar/ })).toContainText('1 de 2 elegidas')
  expect(quotes.at(-1)).toEqual({ regular: ['FUN 0400', 'INF 0410'], recursado: ['LIN 0130'] })
  await expect(page.locator('.rm-first-total')).toContainText('1.810 Bs')

  // The choice is kept on this device until the request is sent.
  await page.reload()
  await expect(page.getByRole('checkbox', { name: /Morfología/ })).not.toBeChecked()
  await expect(page.getByRole('checkbox', { name: /Lingüística/ })).toBeChecked()
  await expect(receipt.locator('.rm-ticket-total')).toContainText('7.800 Bs')

  // At least one subject: the inline message appears and the plan waits.
  for (const name of [/Lingüística/, /Fisiología II/, /Informática II/]) await page.getByRole('checkbox', { name }).uncheck()
  await expect(page.getByRole('alert').filter({ hasText: es['choice.atLeastOne'] })).toBeVisible()
  await expect(receipt).toContainText(es['receipt.noPlan'])
  await expect(page.getByRole('button', { name: es['receipt.download'] })).toHaveCount(0)
})

const completedRequest = (over: Record<string, unknown> = {}) => pendingRequest({
  status: 'realizada', locked: false, handled_at: '2027-01-14T10:00:00', receipt_available: true,
  items: [
    { id: 1, kind: 'recursado', subject_code: 'LIN 0130', subject_name: 'Lingüística', semester: 2, group: { id: 3, code: 'R-01', shift: 'T', blocks: [{ subject_code: 'LIN 0130', subject_name: 'Lingüística', weekday: 'monday', start_time: '14:00', end_time: '16:00' }] } },
    { id: 2, kind: 'pendiente', subject_code: 'CBC 0200', subject_name: 'Bioquímica', semester: 2, group: null },
  ],
  ...over,
})
const completedPage = { ...reenrollmentWithRecursado, request: completedRequest(), payment: alDia }

test('S3 «Descargar comprobante» does not exist before Registro completes the request: not before sending, not while it is reviewed or observed', async ({ page }) => {
  const mocks: Record<string, unknown> = { '/api/student-portal/reenrollment': reenrollmentWithRecursado }
  await mockStudent(page, mocks)
  const pdfCalls: string[] = []
  await page.route((url) => url.pathname.endsWith('/receipt.pdf'), async (route) => {
    pdfCalls.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`)
    await route.fulfill(pdf)
  })
  await page.goto('/estudiante/rematricula')

  // The informative comprobante stays on screen, without a download.
  await expect(page.locator('.rm-ticket')).toBeVisible()
  await expect(page.getByRole('button', { name: /Descargar comprobante/ })).toHaveCount(0)

  for (const status of ['pendiente', 'observada'] as const) {
    mocks['/api/student-portal/reenrollment'] = { ...reenrollmentWithRecursado, request: pendingRequest({ status, observation_reason: status === 'observada' ? 'otro' : null }) }
    await page.reload()
    await expect(page.locator('.rm-ticket')).toBeVisible()
    await expect(page.getByRole('button', { name: /Descargar comprobante/ })).toHaveCount(0)
  }
  expect(pdfCalls).toEqual([])
})

test('S3/S5 on the completed view «Descargar comprobante» gets the official PDF of the request, once, in the student language', async ({ page }) => {
  await mockStudent(page, { '/api/student-portal/reenrollment': completedPage })
  const calls: string[] = []
  await page.route((url) => url.pathname.endsWith('/receipt.pdf'), async (route) => {
    const request = route.request()
    calls.push(`${request.method()} ${new URL(request.url()).pathname}${new URL(request.url()).search}`)
    await route.fulfill(pdf)
  })
  await page.goto('/estudiante/rematricula')

  await expect(page.getByRole('button', { name: /Descargar comprobante/ })).toHaveCount(1)
  await expect(page.getByRole('button', { name: 'Descargar comprobante (PDF)' })).toHaveCount(0)
  await expect(page.locator('.rm-ticket')).toHaveCount(0)
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Descargar comprobante' }).click()
  expect((await download).suggestedFilename()).toBe('comprobante-rematricula-I-2027.pdf')
  expect(calls).toEqual(['GET /api/student-portal/reenrollment/receipt.pdf'])
  await expect(page.getByText(es['receipt.downloaded'])).toBeVisible()
})

test('S3 a server that does not say the receipt is available shows no download even on a completed request', async ({ page }) => {
  await mockStudent(page, { '/api/student-portal/reenrollment': { ...completedPage, request: completedRequest({ receipt_available: false }) } })
  await page.goto('/estudiante/rematricula')
  await expect(page.getByRole('heading', { name: 'Rematrícula realizada' })).toBeVisible()
  await expect(page.getByRole('button', { name: /Descargar comprobante/ })).toHaveCount(0)
})

test('S1 the download says it failed and keeps the button, and asks the PDF in Portuguese when the portal is in Portuguese', async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem('sipad.student.lang', 'pt-BR'))
  await mockStudent(page, { '/api/student-portal/reenrollment': completedPage })
  const urls: string[] = []
  let fail = true
  await page.route((url) => url.pathname.endsWith('/receipt.pdf'), async (route) => {
    urls.push(route.request().url())
    if (fail) await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ detail: 'boom' }) })
    else await route.fulfill(pdf)
  })
  await page.goto('/estudiante/rematricula')

  const button = page.getByRole('button', { name: ptBR['receipt.download'] })
  await expect(button).toBeVisible()
  await button.click()
  await expect(page.getByRole('alert').filter({ hasText: ptBR['dl.error'] })).toBeVisible()
  await expect(button).toBeEnabled()
  expect(new URL(urls[0]).searchParams.get('lang')).toBe('pt-BR')

  fail = false
  const download = page.waitForEvent('download')
  await button.click()
  await download
  await expect(page.getByText(ptBR['receipt.downloaded'])).toBeVisible()
})

test('S5 the completed view: hero, subjects by kind with group and schedule, plans, payment and «Mi horario», without overflow', async ({ page }, testInfo) => {
  await page.setViewportSize(testInfo.project.name === 'mobile-chromium' ? { width: 320, height: 640 } : { width: 1280, height: 800 })
  await mockStudent(page, { '/api/student-portal/reenrollment': completedPage })
  await page.goto('/estudiante/rematricula')

  const hero = page.locator('.rm-done-hero')
  await expect(hero.getByRole('heading', { name: 'Rematrícula realizada' })).toBeVisible()
  await expect(hero).toContainText('Período I/2027')
  await expect(hero.locator('[data-fact="semester"]')).toContainText('4')
  await expect(hero.locator('[data-fact="group"]')).toContainText('M-01')
  await expect(hero.locator('[data-fact="shift"]')).toContainText('Mañana')
  await expect(hero.locator('[data-fact="completed"]')).toContainText('14/01/2027')
  await expect(hero.locator('[data-fact="by"]')).toContainText('Registro')

  const regular = page.locator('.rm-done-section[data-kind="regular"]')
  await expect(regular).toContainText('Materias regulares')
  await expect(regular.locator('.rm-done-item')).toContainText(['Fisiología II'])
  await expect(regular).toContainText('FUN 0400 · M-01 · Mañana')
  const recursado = page.locator('.rm-done-section[data-kind="recursado"]')
  await expect(recursado).toContainText('Lingüística')
  await expect(recursado).toContainText('R-01 · Tarde')
  await expect(recursado).toContainText('lunes 14:00–16:00')
  const pendiente = page.locator('.rm-done-section[data-kind="pendiente"]')
  await expect(pendiente).toContainText('Bioquímica')
  await expect(pendiente).toContainText('Grupo por asignar')

  await expect(page.getByRole('list', { name: 'Tu plan de pagos' })).toContainText('5 cuotas × 1.320 Bs = 6.600 Bs')
  await expect(page.getByRole('list', { name: 'Tu plan de pagos' })).toContainText('5 cuotas × 240 Bs = 1.200 Bs')
  await expect(page.locator('.rm-done-total')).toContainText('7.800 Bs')
  await expect(page.locator('.rm-done-paystate')).toContainText('Tus pagos están al día')
  await expect(page.locator('.rm-done-pay').getByRole('link', { name: /Ir al portal de pagos/ })).toHaveAttribute('href', 'https://pagos.upds.edu.bo/')
  await expect(page.getByRole('link', { name: 'Ver mi horario' })).toHaveAttribute('href', '/estudiante/horario')
  expect(await noHorizontalOverflow(page)).toBe(true)
})

test('S2 the subject limit: «N de 10 materias», the default is capped, an extra check is refused with the limit message and nothing else changes', async ({ page }) => {
  const many = (prefix: string, count: number, semester: number) => Array.from({ length: count }, (_, index) => subject(`${prefix} ${index + 1}`, `${prefix} materia ${index + 1}`, semester))
  const crowded = {
    ...reenrollmentWithRecursado,
    eligibility: { ...reenrollmentWithRecursado.eligibility, max_subjects: 10, regular: many('REG', 6, 4), recursado: many('REC', 5, 2), pending: many('PEN', 1, 2), blocked: [] },
  }
  await mockStudent(page, { '/api/student-portal/reenrollment': crowded })
  const quotes: { regular: string[]; recursado: string[] }[] = []
  await page.route((url) => url.pathname === '/api/student-portal/reenrollment/quote', async (route) => {
    const body = route.request().postDataJSON() as { regular: string[]; recursado: string[] }
    quotes.push(body)
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      plans: plansOf(body.recursado.length), due: { amount: 1320, source: 'report', lines: [] },
      to_pay: null, financial_status: 'en_orden', financial_message: null,
    }) })
  })
  await page.goto('/estudiante/rematricula')

  // 12 are offered, the pendiente stays and the default keeps the 6 regular and the first 3 recursado ones.
  const limit = page.locator('.rm-limit')
  await expect(limit).toContainText('10 de 10 materias')
  await expect(limit).toContainText('Llegaste al máximo de 10 materias')
  await expect(limit).toContainText('regulares y después las recursadas, en el orden de la malla')
  await expect(page.getByRole('checkbox', { name: /REC materia 3/ })).toBeChecked()
  await expect(page.getByRole('checkbox', { name: /REC materia 4/ })).not.toBeChecked()
  await expect(page.getByRole('checkbox', { name: /REC materia 5/ })).not.toBeChecked()
  expect(quotes.at(-1)).toEqual({ regular: ['REG 1', 'REG 2', 'REG 3', 'REG 4', 'REG 5', 'REG 6'], recursado: ['REC 1', 'REC 2', 'REC 3'] })

  // Checking another one is refused with the server's own wording, and it stays unchecked.
  const message = 'Puedes registrar como máximo 10 materias por rematrícula. Quita 1 para continuar.'
  await page.getByRole('checkbox', { name: /REC materia 4/ }).click({ force: true })
  await expect(page.getByRole('alert').filter({ hasText: message })).toBeVisible()
  await expect(page.getByRole('checkbox', { name: /REC materia 4/ })).not.toBeChecked()
  await expect(limit).toContainText('10 de 10 materias')

  // Unchecking one frees a place: the count drops, the message goes and the other subject can be checked.
  await page.getByRole('checkbox', { name: /REG materia 6/ }).uncheck()
  await expect(limit).toContainText('9 de 10 materias')
  await expect(limit).toContainText('Te queda 1 materia por elegir')
  await expect(page.getByRole('alert').filter({ hasText: message })).toHaveCount(0)
  // The text of an unchecked row sits above the invisible input (its opacity makes a layer), so the click is forced: a label click toggles it.
  await page.getByRole('checkbox', { name: /REC materia 4/ }).click({ force: true })
  await expect(page.getByRole('checkbox', { name: /REC materia 4/ })).toBeChecked()
  await expect(limit).toContainText('10 de 10 materias')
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
  price: 1650, required_enrolled: 4, paid_enrolled: 1, missing_enrolled: 3, is_covered: false,
  enrollment_starts_on: '2099-01-05', enrollment_ends_on: '2099-01-20', payment_ends_on: '2099-01-23',
  is_enrollment_open: true, theory_hours: 40, practice_hours: 20, status: 'open',
  teacher_name: 'Docente con un nombre bastante largo', ...over,
})
const intensiveEnrollment = (id: number, over: Record<string, unknown> = {}) => ({
  id, status: 'por_pagar', observation: null, payment: { status: 'pendiente', amount: 1650, label: 'x', url: 'https://pagos.upds.edu.bo/' },
  enrolled_at: '2099-01-06T12:00:00Z', can_cancel: true, ...over,
})
const paidEnrollment = (id: number, over: Record<string, unknown> = {}) => intensiveEnrollment(id, {
  status: 'pendiente', payment: { status: 'pagado', amount: 1650, label: 'Pago registrado' }, can_cancel: false, ...over,
})
const intensive = {
  document_status: 'aprobado',
  courses: [intensiveCourse(1, 'VER/2099'), intensiveCourse(2, 'INV/2099', { is_covered: true, paid_enrolled: 4, missing_enrolled: 0 })],
  enrollments: [{ ...intensiveCourse(3, 'VER/2099'), enrolled_at: '2099-01-06T12:00:00Z', enrollment: paidEnrollment(70) }],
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

// enrollment-changes C19, C20: the guided upload on the whole screen; it is sent only on «Subir documento».

const migrationHome = {
  '/api/student-portal/reenrollment': reenrollment,
  '/api/student-portal/schedule': { status: { code: 'ok', message: null }, effective_from: null, entries: [], unscheduled: [] },
  '/api/student-portal/history': { history: [] },
  '/api/student-portal/migration-documents': { applies: true, regularizado: false, missing: ['visto_fronterizo'], expired: [] },
}
const submissionsPath = '/api/student-portal/migration-submissions'
const sentSubmission = {
  id: 9, student_id: 7, alternative: 'visto_fronterizo', alternative_label: 'Tarjeta vecinal fronteriza (visto fronterizo)',
  original_name: 'visto.pdf', content_type: 'application/pdf', size_bytes: 2048, status: 'en_revision', rejection_reason: null,
  expires_on: null, reviewed_at: null, created_at: '2026-12-11T10:00:00Z',
}
const visaPdf = { name: 'visto.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(2048, 1) }
const backPdf = { ...visaPdf, name: 'reverso.pdf' }
const sheet = es['mig.alt.constancia_tramite.title']

const consentVersion = '2099-07'
/** The multipart body carries the consent version the listing gave. */
const expectConsentSent = (route: Route) =>
  expect(route.request().postDataBuffer()?.toString('latin1')).toContain(`name="consent_version"\r\n\r\n${consentVersion}\r\n`)

/** Student home with the upload card. `onPost` answers the upload; every POST is counted in `posts`. */
async function openMigrationCard(page: Page, onPost: (route: Route, posts: number) => Promise<void> | void) {
  await mockStudent(page, migrationHome)
  const state = { posts: 0, bodies: [] as string[] }
  await page.route((url) => url.pathname === submissionsPath, async (route) => {
    if (route.request().method() === 'POST') {
      state.posts += 1
      state.bodies.push(route.request().postDataBuffer()?.toString('latin1') ?? '')
      expectConsentSent(route)
      await onPost(route, state.posts)
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ alternatives: MIGRATORY, max_bytes: 10485760, consent_version: consentVersion, items: [] }) })
  })
  await page.goto('/estudiante')
  return state
}
async function openMigrationUpload(page: Page, onPost: (route: Route, posts: number) => Promise<void> | void, title = sheet) {
  const state = await openMigrationCard(page, onPost)
  await openFlow(page)
  await chooseDocument(page, title)
  return state
}
const fulfilSent = (route: Route) => route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(sentSubmission) })
const heading = (page: Page, name: string) => flow(page).getByRole('heading', { name, exact: true })

test('migration upload: a one-file document takes six steps and nothing is sent until the send button', async ({ page }) => {
  let release: () => void = () => undefined
  const held = new Promise<void>((resolve) => { release = resolve })
  const state = await openMigrationUpload(page, async (route) => { await held; await fulfilSent(route) })

  await expect(flow(page)).toContainText('Paso 2 de 6')
  await expect(heading(page, es['docflow.title.sheet'])).toBeFocused()
  await addSides(page, visaPdf)
  await acceptTerms(page)
  await expect(flow(page)).toContainText('Paso 6 de 6')
  expect(state.posts, 'no request on add').toBe(0)

  await submitButton(page).click()
  await expect(flow(page).getByRole('progressbar')).toBeVisible()
  await expect(submitButton(page)).toHaveCount(0)
  await expect.poll(() => state.posts).toBe(1)
  release()
  await expect(page.getByText(es['msc.received'])).toBeFocused()
  await expect(flow(page)).toHaveCount(0)
  expect(state.posts).toBe(1)
  expect(state.bodies[0]).not.toContain('name="file_back"')
})

test('migration upload: a two-sided document takes seven steps and sends both sides', async ({ page }) => {
  const state = await openMigrationUpload(page, fulfilSent, es['mig.alt.visto_fronterizo.title'])
  await expect(flow(page)).toContainText('Paso 2 de 7')
  await addSides(page, visaPdf, backPdf)
  await acceptTerms(page)
  await submitButton(page).click()
  await expect(page.getByText(es['msc.received'])).toBeVisible()
  expect(state.bodies[0]).toContain('name="file"; filename="visto.pdf"')
  expect(state.bodies[0]).toContain('name="file_back"; filename="reverso.pdf"')
})

test('migration upload: a wrong type, a big file or several files are refused next to their side', async ({ page }) => {
  const state = await openMigrationUpload(page, fulfilSent)
  const problem = flow(page).locator('.df-err')
  await fileInput(page).setInputFiles({ name: 'nota.txt', mimeType: 'text/plain', buffer: Buffer.from('hola') })
  await expect(problem).toContainText(es['mig.file.type'])
  await fileInput(page).setInputFiles({ name: 'grande.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(10 * 1024 * 1024 + 1, 1) })
  await expect(problem).toContainText('El archivo pesa 10 MB')
  await flow(page).locator('.df-hero').evaluate((zone) => {
    const data = new DataTransfer()
    data.items.add(new File(['a'], 'a.pdf', { type: 'application/pdf' }))
    data.items.add(new File(['b'], 'b.pdf', { type: 'application/pdf' }))
    zone.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }))
  })
  await expect(problem).toContainText(es['mig.drop.one'])
  await expect(flow(page).locator('.df-fname')).toHaveCount(0)
  expect(state.posts).toBe(0)
})

test('migration upload: a dropped photo gets a thumbnail and «Cambiar» replaces it', async ({ page }) => {
  await openMigrationUpload(page, fulfilSent)
  await flow(page).locator('.df-hero').evaluate((zone) => {
    const data = new DataTransfer()
    data.items.add(new File(['a'], 'foto.png', { type: 'image/png' }))
    zone.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }))
  })
  await expect(flow(page).locator('.df-fname')).toHaveText('foto.png')
  await expect(flow(page).locator('.df-shot img')).toHaveAttribute('src', /^blob:/)
  await expect(nextButton(page, es['docflow.continue'])).toBeFocused()
  await flow(page).getByLabel(es['docflow.change.sheet']).setInputFiles(visaPdf)
  await expect(flow(page).locator('.df-fname')).toHaveText('visto.pdf')
  await expect(flow(page).locator('.df-shot')).toContainText('PDF')
})

test('migration upload: Enter on the file button opens the picker', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Keyboard behavior')
  // Listen from before the page loads: a listener added right before the key press can lose the race.
  const chooser = new Promise<FileChooser>((resolve) => page.once('filechooser', resolve))
  await openMigrationUpload(page, fulfilSent)
  await fileInput(page).focus()
  await page.keyboard.press('Enter')
  const picker = await chooser
  expect(picker.isMultiple()).toBe(false)
})

test('migration upload: a lost connection keeps the file and sends again without choosing it', async ({ page }) => {
  const state = await openMigrationUpload(page, (route, posts) => (posts === 1 ? route.abort('failed') : fulfilSent(route)))
  await addSides(page, visaPdf)
  await acceptTerms(page)
  await submitButton(page).click()
  await expect(flow(page).locator('.df-err')).toContainText(es['msc.uploadError'])
  expect(state.posts).toBe(1)
  await nextButton(page, es['docflow.retry']).click()
  await expect(page.getByText(es['msc.received'])).toBeVisible()
  expect(state.posts).toBe(2)
  expect(state.bodies[1]).toContain('filename="visto.pdf"')
})

test('migration upload: back goes one step, and closing with files asks first and keeps them', async ({ page }) => {
  const state = await openMigrationUpload(page, fulfilSent, es['mig.alt.visto_fronterizo.title'])
  await fileInput(page).setInputFiles(visaPdf)
  await nextButton(page, es['docflow.next.back']).click()
  await expect(heading(page, es['docflow.title.back'])).toBeFocused()

  await page.goBack()
  await expect(heading(page, es['docflow.title.front'])).toBeVisible()
  await expect(flow(page).locator('.df-fname')).toHaveText('visto.pdf')
  await page.goBack()
  await expect(heading(page, es['alt.legend'])).toBeVisible()
  await expect(flow(page).getByRole('radio', { name: es['mig.alt.visto_fronterizo.title'] })).toBeChecked()

  await page.keyboard.press('Escape')
  const confirm = page.getByRole('alertdialog')
  await expect(confirm).toContainText(es['docflow.confirm.title'])
  await confirm.getByRole('button', { name: es['docflow.confirm.stay'] }).click()
  await expect(flow(page)).toBeVisible()
  await nextButton(page, es['docflow.close']).click()
  await confirm.getByRole('button', { name: es['docflow.close'] }).click()
  await expect(flow(page)).toHaveCount(0)
  await expect(page.getByRole('button', { name: es['docflow.resume'] })).toBeFocused()

  await openFlow(page)
  await expect(heading(page, es['docflow.title.back'])).toBeVisible()
  await expect(flow(page).locator('.df-chip').first()).toContainText(es['docflow.ready'])
  await nextButton(page, es['docflow.back']).click()
  await expect(flow(page).locator('.df-fname')).toHaveText('visto.pdf')
  expect(state.posts).toBe(0)
})

test('migration upload: Escape with nothing chosen closes at once and returns the focus', async ({ page }) => {
  await openMigrationCard(page, fulfilSent)
  await openFlow(page)
  await expect(flow(page)).toContainText('Paso 1 de 6')
  await page.keyboard.press('Escape')
  await expect(flow(page)).toHaveCount(0)
  await expect(page.getByRole('button', { name: es['docflow.open'] })).toBeFocused()
})

test('migration upload speaks Portuguese', async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem('sipad.student.lang', 'pt-BR'))
  await openMigrationCard(page, fulfilSent)
  await page.getByRole('button', { name: ptBR['docflow.open'] }).click()
  await flow(page).getByRole('radio', { name: ptBR['mig.alt.constancia_tramite.title'] }).check()
  await nextButton(page, ptBR['docflow.continue']).click()
  await expect(flow(page)).toContainText('Passo 2 de 6')
  await expect(flow(page)).toContainText(ptBR['upl.browse'])
  await expect(flow(page)).toContainText(ptBR['docflow.title.sheet'])
})

test('migration upload: at 320px nothing overflows and every control is at least 44px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await openMigrationUpload(page, fulfilSent, es['mig.alt.visto_fronterizo.title'])
  await fileInput(page).setInputFiles({ ...visaPdf, name: 'visto-fronterizo-de-valeria-mamani-quispe-con-nombre-muy-largo-escaneado-2026.pdf' })
  await expect(flow(page).locator('.df-fname')).toContainText('visto-fronterizo')
  const small = () => flow(page).evaluate((dialog) => [...dialog.querySelectorAll('button, label.df-file')]
    .map((element) => element.getBoundingClientRect())
    .filter((box) => box.width > 0 && (box.height < 43.5 || box.width < 43.5)).length)
  const overflow = () => flow(page).locator('.df-body').evaluate((body) => body.scrollWidth - body.clientWidth)
  expect(await small()).toBe(0)
  expect(await overflow()).toBeLessThanOrEqual(0)
  await nextButton(page, es['docflow.next.back']).click()
  await fileInput(page).setInputFiles(backPdf)
  await nextButton(page, es['docflow.continue']).click()
  expect(await overflow()).toBeLessThanOrEqual(0)
  await acceptTerms(page)
  expect(await small()).toBe(0)
  expect(await overflow()).toBeLessThanOrEqual(0)
  expect(await fitsLayoutWidth(page)).toBe(true)
})

// intensive-tickets T3 (S1-S5): class dates and weekly schedule, minimum, enrollment tickets and course payment.

const classes = {
  classes_start_on: '2099-01-25', classes_end_on: '2099-02-20', cancel_reason: null,
  blocks: [
    { id: 11, weekday: 3, start_time: '14:00', end_time: '16:00', classroom: null },
    { id: 10, weekday: 1, start_time: '08:00', end_time: '10:00', classroom: { id: 4, code: 'A-1', name: 'Aula 1' } },
  ],
}
const closedCourse = { status: 'closed', is_enrollment_open: false, is_covered: true, paid_enrolled: 4, missing_enrolled: 0 }
const ticketRow = (id: number, term: string, course: Record<string, unknown>, enrollment: Record<string, unknown>) => ({
  ...intensiveCourse(id, term, { ...classes, ...course }), enrolled_at: '2099-01-06T12:00:00Z', enrollment,
})
const ticketsView = {
  document_status: 'aprobado',
  courses: [
    intensiveCourse(1, 'VER/2099', { ...classes, paid_enrolled: 3, missing_enrolled: 1 }),
    intensiveCourse(2, 'INV/2099', { enrollment_starts_on: '2099-06-01', enrollment_ends_on: '2099-06-20', payment_ends_on: '2099-06-23', is_enrollment_open: false }),
  ],
  enrollments: [
    ticketRow(3, 'VER/2099', {}, intensiveEnrollment(30)),
    ticketRow(4, 'VER/2099', closedCourse, paidEnrollment(40, { status: 'observada', observation: { reason: 'documentos', message: 'Falta una copia de tu carnet' } })),
    ticketRow(5, 'INV/2099', closedCourse, paidEnrollment(50, { status: 'realizada' })),
    ticketRow(6, 'INV/2099', {}, intensiveEnrollment(60, { payment: { status: 'sin_control', amount: 1650, label: 'Sin control de pagos' } })),
    ticketRow(7, 'VER/2099', { status: 'cancelled', is_enrollment_open: false, cancel_reason: 'El curso no se abrió por falta de inscritos' }, intensiveEnrollment(70, {
      status: 'anulada', observation: { reason: 'curso_cancelado', label: 'Curso cancelado', message: 'El curso no se abrió por falta de inscritos' },
      payment: { status: 'pagado', amount: null, label: 'Pago registrado' }, can_cancel: false,
    })),
  ],
}

test('Cursos: an offered course shows its price, class dates, weekly schedule, what is missing to open it and «Inscripción desde» for the upcoming one', async ({ page }) => {
  await mockStudent(page, { '/api/student-portal/intensive-courses': ticketsView })
  await page.goto('/estudiante/intensivos')

  const offered = page.locator('section[aria-labelledby="cc-available-title"]')
  const open = offered.locator('li.cc-card').first()
  await expect(open).toContainText('1.650')
  await expect(open).toContainText('por materia')
  await expect(open).toContainText('Clases del 25 de enero al 20 de febrero')
  const lines = open.locator('.ci-block')
  await expect(lines).toHaveCount(2)
  await expect(lines.nth(0)).toContainText('Lunes')
  await expect(lines.nth(0)).toContainText('08:00–10:00')
  await expect(lines.nth(0)).toContainText('Aula 1')
  await expect(lines.nth(1)).toContainText('Miércoles')
  await expect(lines.nth(1)).toContainText('Aula por asignar')
  await expect(open).toContainText('Falta 1 inscrito para abrir el curso')
  await expect(open).toContainText('Paga hasta el 23/01/2099')
  await expect(offered).not.toContainText(/cupo/i)

  const upcoming = offered.locator('li.cc-card').nth(1)
  await expect(upcoming).toContainText('Faltan 3 inscritos para abrir el curso')
  await expect(upcoming).toContainText('Inscripción desde 01/06/2099')
  await expect(upcoming).toContainText('Fechas por definir')
  await expect(upcoming).toContainText('Horario por definir')
  await expect(upcoming.getByRole('button', { name: 'Inscripción no abierta' })).toBeDisabled()
})

test('Cursos: «Mis inscripciones» shows each request as a ticket with its status, payment and cancel rule', async ({ page }) => {
  await mockStudent(page, { '/api/student-portal/intensive-courses': ticketsView })
  await page.goto('/estudiante/intensivos')

  const mine = page.locator('section[aria-labelledby="cc-enrolled-title"]')
  const tickets = mine.locator('li.ci-ticket')
  await expect(tickets).toHaveCount(5)

  // To pay: the amount, the last day, one link to the portal, and it can still be cancelled.
  await expect(tickets.nth(0)).toContainText('Por pagar')
  await expect(tickets.nth(0)).toContainText('Paga 1.650 Bs hasta el 23/01/2099')
  await expect(tickets.nth(0)).toContainText('un solo pago')
  const pay = tickets.nth(0).getByRole('link', { name: /Ir al portal de pagos/ })
  await expect(pay).toHaveAttribute('href', 'https://pagos.upds.edu.bo/')
  await expect(pay).toHaveAttribute('rel', /noopener/)
  await expect(tickets.nth(0).getByRole('button', { name: 'Cancelar solicitud' })).toBeVisible()

  // Observed after paying: Registro's message; only Registro can annul it.
  await expect(tickets.nth(1)).toContainText('Observada')
  await expect(tickets.nth(1)).toContainText('Falta una copia de tu carnet')
  await expect(tickets.nth(1).locator('.ci-pay')).toHaveText('Pago validado')
  await expect(tickets.nth(1).getByRole('button', { name: 'Cancelar solicitud' })).toHaveCount(0)
  await expect(tickets.nth(1)).toContainText('solo Registro puede anularla')

  await expect(tickets.nth(2)).toContainText('Inscripción realizada')
  await expect(tickets.nth(2)).toContainText('Curso confirmado')
  await expect(tickets.nth(2).locator('.ci-pay[data-tone="ok"]')).toHaveText('Pago validado')
  await expect(tickets.nth(3).locator('.ci-pay[data-tone="neutral"]')).toContainText('Todavía no puedes pagar este curso')

  // A course that did not open stays visible with its reason and what happens with the money.
  await expect(tickets.nth(4)).toContainText('No se abrió')
  await expect(tickets.nth(4)).toContainText('Motivo: El curso no se abrió por falta de inscritos')
  await expect(tickets.nth(4).locator('.ci-pay')).toContainText('Registro revisará tu pago con Finanzas')
  await expect(tickets.nth(4).getByRole('button')).toHaveCount(0)
})

test('Cursos: cancelling a request asks for confirmation and sends the cancel', async ({ page }) => {
  await mockStudent(page, {
    '/api/student-portal/intensive-courses': ticketsView,
    '/api/student-portal/intensive-courses/3/cancel': {},
  })
  const sent: string[] = []
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().includes('/intensive-courses/')) sent.push(new URL(request.url()).pathname)
  })
  await page.goto('/estudiante/intensivos')

  await page.locator('li.ci-ticket').first().getByRole('button', { name: 'Cancelar solicitud' }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText('Clases del 25 de enero al 20 de febrero')
  expect(sent).toEqual([])
  await dialog.getByRole('button', { name: 'Cancelar solicitud' }).click()
  await expect.poll(() => sent).toEqual(['/api/student-portal/intensive-courses/3/cancel'])
})

test('Cursos speaks Portuguese: dates, what is missing and payment come from the dictionary', async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem('sipad.student.lang', 'pt-BR'))
  await mockStudent(page, { '/api/student-portal/intensive-courses': ticketsView })
  await page.goto('/estudiante/intensivos')

  const tickets = page.locator('li.ci-ticket')
  await expect(tickets.nth(0)).toContainText('Aulas de 25 de janeiro a 20 de fevereiro')
  await expect(tickets.nth(0)).toContainText('Pague 1.650 Bs até 23/01/2099')
  await expect(tickets.nth(0)).toContainText('Faltam 3 inscritos para abrir o curso')
})

for (const [name, extra, due] of [
  ['shows the pending action while a course request can be paid', ticketsView, true],
  ['has no intensive action when nothing is due', intensive, false],
] as const) {
  test(`Inicio ${name}`, async ({ page }) => {
    await mockStudent(page, {
      '/api/student-portal/reenrollment': reenrollment,
      '/api/student-portal/schedule': { status: { code: 'ok', message: null }, effective_from: null, entries: [], unscheduled: [] },
      '/api/student-portal/history': history,
      '/api/student-portal/migration-documents': { applies: false },
      '/api/student-portal/intensive-courses': extra,
    })
    await page.goto('/estudiante')

    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    const notice = page.locator('.sph-intensive-due')
    if (due) {
      await expect(notice).toContainText('Pago pendiente de tu curso de verano o invierno')
      await expect(notice).toContainText('Paga 1.650 Bs del curso Bioquímica hasta el 23/01/2099')
      await notice.getByRole('link', { name: 'Ver mis cursos' }).click()
      await expect(page).toHaveURL(/\/estudiante\/intensivos$/)
    } else {
      await expect(notice).toHaveCount(0)
    }
  })
}

test('Inicio still loads when the intensive courses cannot be read', async ({ page }) => {
  await mockStudent(page, {
    '/api/student-portal/reenrollment': reenrollment,
    '/api/student-portal/schedule': { status: { code: 'ok', message: null }, effective_from: null, entries: [], unscheduled: [] },
    '/api/student-portal/history': history,
    '/api/student-portal/migration-documents': { applies: false },
  })
  await page.goto('/estudiante')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.locator('.sph-intensive-due')).toHaveCount(0)
})

test('Horario: an intensive block carries the season tag and «Aula por asignar»; one whose classes ended is hidden', async ({ page }) => {
  const block = (over: Record<string, unknown>) => scheduleEntry('monday', {
    source: 'intensivo', subject_code: 'MED 330', subject_name: 'Bioquímica intensiva', group_code: '', classroom: null, teacher_name: null,
    term_code: 'VER/2099', effective_from: '2000-01-03', effective_to: '2099-02-20', ...over,
  })
  await mockStudent(page, {
    '/api/student-portal/schedule': {
      status: { code: 'ok', message: null }, effective_from: null, unscheduled: [],
      entries: [
        scheduleEntry('monday'),
        block({}),
        block({ weekday: 'wednesday', subject_name: 'Fisiología invierno', term_code: 'INV/2099' }),
        block({ subject_name: 'Curso viejo', effective_to: '2000-02-01' }),
      ],
    },
  })
  await page.goto('/estudiante/horario')

  await page.getByRole('tab', { name: 'Semana' }).click()
  const panel = page.getByRole('tabpanel')
  const row = panel.locator('li', { hasText: 'Bioquímica intensiva' })
  await expect(row.getByText('Curso de verano')).toBeVisible()
  await expect(row).toContainText('Aula por asignar')
  await expect(row).toContainText('Verano 2099')
  await expect(panel.locator('li', { hasText: 'Fisiología invierno' }).getByText('Curso de invierno')).toBeVisible()
  await expect(panel.getByText('Curso viejo')).toHaveCount(0)
  await expect(panel.getByText('Anatomía monday')).toBeVisible()
})

// qa-feedback-dec14 T3 (S3, S4, S5, S8): the shared confirmation dialog, the enrollment message, the blocked subjects and the group change notice.

const phoneSheet = { width: 390, height: 780 }
const sendButton = (page: Page, name = 'Confirmar elección') => page.locator('.rm-sbar').getByRole('button', { name })

async function openSendDialog(page: Page, sendLabel = 'Confirmar elección') {
  await mockStudent(page, { '/api/student-portal/reenrollment': reenrollmentWithRecursado, '/api/student-portal/reenrollment/request': {} })
  await page.goto('/estudiante/rematricula')
  await page.getByRole('main').getByRole('radio').check()
  await sendButton(page, sendLabel).click()
  return page.getByRole('alertdialog')
}

test('S3 the confirmation dialog is labelled, summarizes what happens, traps focus, closes with Esc and its actions work', async ({ page }, testInfo) => {
  const mobile = testInfo.project.name === 'mobile-chromium'
  await page.setViewportSize(mobile ? phoneSheet : { width: 1280, height: 800 })
  let sent = 0
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/student-portal/reenrollment/request') sent += 1
  })
  const dialog = await openSendDialog(page)

  await expect(dialog).toBeVisible()
  await expect(dialog).toHaveAccessibleName('Confirmar elección')
  await expect(dialog).toHaveAccessibleDescription(es['rm.confirmDesc'])
  await expect(dialog).toHaveAttribute('data-tone', 'primary')
  await expect(dialog.getByRole('heading', { name: es['dlg.summary'] })).toBeVisible()
  await expect(dialog.getByRole('heading', { name: es['dlg.next'] })).toBeVisible()
  await expect(dialog).toContainText('Plan diferenciado 20%: 5 cuotas × 1.320 Bs = 6.600 Bs')
  await expect(dialog.locator('.sc-badge')).toHaveAttribute('aria-hidden', 'true')
  // Focus starts on the safe action and stays inside the dialog while tabbing around.
  const back = dialog.getByRole('button', { name: es['rm.back'] })
  await expect(back).toBeFocused()
  for (let step = 0; step < 4; step += 1) {
    await page.keyboard.press('Tab')
    await expect.poll(() => page.evaluate(() => document.activeElement?.closest('[role="alertdialog"]') ? 'inside' : `${document.activeElement?.tagName}.${document.activeElement?.className}`)).toBe('inside')
  }
  const box = (await dialog.boundingBox())!
  const viewport = page.viewportSize()!
  if (mobile) {
    // Phones: a bottom sheet glued to the bottom edge, full width. Polled: the sheet is visible while it still slides in.
    await expect.poll(async () => {
      const settled = (await dialog.boundingBox())!
      return Math.round(settled.y + settled.height)
    }).toBe(viewport.height)
    expect(Math.round(box.width)).toBe(viewport.width)
  } else {
    expect(box.width).toBeLessThanOrEqual(470)
    expect(Math.abs(box.x + box.width / 2 - viewport.width / 2)).toBeLessThan(2)
  }
  expect(await noHorizontalOverflow(page)).toBe(true)

  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  expect(sent).toBe(0)
  await sendButton(page).click()
  await dialog.getByRole('button', { name: es['rm.back'] }).click()
  await expect(dialog).toBeHidden()
  expect(sent).toBe(0)
  await sendButton(page).click()
  await dialog.getByRole('button', { name: 'Confirmar elección' }).click()
  await expect.poll(() => sent).toBe(1)
  await expect(dialog).toBeHidden()
})

test('S3 the dialog respects reduced motion and reads in Portuguese and in dark mode', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' })
  await page.addInitScript(() => {
    window.localStorage.setItem('sipad.student.lang', 'pt-BR')
    window.localStorage.setItem('sipad-theme', 'dark')
  })
  const dialog = await openSendDialog(page, ptBR['confirm.choose'])
  await expect(dialog).toBeVisible()
  await expect(dialog).toHaveAccessibleName(ptBR['confirm.choose'])
  await expect(dialog.getByRole('heading', { name: ptBR['dlg.next'] })).toBeVisible()
  expect(await dialog.evaluate((el) => getComputedStyle(el).transitionDuration)).toBe('0s')
  await dialog.getByRole('button', { name: ptBR['rm.back'] }).click()
  await expect(dialog).toBeHidden()
})

test('S3 cancelling the request asks first in the same dialog, in the danger tone, and sends the cancel on confirm', async ({ page }) => {
  let cancelled = 0
  const waiting = pendingRequest({ status: 'por_pagar', locked: false, seat: { term_ends_on: '2027-01-15', paused: false, term_over: false, payment_deadline: '2027-01-30', first_payment: firstPaymentOf(1) } })
  const gates = { ...reenrollmentWithRecursado.gates, step: 'pago' }
  await mockStudent(page, { '/api/student-portal/reenrollment': { ...reenrollmentWithRecursado, request: waiting, gates } })
  await page.route((url) => url.pathname === '/api/student-portal/reenrollment/request/cancel', async (route) => {
    cancelled += 1
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
  })
  await page.goto('/estudiante/rematricula')
  await page.getByRole('button', { name: es['rm.cancelButton'] }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toHaveAccessibleName(es['rm.cancelButton'])
  await expect(dialog).toHaveAttribute('data-tone', 'danger')
  await expect(dialog).toContainText('I/2027')
  await expect(dialog).toContainText('M-01')
  await expect(dialog).toContainText(es['rm.cancelConsequence'])
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  expect(cancelled).toBe(0)
  await page.getByRole('button', { name: es['rm.cancelButton'] }).click()
  await dialog.getByRole('button', { name: es['rm.cancelButton'] }).click()
  await expect.poll(() => cancelled).toBe(1)
})

test('S3/S4 enrolling in an intensive course asks first and then says the request was sent, in the info tone, never «Quedaste inscrito»', async ({ page }) => {
  const enrolled: string[] = []
  await mockStudent(page, { '/api/student-portal/intensive-courses': ticketsView })
  await page.route((url) => url.pathname === '/api/student-portal/intensive-courses/1/enroll', async (route) => {
    enrolled.push(new URL(route.request().url()).pathname)
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
  })
  await page.goto('/estudiante/intensivos')

  await page.locator('section[aria-labelledby="cc-available-title"] li.cc-card').first().getByRole('button', { name: es['courses.enroll'] }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toHaveAccessibleName(es['courses.enrollTitle'])
  await expect(dialog).toContainText(es['courses.enrollConsequence'].replace('{amount}', '1.650').replace('{date}', '23/01/2099'))
  expect(enrolled).toEqual([])
  await dialog.getByRole('button', { name: es['courses.enrollConfirm'] }).click()
  await expect.poll(() => enrolled).toEqual(['/api/student-portal/intensive-courses/1/enroll'])

  const message = page.getByRole('status').filter({ hasText: es['courses.requestSent'] })
  await expect(message).toBeVisible()
  await expect(message).toHaveAttribute('data-slot', 'alert')
  await expect(message.locator('xpath=self::*[contains(@class, "border-info")]')).toHaveCount(1)
  await expect(page.getByText(/Quedaste inscrito/)).toHaveCount(0)
  await expect(page.getByText('Guardamos tu solicitud: ahora te falta pagar.')).toBeVisible()
})

test('S4 the enrollment message speaks Portuguese', async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem('sipad.student.lang', 'pt-BR'))
  await mockStudent(page, { '/api/student-portal/intensive-courses': ticketsView })
  await page.route((url) => url.pathname === '/api/student-portal/intensive-courses/1/enroll', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }))
  await page.goto('/estudiante/intensivos')
  await page.locator('section[aria-labelledby="cc-available-title"] li.cc-card').first().getByRole('button', { name: ptBR['courses.enroll'] }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: ptBR['courses.enrollConfirm'] }).click()
  await expect(page.getByRole('status').filter({ hasText: ptBR['courses.requestSent'] })).toBeVisible()
  await expect(page.getByText(/foi inscrito|ficou inscrito/i)).toHaveCount(0)
})

const morphologyCourse = intensiveCourse(5, 'INV/2099', { subject: { id: 5, code: 'MRF 0110', name: 'Morfología' } })

for (const lang of ['es', 'pt-BR'] as const) {
  test(`S5 blocked subjects are a section with a lock, the count, chips for the missing prerequisites and the way to an intensive course (${lang})`, async ({ page }, testInfo) => {
    await page.setViewportSize(testInfo.project.name === 'mobile-chromium' ? { width: 320, height: 640 } : { width: 1280, height: 800 })
    await page.addInitScript((value) => window.localStorage.setItem('sipad.student.lang', value), lang)
    const text = lang === 'es' ? es : ptBR
    await mockStudent(page, {
      '/api/student-portal/reenrollment': reenrollmentWithRecursado,
      '/api/student-portal/intensive-courses': { document_status: 'aprobado', courses: [morphologyCourse], enrollments: [] },
    })
    await page.goto('/estudiante/rematricula')

    const section = page.locator('#rm-blocked')
    await expect(section.getByRole('heading', { name: text['rm.blockedTitle'].replace('{n}', '1') })).toBeVisible()
    await expect(section.locator('.rm-blocked-lock svg')).toBeVisible()
    const card = section.getByRole('listitem').filter({ hasText: 'MRF 0300' }).first()
    await expect(card).toContainText('Fisiopatología')
    await expect(card).toContainText(text['blocked.why.one'])
    const chip = card.locator('.rm-blocked-chip')
    await expect(chip).toHaveCount(1)
    await expect(chip).toContainText('MRF 0110')
    await expect(chip).toContainText('Morfología')
    await expect(chip).toContainText(text['blocked.state.recursado'])
    await expect(card).toContainText(text['blocked.next'].replace('{list}', 'Morfología'))
    const link = card.getByRole('link', { name: text['blocked.intensive.winter'].replace('{subject}', 'Morfología') })
    await expect(link).toHaveAttribute('href', '/estudiante/intensivos')
    expect(await noHorizontalOverflow(page)).toBe(true)
    await link.click()
    await expect(page).toHaveURL(/\/estudiante\/intensivos$/)
  })
}

test('S5 without an intensive course for the prerequisite the blocked subject has no link, and the page still loads when the courses fail', async ({ page }) => {
  await mockStudent(page, { '/api/student-portal/reenrollment': reenrollmentWithRecursado })
  await page.goto('/estudiante/rematricula')
  const section = page.locator('#rm-blocked')
  await expect(section).toContainText('Aprueba Morfología para poder llevarla.')
  await expect(section.getByRole('link')).toHaveCount(0)
  await expect(page.getByRole('alert')).toHaveCount(0)
})

const groupChange = { from_code: 'T-01', to_code: 'M-01', to_shift: 'M', reason: 'El grupo T-01 se quedó sin cupos.', changed_at: '2027-01-13T15:30:00' }

test('S8 the student sees Registro changed the main group, with the reason and the date, as information', async ({ page }) => {
  await mockStudent(page, { '/api/student-portal/reenrollment': { ...reenrollmentWithRecursado, request: pendingRequest({ group_change: groupChange }) } })
  await page.goto('/estudiante/rematricula')
  const notice = page.getByRole('status', { name: es['groupChange.region'] })
  await expect(notice).toContainText('Registro te cambió al grupo M-01 · Mañana')
  await expect(notice).toContainText('Antes estabas en el grupo T-01.')
  await expect(notice).toContainText('Motivo: El grupo T-01 se quedó sin cupos.')
  await expect(notice).toContainText('13/01/2027')
  await expect(notice).toHaveClass(/border-info/)
  await expect(page.getByRole('alert').filter({ hasText: 'Registro te cambió' })).toHaveCount(0)
  expect(await noHorizontalOverflow(page)).toBe(true)
})

test('S8 the completed view shows the group change once, in Portuguese too, and no notice without a change', async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem('sipad.student.lang', 'pt-BR'))
  await mockStudent(page, { '/api/student-portal/reenrollment': { ...completedPage, request: completedRequest({ group_change: groupChange }) } })
  await page.goto('/estudiante/rematricula')
  const notice = page.getByRole('status', { name: ptBR['groupChange.region'] })
  await expect(notice).toHaveCount(1)
  await expect(notice).toContainText('O Registro mudou você para o grupo M-01 · Manhã')
  await expect(notice).toContainText('Motivo: El grupo T-01 se quedó sin cupos.')
})

test('S8 a request without a group change shows no notice', async ({ page }) => {
  await mockStudent(page, { '/api/student-portal/reenrollment': { ...reenrollmentWithRecursado, request: pendingRequest({ group_change: null }) } })
  await page.goto('/estudiante/rematricula')
  await expect(page.locator('.rm-lock')).toBeVisible()
  await expect(page.getByRole('status', { name: es['groupChange.region'] })).toHaveCount(0)
})
