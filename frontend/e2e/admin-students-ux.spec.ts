import { expect, test, type Page } from '@playwright/test'

import { authenticateAdmin } from './support/admin'
import { reviewShots } from './support/shots'

// ux-wave1-safety S9 (EST M-7, M-10): the student card shows the evidence behind «Regularizado»; disabled buttons say why.

test.describe.configure({ timeout: 60_000 })

const REGISTROS = '/api/admin/academic-records'
const DOCUMENTS = '/api/admin/migration-documents'

const student = {
  id: 7, document_number: 'FX512093', document_type: 'Pasaporte', first_names: 'Ana Carolina', last_names: 'Ferreira Souza', full_name: 'Ana Carolina Ferreira Souza',
  birth_date: '2001-04-03', gender: 'F', phone: null, personal_email: null, academic_email: null, birth_country: 'Brasil', nationality: 'Brasil', is_foreign: true,
  school: null, address: null, legacy_enrollment_status: 'Regular', curriculum_plan: 'Medicina',
}
const submission = (over: Record<string, unknown> = {}) => ({
  id: 301, student_id: 7, alternative: 'constancia_tramite', alternative_label: 'Hoja de entrada a trámite (constancia)', original_name: 'constancia.pdf',
  content_type: 'application/pdf', size_bytes: 120_000, status: 'aprobado', rejection_reason: null, expires_on: null, reviewed_at: '2026-12-01T10:00:00',
  created_at: '2026-11-28T10:00:00', student_name: student.full_name, student_document_number: student.document_number, ...over,
})
const requiredDocument = { type_id: 1, name: 'Carnet de extranjero', requires_expiry: true, state: 'present', expires_on: '2027-05-01', notes: null }

interface Calls { method: string; path: string; body: unknown }

async function mockStudentCard(page: Page, { documents = [] as unknown[], regularizado = true, submissions = [submission()] as unknown[], foreign = true, identity = { kind: 'migratorio', status: 'aprobado', expires_on: null, submission_id: 301 } as Record<string, unknown> } = {}) {
  const calls: Calls[] = []
  await authenticateAdmin(page)
  await page.route((url) => url.pathname.startsWith(REGISTROS) || url.pathname.startsWith(DOCUMENTS), async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    calls.push({ method: request.method(), path: url.pathname, body: request.postData() ? request.postDataJSON() : null })
    const json = (data: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) })
    if (url.pathname === `${REGISTROS}/students/7`) return json({ student: { ...student, is_foreign: foreign }, history: [], account: null })
    if (url.pathname === `${DOCUMENTS}/students/7`) return json({ student_id: 7, applies: foreign, regularizado, missing: [], expired: [], documents, document: identity })
    if (url.pathname === `${DOCUMENTS}/submissions` && request.method() === 'GET') return json(submissions)
    if (/\/submissions\/\d+\/approve$/.test(url.pathname)) return json(submission({ status: 'aprobado' }))
    return json({ detail: `Unmocked E2E request: ${request.method()} ${url.pathname}` }, 404)
  })
  return calls
}

test('M-7 the foreign student card shows the uploaded constancia behind «Regularizado» and no longer contradicts it', async ({ page }) => {
  const calls = await mockStudentCard(page)
  await page.goto('/students/7')
  const card = page.getByRole('region', { name: /Documentos migratorios/ }).or(page.locator('[data-slot="card"]').filter({ hasText: 'Documentos migratorios' }))
  await expect(card.getByText('Regularizado', { exact: true })).toBeVisible()
  await expect(card.getByText('No hay documentos requeridos activos')).toHaveCount(0)
  await expect(card.getByText('No hay documentos requeridos registrados por Registro. El estudiante puede subir una constancia desde su portal (ver abajo).')).toBeVisible()
  await expect(card.getByRole('heading', { name: 'Documentos subidos por el estudiante' })).toBeVisible()
  await expect(card.getByText('Hoja de entrada a trámite (constancia)')).toBeVisible()
  await expect(card.getByText('constancia.pdf')).toBeVisible()
  await expect(card.getByText('Aprobado, sin vencimiento')).toBeVisible()
  await expect(card.getByRole('button', { name: 'Ver' })).toBeVisible()
  expect(calls.some((call) => call.method === 'GET' && call.path === `${DOCUMENTS}/submissions`)).toBe(true)
})

test('M-7 a submission in review can be approved from the student card', async ({ page }) => {
  const calls = await mockStudentCard(page, { regularizado: false, submissions: [submission({ status: 'en_revision', reviewed_at: null })] })
  await page.goto('/students/7')
  const card = page.locator('[data-slot="card"]').filter({ hasText: 'Documentos migratorios' })
  await expect(card.getByText('En revisión').first()).toBeVisible()
  await card.getByRole('button', { name: 'Aprobar' }).click()
  await card.getByRole('button', { name: 'Aprobar' }).last().click()
  await expect.poll(() => calls.find((call) => call.method === 'POST' && call.path.endsWith('/submissions/301/approve'))?.body).toEqual({ expires_on: null })
})

test('M-7 previous behaviour: required documents keep their state, expiry and edit actions', async ({ page }) => {
  await mockStudentCard(page, { documents: [requiredDocument], submissions: [] })
  await page.goto('/students/7')
  const card = page.locator('[data-slot="card"]').filter({ hasText: 'Documentos migratorios' })
  await expect(card.getByText('Carnet de extranjero')).toBeVisible()
  await expect(card.getByText('Presentado', { exact: true })).toBeVisible()
  await expect(card.getByText('Vence: 01/05/2027')).toBeVisible()
  await expect(card.getByRole('button', { name: 'Editar' })).toBeVisible()
  await expect(card.getByRole('button', { name: 'Quitar' })).toBeVisible()
  await expect(card.getByText('No hay documentos requeridos registrados por Registro')).toHaveCount(0)
})

test('S1 a national student file shows the cédula: status, both sides and the way to its review', async ({ page }) => {
  const cedula = submission({
    alternative: 'cedula_identidad', alternative_label: 'Cédula de identidad', original_name: 'anverso.jpg', content_type: 'image/jpeg',
    status: 'en_revision', reviewed_at: null, has_back: true, back_original_name: 'reverso.jpg',
  })
  await mockStudentCard(page, { foreign: false, submissions: [cedula], identity: { kind: 'cedula', status: 'en_revision', expires_on: null, submission_id: 301 } })
  await page.goto('/students/7')
  const card = page.locator('[data-slot="card"]').filter({ hasText: 'Documento de identidad' })
  await expect(card.getByText('Cédula de identidad').first()).toBeVisible()
  await expect(card.getByText('En revisión').first()).toBeVisible()
  await expect(card.getByRole('button', { name: 'Ver anverso' })).toBeVisible()
  await expect(card.getByRole('button', { name: 'Ver reverso' })).toBeVisible()
  await expect(card.getByRole('link', { name: 'Abrir en la revisión de documentos' })).toHaveAttribute('href', '/migration-documents?status=en_revision&search=FX512093&submission=301')
  await expect(card.getByText('Documentos migratorios')).toHaveCount(0)
  await expect(card.getByText('Regularizado')).toHaveCount(0)
  await reviewShots(page, 'student-file-cedula', { fullPage: true })
})

const listItem = (id: number, name: string) => ({
  id, document_number: String(1000 + id), full_name: name, nationality: 'Bolivia', is_foreign: false, legacy_enrollment_status: 'Regular', last_term: 'I/2026', record_count: 5,
})

test('M-10 «Generar claves temporales» says to mark students first and explains nothing once one is marked', async ({ page }, testInfo) => {
  await authenticateAdmin(page)
  await page.route((url) => url.pathname === `${REGISTROS}/students`, (route) => route.fulfill({
    json: { items: [listItem(1, 'Lucía Vargas Rojas'), listItem(2, 'Carlos Flores Rivero')], total: 2, page: 1, page_size: 25 },
  }))
  await page.goto('/students')
  const reasonText = 'Marca al menos un estudiante en la tabla para generar sus claves temporales.'
  if (testInfo.project.name === 'mobile-chromium') {
    // On a phone the action is a menu item (wave 3 B-7) and the reason is the line under it.
    await page.getByRole('button', { name: 'Acciones' }).click()
    await expect(page.getByRole('menuitem', { name: 'Generar claves temporales' })).toBeDisabled()
    await expect(page.getByRole('menu').getByText(reasonText)).toBeVisible()
    await page.keyboard.press('Escape')
    await page.getByRole('checkbox', { name: 'Seleccionar a Lucía Vargas Rojas' }).click()
    await page.getByRole('button', { name: 'Acciones' }).click()
    await expect(page.getByRole('menuitem', { name: 'Generar claves temporales (1)' })).toBeEnabled()
    await expect(page.getByText(reasonText)).toHaveCount(0)
    return
  }
  const keys = page.getByRole('button', { name: 'Generar claves temporales' })
  await expect(keys).toBeDisabled()
  const reason = page.getByRole('status').filter({ hasText: reasonText })
  await expect(reason).toBeVisible()
  await expect(keys).toHaveAccessibleDescription(/Marca al menos un estudiante/)
  await page.getByRole('checkbox', { name: 'Seleccionar a Lucía Vargas Rojas' }).click()
  await expect(page.getByRole('button', { name: 'Generar claves temporales (1)' })).toBeEnabled()
  await expect(reason).toHaveCount(0)
})

const counts = (over: Record<string, number> = {}) => ({
  rows: 10, valid_rows: 0, error_rows: 10, students_new: 0, students_updated: 0, students_unchanged: 0, records_new: 0, records_updated: 0, records_unchanged: 0,
  terms_new: 0, subjects_new: 0, teachers_linked: 0, warnings: 0, ...over,
})

async function openPreview(page: Page, previewCounts: ReturnType<typeof counts>) {
  await authenticateAdmin(page)
  await page.route((url) => url.pathname.startsWith(REGISTROS), (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === `${REGISTROS}/imports`) return route.fulfill({ json: [] })
    if (url.pathname === `${REGISTROS}/imports/preview`) {
      return route.fulfill({ json: { file_name: 'gestion-2026.csv', file_sha256: 'abc', counts: previewCounts, terms: ['I/2026'], issues: [{ level: 'error', row: 2, message: 'Documento vacío', rows: 1 }] } })
    }
    return route.fulfill({ status: 404, json: { detail: `Unmocked E2E request: ${url.pathname}` } })
  })
  await page.goto('/academic-history-import')
  await page.getByLabel('Archivo CSV').setInputFiles({ name: 'gestion-2026.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b\n1,2\n') })
  await page.getByRole('button', { name: 'Ver vista previa' }).click()
}

test('M-10 «Importar 0 fila(s)» is off with a visible reason pointing at the rows with errors', async ({ page }) => {
  await openPreview(page, counts())
  const importButton = page.getByRole('button', { name: 'Importar 0 fila(s)' })
  await expect(importButton).toBeDisabled()
  await expect(page.getByRole('status').filter({ hasText: 'No hay filas válidas para importar. Corrige las 10 fila(s) con error y vuelve a cargar el archivo.' })).toBeVisible()
  await expect(importButton).toHaveAccessibleDescription(/No hay filas válidas para importar/)
})

test('M-10 previous behaviour: with valid rows «Importar» is on and shows no reason', async ({ page }) => {
  await openPreview(page, counts({ valid_rows: 7, error_rows: 3 }))
  await expect(page.getByRole('button', { name: 'Importar 7 fila(s)' })).toBeEnabled()
  await expect(page.getByRole('status').filter({ hasText: 'No hay filas válidas' })).toHaveCount(0)
})
