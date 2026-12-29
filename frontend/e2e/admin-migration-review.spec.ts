import process from 'node:process'

import { expect, test, type Page } from '@playwright/test'

import { authenticateAdmin } from './support/admin'
import { reviewShots } from './support/shots'

// qa-feedback-dec14 S9: the review queue of the documents students upload (design A «Bandeja de revisión»).

test.describe.configure({ timeout: 60_000 })
// The API sends UTC and the staff read Bolivia time: the page must not drift whatever the machine's zone.
test.use({ timezoneId: 'America/La_Paz' })

const ROOT = '/api/admin/migration-documents'

/** yyyy-mm-dd in Bolivia, `offset` days from today (what the page calls «hoy»). */
function day(offset: number): string {
  const base = new Date(Date.now() + offset * 86_400_000)
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz', year: 'numeric', month: '2-digit', day: '2-digit' }).format(base)
}
const addDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`
/** Naive UTC like the API sends it («2026-12-14T10:30:00», no offset). */
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString().slice(0, 19)
/** The Bolivia date of that moment. */
const dayOf = (minutes: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - minutes * 60_000))

type Status = 'en_revision' | 'aprobado' | 'rechazado'
interface Doc {
  id: number; name: string; document: string; nationality: string; semester: number; alternative: string; label: string
  file: string; type: string; status: Status; waiting: number; expires: string | null; reviewed: string | null; reason: string | null
  request: string | null; blocked: boolean; payment: string; source?: 'registro' | 'automatica' | null; issued?: string | null
  ticket?: Record<string, unknown> | null; verification?: Record<string, unknown> | null; previous?: { id: number; status: Status; created_at: string; rejection_reason: string | null }[]
}

const TARDE = 'Tarjeta vecinal fronteriza (visto fronterizo)'
const MERCOSUR = 'Residencia MERCOSUR (documento MERCOSUR)'
/** Text read from a file is untrusted: markup in it must show as text. */
const HOSTILE_NAME = 'Valeria <img src=x alt=inyectado> Quispe'
const AUTOMATIC_REASON = 'El documento está vencido.\nEl documento está a nombre de otra persona.'
const makeDocs = (): Doc[] => [
  { id: 101, name: 'Ana Carolina Ferreira Souza', document: 'FX512093', nationality: 'Brasil', semester: 3, alternative: 'visto_fronterizo', label: TARDE, file: 'tarjeta-ferreira.pdf', type: 'application/pdf', status: 'en_revision', waiting: 3 * 1440 + 30, expires: null, reviewed: null, reason: null, request: null, blocked: true, payment: 'al_dia', previous: [{ id: 90, status: 'rechazado', created_at: '2026-11-20T10:00:00', rejection_reason: 'Foto cortada' }] },
  { id: 102, name: 'Joao Pedro Almeida Lima', document: 'GH204417', nationality: 'Brasil', semester: 5, alternative: 'documento_mercosur', label: MERCOSUR, file: 'IMG_4421.png', type: 'image/png', status: 'en_revision', waiting: 305, expires: null, reviewed: null, reason: null, request: 'pendiente', blocked: false, payment: 'al_dia' },
  { id: 103, name: 'Valeria Quispe Mamani', document: 'PE 70451288', nationality: 'Perú', semester: 1, alternative: 'constancia_tramite', label: 'Hoja de entrada a trámite (constancia)', file: 'constancia.png', type: 'image/png', status: 'en_revision', waiting: 40, expires: null, reviewed: null, reason: null, request: 'observada', blocked: false, payment: 'sin_configurar',
    ticket: { id: 7, origin: 'verificacion', reasons: [{ code: 'nombre_dudoso', label: 'El nombre no coincide del todo con el del estudiante' }, { code: 'emision_incierta', label: 'Fecha de emisión dudosa' }], note: null, opened_at: '2026-12-10T02:00:00' },
    verification: { outcome: 'ticket', reasons: [], created_at: '2026-12-10T02:00:00', extracted: { document_type: 'constancia_tramite', holder_name: HOSTILE_NAME, issued_on: '2026-12-01', expires_on: null, legible: true, blurry: false, damaged: false, uncertain: ['issued_on'] } } },
  { id: 104, name: 'Mateo Gutiérrez Rojas', document: 'CE E-4821937', nationality: 'Colombia', semester: 7, alternative: 'visto_fronterizo', label: TARDE, file: 'carnet.png', type: 'image/png', status: 'en_revision', waiting: 5, expires: null, reviewed: null, reason: null, request: null, blocked: false, payment: 'no_al_dia' },
  { id: 201, name: 'Sofía Mendoza Paredes', document: 'PE 71230954', nationality: 'Perú', semester: 3, alternative: 'constancia_tramite', label: 'Hoja de entrada a trámite (constancia)', file: 'hoja.png', type: 'image/png', status: 'rechazado', waiting: 6000, expires: null, reviewed: `${day(-4)}T08:48:00`, reason: AUTOMATIC_REASON, request: null, blocked: false, payment: 'al_dia', source: 'automatica' },
  { id: 301, name: 'Gabriel Souza Machado', document: 'FX200145', nationality: 'Brasil', semester: 6, alternative: 'documento_mercosur', label: MERCOSUR, file: 'mercosur.png', type: 'image/png', status: 'aprobado', waiting: 9000, expires: day(400), reviewed: `${day(-30)}T09:00:00`, reason: null, request: 'pendiente', blocked: false, payment: 'al_dia' },
  { id: 302, name: 'Isabella Cardoso Pinto', document: 'FV690228', nationality: 'Brasil', semester: 2, alternative: 'visto_fronterizo', label: TARDE, file: 'tarjeta-isabella.png', type: 'image/png', status: 'aprobado', waiting: 9000, expires: day(6), reviewed: `${day(-100)}T09:00:00`, reason: null, request: 'pendiente', blocked: false, payment: 'al_dia' },
  { id: 303, name: 'Carlos Eduardo Pereira', document: 'FU551730', nationality: 'Brasil', semester: 9, alternative: 'constancia_tramite', label: 'Hoja de entrada a trámite (constancia)', file: 'constancia-carlos.png', type: 'image/png', status: 'aprobado', waiting: 9000, expires: day(-4), reviewed: `${day(-200)}T09:00:00`, reason: null, request: 'pendiente', blocked: true, payment: 'al_dia' },
]

const cedulaDoc = (): Doc => ({ id: 401, name: 'Daniela Roca Suárez', document: '5634218', nationality: 'Bolivia', semester: 2, alternative: 'cedula_identidad', label: 'Cédula de identidad', file: 'ci-anverso.png', type: 'image/png', status: 'en_revision', waiting: 9 * 1440, expires: null, reviewed: null, reason: null, request: null, blocked: false, payment: 'al_dia' })

function effective(doc: Doc): string {
  if (doc.status !== 'aprobado') return doc.status
  if (doc.expires && doc.expires < day(0)) return 'vencido'
  if (doc.expires && doc.expires <= day(30)) return 'por_vencer'
  return 'aprobado'
}

const item = (doc: Doc) => ({
  id: doc.id, status: doc.status, effective_status: effective(doc), alternative: doc.alternative, alternative_label: doc.label, original_name: doc.file,
  content_type: doc.type, size_bytes: 2_202_009, rejection_reason: doc.reason, expires_on: doc.expires, created_at: minutesAgo(doc.waiting),
  issued_on: doc.issued ?? null, decision_source: doc.status === 'en_revision' ? null : doc.source ?? 'registro',
  ticket: doc.ticket ?? null, verification: doc.verification ?? null,
  reviewed_at: doc.reviewed, reviewed_by_name: doc.reviewed && doc.source !== 'automatica' ? 'Rosa Registro' : null, waiting_since: minutesAgo(doc.waiting),
  ...(doc.alternative === 'cedula_identidad'
    ? { document_kind: 'cedula', sides: 2, has_back: true, back_original_name: 'ci-reverso.png', back_content_type: 'image/png', back_size_bytes: 1_100_000 }
    : { document_kind: 'migratorio', sides: 2, has_back: false, back_original_name: null, back_content_type: null, back_size_bytes: null }),
  student: { id: doc.id + 1000, full_name: doc.name, document_number: doc.document, nationality: doc.nationality, career: 'Medicina', semester: doc.semester },
  reenrollment: { request_status: doc.request, blocked_by_migration: doc.blocked }, payment: { status: doc.payment }, previous_submissions: doc.previous ?? [],
})

const SCAN = (name: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500" viewBox="0 0 800 500"><rect width="800" height="500" fill="#fff"/><rect width="800" height="70" fill="#0066cc"/><text x="30" y="46" font-size="26" fill="#fff" font-family="sans-serif">DOCUMENTO MIGRATORIO</text><text x="30" y="150" font-size="30" font-family="sans-serif">${name}</text></svg>`
const PDF = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF'

interface Calls { method: string; path: string; search: URLSearchParams; body: Record<string, unknown> | null }
interface Options { cedula?: boolean; failFiles?: Set<number>; queueDelayMs?: number; queueError?: boolean; empty?: boolean; reopenConflicts?: number; settingsError?: string }

async function mockApi(page: Page, options: Options = {}) {
  const docs = options.empty ? [] : makeDocs()
  if (options.cedula) docs.unshift(cedulaDoc())
  const calls: Calls[] = []
  const settings = { proof_validity_days: 90, daily_upload_limit: 5 }
  let conflicts = options.reopenConflicts ?? 0
  await authenticateAdmin(page)
  await page.route((url) => url.pathname.startsWith(ROOT), async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()
    const body = request.postDataJSON() as Record<string, unknown> | null
    calls.push({ method, path: url.pathname, search: url.searchParams, body })
    const json = (data: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) })
    const path = url.pathname.slice(ROOT.length)

    if (path === '/review-queue') {
      if (options.queueDelayMs) await new Promise((resolve) => setTimeout(resolve, options.queueDelayMs))
      if (options.queueError) return json({ detail: 'No hay conexión con el servidor' }, 500)
      const status = url.searchParams.get('status') ?? 'en_revision'
      const term = (url.searchParams.get('search') ?? '').toLowerCase()
      const matches = (doc: Doc, key: string) => (key === 'con_ticket' ? doc.status === 'en_revision' && !!doc.ticket : effective(doc) === key)
      const rows = docs
        .filter((doc) => matches(doc, status) && (!term || doc.name.toLowerCase().includes(term) || doc.document.toLowerCase().includes(term)))
        .sort((a, b) => b.waiting - a.waiting)
      const counts = Object.fromEntries(['en_revision', 'rechazado', 'aprobado', 'por_vencer', 'vencido', 'con_ticket'].map((key) => [key, docs.filter((doc) => matches(doc, key)).length]))
      return json({ items: rows.map(item), total: rows.length, page: 1, page_size: 50, counts, proof_validity_days: settings.proof_validity_days })
    }
    if (path === '/settings') {
      if (method === 'GET') return json(settings)
      if (options.settingsError) return json({ detail: options.settingsError }, 422)
      Object.assign(settings, body)
      return json(settings)
    }
    const reopen = /^\/submissions\/(\d+)\/reopen$/.exec(path)
    if (reopen && method === 'POST') {
      const doc = docs.find((candidate) => candidate.id === Number(reopen[1]))
      if (!doc) return json({ detail: 'No existe' }, 404)
      if (conflicts > 0) {
        conflicts -= 1
        return json({ detail: 'El estudiante ya tiene otro documento en revisión' }, 409)
      }
      Object.assign(doc, { status: 'en_revision', reason: null, reviewed: null, expires: null, source: null,
        ticket: { id: 8, origin: 'reapertura', reasons: [], note: String(body?.reason), opened_at: new Date().toISOString().slice(0, 19) } })
      return json({ id: doc.id, status: doc.status })
    }
    const file = /^\/submissions\/(\d+)\/file$/.exec(path)
    if (file) {
      const doc = docs.find((candidate) => candidate.id === Number(file[1]))
      if (!doc || options.failFiles?.has(doc.id)) return json({ detail: 'No se encontró el archivo' }, 404)
      return doc.type === 'application/pdf'
        ? route.fulfill({ status: 200, contentType: 'application/pdf', body: PDF })
        : route.fulfill({ status: 200, contentType: 'image/svg+xml', body: SCAN(url.searchParams.get('side') === 'back' ? `REVERSO ${doc.name}` : doc.name) })
    }
    const decision = /^\/submissions\/(\d+)\/(approve|reject)$/.exec(path)
    if (decision && method === 'POST') {
      const doc = docs.find((candidate) => candidate.id === Number(decision[1]))
      if (!doc) return json({ detail: 'No existe' }, 404)
      if (decision[2] === 'approve') {
        const issued = (body?.issued_on as string | undefined) ?? null
        const computed = doc.alternative === 'constancia_tramite' ? addDays(issued ?? dayOf(doc.waiting), settings.proof_validity_days) : null
        Object.assign(doc, { status: 'aprobado', issued, ticket: null, expires: (body?.expires_on as string | null) ?? computed, reviewed: new Date().toISOString().slice(0, 19) })
      } else Object.assign(doc, { status: 'rechazado', ticket: null, reason: body?.reason, reviewed: new Date().toISOString().slice(0, 19) })
      return json({ id: doc.id, status: doc.status, expires_on: doc.expires })
    }
    if (path === '/types') return json([{ id: 1, name: 'Pasaporte', requires_expiry: true, active: true, position: 1 }])
    return json({ detail: `Unmocked E2E request: ${method} ${url.pathname}` }, 404)
  })
  return calls
}

/** Optional screenshots for design review: QA_SHOTS_DIR=/tmp/qa-dec14-docs npx playwright test admin-migration-review. */
async function shot(page: Page, name: string, dark = false) {
  const dir = process.env.QA_SHOTS_DIR
  if (!dir) return
  const device = test.info().project.name.split('-')[0]
  await page.emulateMedia({ reducedMotion: 'reduce' }) // no colour transitions half way when the theme flips
  await page.evaluate((on) => document.documentElement.classList.toggle('dark', on), dark)
  await page.waitForTimeout(300)
  await page.screenshot({ path: `${dir}/${device}-${name}-${dark ? 'dark' : 'light'}.png` })
  await page.evaluate(() => document.documentElement.classList.remove('dark'))
  await page.emulateMedia({ reducedMotion: 'no-preference' })
}

const desktopOnly = (testInfo: { project: { name: string } }) => test.skip(testInfo.project.name !== 'desktop-chromium', 'Desktop layout')

async function open(page: Page, options: Options = {}) {
  const calls = await mockApi(page, options)
  await page.goto('/migration-documents')
  return calls
}

const rows = (page: Page) => page.locator('[data-row-id]')
const decision = (page: Page) => page.getByRole('complementary', { name: 'Decisión de revisión' })
const counter = (page: Page, label: RegExp | string) => page.getByRole('list', { name: 'Filtrar por estado' }).getByRole('button', { name: label })

test('the page opens on «Documentos subidos» with the queue oldest first and the types management in its own tab', async ({ page }, testInfo) => {
  desktopOnly(testInfo)
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page)
  await expect(page.getByRole('tab', { name: 'Documentos subidos' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('tab', { name: 'Tipos de documento' })).toHaveAttribute('aria-selected', 'false')

  await expect(rows(page)).toHaveCount(4)
  await expect(rows(page).nth(0)).toContainText('Ana Carolina Ferreira Souza')
  await expect(rows(page).nth(0)).toContainText('Espera 3 días')
  await expect(rows(page).nth(1)).toContainText('Joao Pedro Almeida Lima')
  await expect(rows(page).nth(1)).toContainText('hace 5 h')
  await expect(rows(page).nth(3)).toContainText(/hace \d min/)
  await expect(page.getByText('Orden: Más antiguos primero')).toBeVisible()

  const counters = page.getByRole('list', { name: 'Filtrar por estado' })
  await expect(counters.getByRole('button')).toHaveText(['4En revisión', '1Con ticket', '1Rechazados', '1Aprobados', '1Por vencer', '1Vencidos'])
  await expect(counter(page, /En revisión/)).toHaveAttribute('aria-pressed', 'true')
  await shot(page, 'queue')
  await shot(page, 'queue', true)

  await page.getByRole('tab', { name: 'Tipos de documento' }).click()
  await expect(page.getByText('Nuevo documento')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Agregar documento' })).toBeVisible()
  await expect(page.getByLabel('Nombre de Pasaporte')).toHaveValue('Pasaporte')
  await expect(rows(page)).toHaveCount(0)
  await page.getByRole('tab', { name: 'Documentos subidos' }).click()
  await expect(rows(page)).toHaveCount(4)
})

test('selecting a document shows the viewer, the registered data to compare, the student context and the visible shortcuts', async ({ page }, testInfo) => {
  desktopOnly(testInfo)
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page)
  // the oldest one is selected by default
  await expect(rows(page).first()).toHaveAttribute('aria-current', 'true')
  await expect(page.getByRole('heading', { name: 'Ana Carolina Ferreira Souza', level: 3 })).toBeVisible()
  await rows(page).nth(1).click()
  await expect(page.getByRole('img', { name: /Residencia MERCOSUR.*Joao Pedro Almeida Lima/ })).toBeVisible()

  const compare = page.getByRole('region', { name: 'Comparar con el registro' })
  await expect(compare).toContainText('Joao Pedro Almeida Lima')
  await expect(compare).toContainText('GH204417')
  await expect(compare).toContainText('Brasil')
  await expect(compare).toContainText('Residencia MERCOSUR')
  await expect(page.getByText(`subido el ${dmy(dayOf(305))}`)).toBeVisible()

  const context = page.getByRole('list', { name: 'Contexto del estudiante' })
  await expect(context).toContainText('Medicina · 5.º semestre')
  await expect(context).toContainText('Solicitud pendiente')
  await expect(context).toContainText('Al día')
  await rows(page).first().click()
  await expect(context).toContainText('Rematrícula bloqueada')
  await expect(page.getByRole('list', { name: 'Contexto del estudiante' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Envíos anteriores' })).toBeVisible()
  await expect(page.getByText('Foto cortada')).toBeVisible()

  const legend = page.getByRole('note', { name: 'Atajos de teclado' })
  for (const text of ['siguiente / anterior', 'aprobar', 'rechazar', 'confirmar', 'cancelar', 'zoom', 'girar', 'buscar']) await expect(legend).toContainText(text)
  await shot(page, 'detail')
  await shot(page, 'detail', true)
})

test('approving with an explicit expiry sends the date, advances to the next document and says so in a toast', async ({ page }, testInfo) => {
  desktopOnly(testInfo)
  await page.setViewportSize({ width: 1440, height: 900 })
  const calls = await open(page)
  await expect(page.getByRole('img', { name: /Ana Carolina/ })).toBeVisible().catch(() => undefined) // the first one is a PDF
  await rows(page).nth(1).click()
  await expect(page.getByRole('img', { name: /Joao Pedro/ })).toBeVisible()
  const submit = page.getByRole('button', { name: /^Elige aprobar o rechazar/ })
  await expect(submit).toBeDisabled()

  await decision(page).getByRole('button', { name: /^Aprobar/ }).first().click()
  const approve = page.getByRole('button', { name: /^Aprobar y siguiente/ })
  await expect(approve).toBeDisabled()
  // The button says why it waits, beside itself: the expiry field may be scrolled away.
  await expect(approve).toHaveAccessibleDescription('Elige cómo vence el documento.')
  await expect(page.getByText('Elige cómo vence el documento.')).toBeVisible()
  await reviewShots(page, 'migration-approve-needs-expiry')
  await expect(page.getByLabel('Fecha de vencimiento del documento')).toBeFocused()
  await decision(page).getByRole('button', { name: /^6 meses/ }).click()
  await expect(decision(page).getByRole('button', { name: /^6 meses/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(approve).toBeEnabled()
  await expect(page.getByText('Elige cómo vence el documento.')).toHaveCount(0)
  await expect(page.getByText('Si te equivocas, puedes reabrir la revisión después.')).toBeVisible()
  await shot(page, 'approve')
  await shot(page, 'approve', true)
  await approve.click()

  // The request reaches the mock a moment after the click: poll instead of reading the log at once.
  await expect.poll(() => calls.find((call) => call.path.endsWith('/submissions/102/approve'))?.method).toBe('POST')
  const sent = calls.find((call) => call.path.endsWith('/submissions/102/approve'))
  expect(typeof sent?.body?.expires_on).toBe('string')
  expect(String(sent?.body?.expires_on)).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  expect(String(sent?.body?.expires_on) > day(170) && String(sent?.body?.expires_on) < day(190)).toBe(true)

  await expect(page.getByText(/Joao Pedro Almeida Lima aprobado, vence \d{2}\/\d{2}\/\d{4}/)).toBeVisible()
  await expect(page.getByText('Siguiente: Valeria Quispe Mamani.')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Valeria Quispe Mamani', level: 3 })).toBeVisible()
  await expect(rows(page)).toHaveCount(3)
  await expect(rows(page).filter({ hasText: 'Valeria Quispe Mamani' })).toBeFocused()
  await expect(counter(page, /En revisión/)).toContainText('3')
  await expect(counter(page, /Aprobados/)).toContainText('2')
})

test('on a 1366 px laptop the expiry shortcuts are on screen as soon as «Aprobar» is chosen', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Laptop layout')
  await page.setViewportSize({ width: 1366, height: 768 })
  await mockApi(page)
  await page.goto('/migration-documents')
  await page.getByRole('button', { name: /Joao Pedro Almeida Lima/ }).click()

  await decision(page).getByRole('button', { name: /^Aprobar/ }).click()

  // On screen and above the approve bar, which sticks to the bottom at this width.
  const bar = decision(page).locator('footer')
  for (const name of ['Sin vencimiento', /^6 meses/, /^1 año/]) {
    const button = decision(page).getByRole('button', { name })
    await expect(button).toBeInViewport({ ratio: 1 })
    await expect.poll(async () => (await bar.boundingBox())!.y - ((await button.boundingBox())!.y + (await button.boundingBox())!.height)).toBeGreaterThanOrEqual(0)
  }
})

test('approving without an expiry is an explicit choice; a past date is refused and the picker offers none', async ({ page }, testInfo) => {
  desktopOnly(testInfo)
  await page.setViewportSize({ width: 1440, height: 900 })
  const calls = await open(page)
  await rows(page).nth(1).click()
  await expect(page.getByRole('img', { name: /Joao Pedro/ })).toBeVisible()
  await decision(page).getByRole('button', { name: /^Aprobar/ }).first().click()
  const date = page.getByLabel('Fecha de vencimiento del documento')
  await expect(date).toHaveAttribute('min', day(0))
  const approve = page.getByRole('button', { name: /^Aprobar y siguiente/ })

  await date.fill(day(-1))
  await expect(page.getByRole('alert').filter({ hasText: `La fecha de vencimiento no puede ser anterior a hoy (${dmy(day(0))}).` })).toBeVisible()
  await expect(approve).toBeDisabled()
  await date.fill(day(0))
  await expect(approve).toBeEnabled()

  await decision(page).getByRole('button', { name: 'Sin vencimiento' }).click()
  await expect(date).toHaveValue('')
  await expect(approve).toBeEnabled()
  await approve.click()
  await expect(page.getByText('Joao Pedro Almeida Lima aprobado, sin vencimiento')).toBeVisible()
  expect(calls.find((call) => call.path.endsWith('/submissions/102/approve'))?.body).toEqual({ expires_on: null })
})

test('rejecting uses an editable template and needs at least 5 characters', async ({ page }, testInfo) => {
  desktopOnly(testInfo)
  await page.setViewportSize({ width: 1440, height: 900 })
  const calls = await open(page)
  await rows(page).nth(1).click()
  await expect(page.getByRole('img', { name: /Joao Pedro/ })).toBeVisible()
  await decision(page).getByRole('button', { name: /^Rechazar/ }).first().click()
  const reject = page.getByRole('button', { name: /^Rechazar y siguiente/ })
  const reason = page.getByLabel('Mensaje que verá el estudiante')
  await expect(reason).toBeFocused()
  await expect(reject).toBeDisabled()

  await reason.fill('abc')
  await expect(page.getByRole('alert').filter({ hasText: 'El motivo debe tener al menos 5 caracteres.' })).toBeVisible()
  await expect(reject).toBeDisabled()

  await decision(page).getByRole('button', { name: 'Imagen borrosa' }).click()
  await expect(reason).toHaveValue('Imagen borrosa, no se leen los datos del documento. Vuelve a tomarla con buena luz y sin reflejos.')
  await reason.fill('Imagen borrosa: vuelve a subirla con buena luz.')
  await expect(reject).toBeEnabled()
  await shot(page, 'reject')
  await shot(page, 'reject', true)
  await reject.click()

  await expect.poll(() => calls.find((call) => call.path.endsWith('/submissions/102/reject'))?.body).toEqual({ reason: 'Imagen borrosa: vuelve a subir la con buena luz.'.replace('subir la', 'subirla') })
  await expect(page.getByText('Joao Pedro Almeida Lima rechazado')).toBeVisible()
  await expect(page.getByText(/El estudiante verá el motivo y podrá volver a subir\. Siguiente: Valeria Quispe Mamani\./)).toBeVisible()
  await expect(counter(page, /Rechazados/)).toContainText('2')
})

test('a preview that fails to load blocks approving but still allows rejecting; retrying brings the document back', async ({ page }, testInfo) => {
  desktopOnly(testInfo)
  await page.setViewportSize({ width: 1440, height: 900 })
  const failFiles = new Set([102])
  await open(page, { failFiles })
  await rows(page).nth(1).click()
  await expect(page.getByRole('alert').filter({ hasText: 'No se pudo cargar la vista previa' })).toBeVisible()
  const approveToggle = decision(page).getByRole('button', { name: /^Aprobar/ }).first()
  await expect(approveToggle).toBeDisabled()
  await expect(page.getByText('Aprobar requiere ver el documento. Reintenta la vista previa o rechaza indicando el motivo.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Alejar (−)' })).toBeDisabled()
  await shot(page, 'preview-failed')
  await shot(page, 'preview-failed', true)

  await page.keyboard.press('a')
  await expect(page.getByRole('button', { name: /^Aprobar y siguiente/ })).toHaveCount(0)
  await decision(page).getByRole('button', { name: /^Rechazar/ }).first().click()
  await expect(page.getByLabel('Mensaje que verá el estudiante')).toBeVisible()

  failFiles.delete(102)
  await page.getByRole('button', { name: 'Reintentar' }).click()
  await expect(page.getByRole('img', { name: /Joao Pedro/ })).toBeVisible()
  await expect(approveToggle).toBeEnabled()
})

test('keyboard: J/K move, A and R open the decision, shortcuts stay quiet while typing, Esc cancels and Ctrl+Enter confirms', async ({ page }, testInfo) => {
  desktopOnly(testInfo)
  await page.setViewportSize({ width: 1440, height: 900 })
  const calls = await open(page)
  const heading = (name: string) => page.getByRole('heading', { name, level: 3 })
  await expect(heading('Ana Carolina Ferreira Souza')).toBeVisible()

  await rows(page).first().focus()
  await page.keyboard.press('j')
  await expect(heading('Joao Pedro Almeida Lima')).toBeVisible()
  await expect(rows(page).nth(1)).toBeFocused()
  await page.keyboard.press('j')
  await expect(heading('Valeria Quispe Mamani')).toBeVisible()
  await page.keyboard.press('k')
  await expect(heading('Joao Pedro Almeida Lima')).toBeVisible()
  await expect(page.getByRole('img', { name: /Joao Pedro/ })).toBeVisible()

  await page.keyboard.press('+')
  await expect(page.getByRole('button', { name: 'Ajustar a la vista (0)' })).toHaveText('125%')
  await page.keyboard.press('-')
  await page.keyboard.press('-')
  await expect(page.getByRole('button', { name: 'Ajustar a la vista (0)' })).toHaveText('75%')
  await page.keyboard.press('0')
  await expect(page.getByRole('button', { name: 'Ajustar a la vista (0)' })).toHaveText('100%')
  await page.keyboard.press(']')
  await expect(page.getByRole('img', { name: /Joao Pedro/ })).toHaveCSS('transform', /matrix\(/)

  await page.keyboard.press('r')
  const reason = page.getByLabel('Mensaje que verá el estudiante')
  await expect(reason).toBeFocused()
  await page.keyboard.type('jk ar+-0[]/ listo')
  await expect(reason).toHaveValue('jk ar+-0[]/ listo')
  await expect(heading('Joao Pedro Almeida Lima')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(reason).toHaveCount(0)
  await expect(rows(page).nth(1)).toBeFocused()

  await page.keyboard.press('a')
  await expect(page.getByLabel('Fecha de vencimiento del documento')).toBeFocused()
  await decision(page).getByRole('button', { name: 'Sin vencimiento' }).click()
  await page.keyboard.press('Control+Enter')
  await expect(page.getByText('Joao Pedro Almeida Lima aprobado, sin vencimiento')).toBeVisible()
  expect(calls.some((call) => call.path.endsWith('/submissions/102/approve'))).toBe(true)

  await page.keyboard.press('/')
  const search = page.getByRole('searchbox', { name: 'Buscar por nombre o número de documento' })
  await expect(search).toBeFocused()
  await page.keyboard.type('mateo')
  await expect(rows(page)).toHaveCount(1)
  await expect(rows(page).first()).toContainText('Mateo Gutiérrez Rojas')
  await page.keyboard.press('Escape')
  await expect(search).not.toBeFocused()
})

test('moving away and straight back to a document still shows it (its first blob URL was revoked)', async ({ page }, testInfo) => {
  desktopOnly(testInfo)
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page)
  await rows(page).nth(1).click()
  await expect(page.getByRole('img', { name: /Joao Pedro/ })).toBeVisible()
  for (let turns = 0; turns < 3; turns += 1) {
    await page.keyboard.press('j')
    await page.keyboard.press('k')
  }
  await expect(page.getByRole('heading', { name: 'Joao Pedro Almeida Lima', level: 3 })).toBeVisible()
  await expect(page.getByRole('img', { name: /Joao Pedro/ })).toBeVisible()
  await expect(page.getByRole('alert').filter({ hasText: 'No se pudo cargar la vista previa' })).toHaveCount(0)
  expect(await page.getByRole('img', { name: /Joao Pedro/ }).evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
})

test('PDFs show inline from a blob URL that lives while the document is selected and is revoked when it changes', async ({ page }, testInfo) => {
  desktopOnly(testInfo)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.addInitScript(() => {
    const created: string[] = []
    const revoked: string[] = []
    const create = URL.createObjectURL.bind(URL)
    const revoke = URL.revokeObjectURL.bind(URL)
    URL.createObjectURL = (blob: Blob | MediaSource) => { const url = create(blob); created.push(url); return url }
    URL.revokeObjectURL = (url: string) => { revoked.push(url); revoke(url) }
    Object.defineProperty(navigator, 'pdfViewerEnabled', { value: true, configurable: true })
    Object.assign(window, { __blobs: { created, revoked } })
  })
  await open(page)
  const object = page.locator('object[type="application/pdf"]')
  await expect(object).toHaveAttribute('data', /^blob:/)
  const first = await object.getAttribute('data')
  const blobs = () => page.evaluate(() => (window as unknown as { __blobs: { created: string[]; revoked: string[] } }).__blobs)
  expect((await blobs()).revoked).not.toContain(first)

  await rows(page).nth(1).click()
  await expect(page.getByRole('img', { name: /Joao Pedro/ })).toBeVisible()
  await expect(object).toHaveCount(0)
  expect((await blobs()).revoked).toContain(first)
  const second = (await blobs()).created.at(-1)
  await rows(page).nth(2).click()
  await expect.poll(async () => (await blobs()).revoked).toContain(second)
})

test('a browser without an inline PDF viewer asks to open the file before approving it', async ({ page }, testInfo) => {
  desktopOnly(testInfo)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.addInitScript(() => Object.defineProperty(navigator, 'pdfViewerEnabled', { value: false, configurable: true }))
  await open(page)
  await expect(page.getByRole('status').filter({ hasText: 'Este navegador no muestra PDF aquí' })).toBeVisible()
  const approveToggle = decision(page).getByRole('button', { name: /^Aprobar/ }).first()
  await expect(approveToggle).toBeDisabled()
  const popup = page.waitForEvent('popup')
  await page.getByRole('button', { name: 'Abrir en una pestaña nueva' }).first().click()
  await popup
  await expect(approveToggle).toBeEnabled()
})

test('the other statuses: rejected shows the reason, expiring and expired approvals are flagged', async ({ page }, testInfo) => {
  desktopOnly(testInfo)
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page)
  await counter(page, /Rechazados/).click()
  await expect(rows(page)).toHaveCount(1)
  await expect(rows(page).first()).toContainText('Rechazado')
  await expect(page.getByText('Motivo enviado al estudiante')).toBeVisible()
  await expect(page.getByText('El documento está vencido.').first()).toBeVisible()
  await expect(page.getByRole('button', { name: /^Aprobar/ })).toHaveCount(0)

  await counter(page, /Por vencer/).click()
  await expect(rows(page).first()).toContainText('Isabella Cardoso Pinto')
  await expect(rows(page).first()).toContainText('Por vencer')
  await expect(rows(page).first()).toContainText('Vence en 6 días')
  await expect(page.getByText('Conviene avisar al estudiante para que suba el documento renovado.')).toBeVisible()

  await counter(page, /Vencidos/).click()
  await expect(rows(page).first()).toContainText('Carlos Eduardo Pereira')
  await expect(rows(page).first()).toContainText('Vencido')
  await expect(rows(page).first()).toContainText('Vencido hace 4 días')
  await expect(page.getByText(/ya no queda regularizado con este documento/)).toBeVisible()
  await shot(page, 'expired')
  await shot(page, 'expired', true)

  await counter(page, /Aprobados/).click()
  await expect(rows(page).first()).toContainText('Gabriel Souza Machado')
  await expect(rows(page).first()).toContainText('Aprobado')
})

test('deciding the last document in review leaves «Bandeja al día»', async ({ page }, testInfo) => {
  desktopOnly(testInfo)
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page)
  await counter(page, /Rechazados/).click()
  await counter(page, /En revisión/).click()
  for (let index = 0; index < 4; index += 1) {
    await expect(page.getByRole('img').first()).toBeVisible().catch(() => undefined)
    await decision(page).getByRole('button', { name: /^Rechazar/ }).first().click()
    await page.getByLabel('Mensaje que verá el estudiante').fill('Documento ilegible, vuelve a subirlo.')
    await page.getByRole('button', { name: /^Rechazar y siguiente/ }).click()
    await expect(rows(page)).toHaveCount(3 - index)
  }
  await expect(page.getByRole('heading', { name: 'Bandeja al día', level: 3 })).toBeVisible()
  await expect(page.getByText('Es el último documento en revisión')).toHaveCount(0)
  await expect(page.getByText('No quedan documentos en revisión. Revisaste 4 en esta sesión.')).toBeVisible()
  await shot(page, 'empty')
  await shot(page, 'empty', true)
})

test('an unreachable server shows a retryable error; a slow one shows the loading skeleton; no uploads at all says so', async ({ page }, testInfo) => {
  desktopOnly(testInfo)
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, { queueError: true })
  await expect(page.getByRole('alert').filter({ hasText: 'No se pudieron cargar los documentos subidos.' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Reintentar' })).toBeVisible()
  await shot(page, 'error')
  await shot(page, 'error', true)

  const slow = await page.context().newPage()
  await open(slow, { queueDelayMs: 1500 })
  await expect(slow.getByRole('status', { name: 'Cargando documentos' })).toBeVisible()
  await shot(slow, 'loading')
  await shot(slow, 'loading', true)
  await expect(rows(slow)).toHaveCount(4)

  const none = await page.context().newPage()
  await open(none, { empty: true })
  await expect(none.getByText('Todavía no hay documentos subidos')).toBeVisible()
  await expect(none.getByText('Los estudiantes suben su documento migratorio o su cédula desde el portal')).toBeVisible()
})

test('on a phone the queue leads to the detail and back, with the decision reachable and no horizontal scroll', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile-chromium', 'Phone layout')
  await open(page)
  await expect(rows(page)).toHaveCount(4)
  await expect(page.getByRole('region', { name: 'Comparar con el registro' })).toHaveCount(0)
  await expect(page.getByRole('note', { name: 'Atajos de teclado' })).toBeHidden()
  await shot(page, 'queue')
  await shot(page, 'queue', true)

  await expect(page.getByRole('tab', { name: 'Documentos subidos' })).toBeVisible()
  await rows(page).nth(1).click()
  await expect(page.getByRole('button', { name: 'Bandeja' })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Documentos subidos' }), 'the page header and tabs step aside for the detail').toBeHidden()
  await expect(rows(page).first()).toBeHidden()
  await expect(page.getByRole('img', { name: /Joao Pedro/ })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Joao Pedro Almeida Lima', level: 3 })).toBeFocused()
  await expect(page.getByRole('region', { name: 'Comparar con el registro' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
  await shot(page, 'detail')
  await shot(page, 'detail', true)

  await page.getByRole('button', { name: /^Aprobar/ }).first().click()
  await page.getByRole('button', { name: 'Sin vencimiento' }).click()
  await shot(page, 'approve')
  await page.getByRole('button', { name: /^Aprobar y siguiente/ }).click()
  await expect(page.getByText('Joao Pedro Almeida Lima aprobado, sin vencimiento')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Valeria Quispe Mamani', level: 3 })).toBeFocused()

  await page.getByRole('button', { name: 'Bandeja' }).click()
  await expect(rows(page)).toHaveCount(3)
  await expect(page.getByRole('tab', { name: 'Documentos subidos' })).toBeVisible()
  await expect(page.getByRole('img', { name: /Valeria/ })).toBeHidden()
})

// ai-migratory-review S1, S2, S6, S7, S8: tickets, proof expiry, reopening and settings, on desktop and phone.

const isPhone = () => test.info().project.name === 'mobile-chromium'

async function openSized(page: Page, options: Options = {}) {
  await page.setViewportSize(isPhone() ? { width: 390, height: 844 } : { width: 1440, height: 900 })
  return open(page, options)
}

const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)
const settingsButton = (page: Page) => page.getByRole('button', { name: 'Configuración de la revisión' })

test('«Con ticket» filters the documents a person must look at and the detail says why, with the data read as plain text', async ({ page }) => {
  await openSized(page)
  await expect(counter(page, /Con ticket/)).toContainText('1')
  await counter(page, /Con ticket/).click()
  await expect(rows(page)).toHaveCount(1)
  await expect(rows(page).first()).toContainText('Valeria Quispe Mamani')
  await expect(rows(page).first().getByText('Con ticket')).toBeVisible()
  await rows(page).first().click()

  const ticket = page.getByRole('region', { name: 'Necesita que lo revise una persona' })
  await expect(ticket.getByRole('list', { name: 'Motivos del ticket' }).getByRole('listitem')).toHaveText([
    'El nombre no coincide del todo con el del estudiante', 'Fecha de emisión dudosa',
  ])
  await expect(ticket).toContainText('Abierto el 09/12/2026 a las 22:00')
  const read = ticket.getByRole('group', { name: 'Datos leídos del documento' })
  await expect(read).toContainText(HOSTILE_NAME)
  await expect(read).toContainText('Registrado: Valeria Quispe Mamani')
  await expect(read).toContainText('01/12/2026')
  await expect(read).toContainText('Dudoso')
  await expect(read).toContainText('No se leyó')
  await expect(page.getByRole('img', { name: 'inyectado' })).toHaveCount(0)
  expect(await noSideScroll(page)).toBe(true)
  await ticket.scrollIntoViewIfNeeded()
  await shot(page, 'ticket')
  await shot(page, 'ticket', true)
})

test('a constancia is approved from its issue date, or from the upload date, and never without expiry', async ({ page }) => {
  const calls = await openSized(page)
  await rows(page).nth(2).click()
  await expect(page.getByRole('img', { name: /Valeria/ })).toBeVisible()
  await decision(page).getByRole('button', { name: /^Aprobar/ }).first().click()
  await expect(page.getByRole('button', { name: 'Sin vencimiento' })).toHaveCount(0)
  const approve = page.getByRole('button', { name: /^Aprobar y siguiente/ })
  await expect(approve).toBeEnabled()
  await expect(page.getByText(`Sin fecha de emisión, los 90 días cuentan desde la fecha de subida: vence el ${dmy(addDays(dayOf(40), 90))}.`)).toBeVisible()

  const issue = page.getByLabel('Fecha de emisión (opcional)')
  await issue.fill(day(1))
  await expect(page.getByRole('alert').filter({ hasText: 'La fecha de emisión no puede ser futura.' })).toBeVisible()
  await expect(approve).toBeDisabled()
  await issue.fill(day(-91))
  await expect(page.getByRole('alert').filter({ hasText: 'La constancia ya venció según la vigencia configurada' })).toBeVisible()
  await expect(approve).toBeDisabled()
  const expiry = page.getByLabel('Fecha de vencimiento del documento')
  await expiry.fill(day(20))
  await expect(page.getByText('Se usará la fecha de vencimiento que elegiste.')).toBeVisible()
  await expect(approve).toBeEnabled()
  await page.getByRole('button', { name: 'Calculado' }).click()
  await expect(expiry).toHaveValue('')
  await issue.fill(day(-10))
  await expect(page.getByText(`Vence el ${dmy(day(80))}: emisión más 90 días.`)).toBeVisible()
  await shot(page, 'constancia')
  await approve.click()

  await expect(page.getByText(`Valeria Quispe Mamani aprobado, vence ${dmy(day(80))}`)).toBeVisible()
  expect(calls.find((call) => call.path.endsWith('/submissions/103/approve'))?.body).toEqual({ expires_on: null, issued_on: day(-10) })
})

test('a decided document says who decided it and can be reopened with a reason; the server refusal is shown', async ({ page }) => {
  const calls = await openSized(page, { reopenConflicts: 1 })
  await counter(page, /Rechazados/).click()
  await rows(page).first().click()
  await expect(decision(page)).toContainText('Decidió la verificación automática.')
  await expect(decision(page).getByText('El documento está vencido.')).toHaveCSS('white-space', 'pre-line')
  await decision(page).getByRole('button', { name: 'Reabrir revisión' }).click()

  const dialog = page.getByRole('alertdialog', { name: 'Reabrir revisión' })
  await expect(dialog).toContainText('El estudiante pierde la habilitación hasta que haya una nueva decisión. Una rematrícula ya realizada no cambia.')
  const reason = dialog.getByLabel('Motivo de la reapertura')
  await expect(reason).toBeFocused()
  const confirm = dialog.getByRole('button', { name: 'Reabrir revisión' })
  await expect(confirm).toBeDisabled()
  await reason.fill('abcd')
  await expect(dialog.getByRole('alert')).toHaveText('El motivo debe tener al menos 5 caracteres.')
  await reason.fill('x'.repeat(501))
  await expect(dialog.getByRole('alert')).toHaveText('El motivo no puede superar los 500 caracteres.')
  await expect(confirm).toBeDisabled()
  await reason.fill('  El rechazo fue un error  ')
  await shot(page, 'reopen')
  await shot(page, 'reopen', true)
  await confirm.click()
  await expect(dialog.getByRole('alert')).toHaveText('El estudiante ya tiene otro documento en revisión')
  // the review shortcuts stay quiet inside the dialog
  await dialog.getByRole('button', { name: 'Cancelar' }).focus()
  await page.keyboard.press('/')
  await expect(dialog).toBeVisible()
  await expect(page.locator('input[type="search"]')).not.toBeFocused()

  await confirm.click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByText('Revisión de Sofía Mendoza Paredes reabierta')).toBeVisible()
  expect(calls.filter((call) => call.path.endsWith('/submissions/201/reopen')).map((call) => call.body)).toEqual([
    { reason: 'El rechazo fue un error' }, { reason: 'El rechazo fue un error' },
  ])
  await expect(counter(page, /Con ticket/)).toContainText('2')
  await counter(page, /Con ticket/).click()
  await rows(page).filter({ hasText: 'Sofía Mendoza Paredes' }).click()
  const ticket = page.getByRole('region', { name: 'Registro reabrió la revisión' })
  await expect(ticket).toContainText('Nota: El rechazo fue un error')
})

test('an approved document can be reopened too', async ({ page }) => {
  await openSized(page)
  await counter(page, /Aprobados/).click()
  await rows(page).first().click()
  await expect(decision(page)).toContainText('Decidió Registro (Rosa Registro).')
  await decision(page).getByRole('button', { name: 'Reabrir revisión' }).click()
  const dialog = page.getByRole('alertdialog', { name: 'Reabrir revisión' })
  await dialog.getByRole('button', { name: 'Cancelar' }).click()
  await expect(dialog).toHaveCount(0)
})

test('the settings dialog edits the validity days and the daily limit within their ranges', async ({ page }) => {
  const calls = await openSized(page)
  await settingsButton(page).click()
  const dialog = page.getByRole('dialog', { name: 'Configuración de la revisión' })
  const days = dialog.getByLabel('Días de vigencia de la constancia')
  const limit = dialog.getByLabel('Envíos por estudiante en 24 horas')
  await expect(days).toHaveValue('90')
  await expect(limit).toHaveValue('5')
  const save = dialog.getByRole('button', { name: 'Guardar' })
  await days.fill('366')
  await limit.fill('0')
  await expect(dialog.getByRole('alert')).toHaveText(['Escribe un número entero entre 1 y 365.', 'Escribe un número entero entre 1 y 20.'])
  await expect(save).toBeDisabled()
  await days.fill('30')
  await limit.fill('3')
  expect(await noSideScroll(page)).toBe(true)
  await shot(page, 'settings')
  await shot(page, 'settings', true)
  await save.click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByText('Configuración guardada')).toBeVisible()
  expect(calls.find((call) => call.method === 'PUT' && call.path.endsWith('/settings'))?.body).toEqual({ proof_validity_days: 30, daily_upload_limit: 3 })

  // the queue was read again, so the constancia is computed with the new days
  await rows(page).nth(2).click()
  await expect(page.getByRole('img', { name: /Valeria/ })).toBeVisible()
  await decision(page).getByRole('button', { name: /^Aprobar/ }).first().click()
  await expect(page.getByText(`los 30 días cuentan desde la fecha de subida: vence el ${dmy(addDays(dayOf(40), 30))}.`)).toBeVisible()
})

test('the settings dialog shows the server error and keeps what was typed', async ({ page }) => {
  await openSized(page, { settingsError: 'Los días de vigencia deben ser un número entre 1 y 365' })
  await settingsButton(page).click()
  const dialog = page.getByRole('dialog', { name: 'Configuración de la revisión' })
  await dialog.getByLabel('Días de vigencia de la constancia').fill('45')
  await dialog.getByRole('button', { name: 'Guardar' }).click()
  await expect(dialog.getByRole('alert')).toHaveText('Los días de vigencia deben ser un número entre 1 y 365')
  await expect(dialog.getByLabel('Días de vigencia de la constancia')).toHaveValue('45')
})

test('shortcuts stay quiet behind an open dialog, even after a click on its backdrop', async ({ page }, info) => {
  desktopOnly(info)
  await open(page)
  await counter(page, /Rechazados/).click()
  await decision(page).getByRole('button', { name: 'Reabrir revisión' }).click()
  await expect(page.getByRole('alertdialog', { name: 'Reabrir revisión' })).toBeVisible()
  await page.mouse.click(5, 5)
  await page.keyboard.press('/')
  await expect(page.locator('input[type="search"]').first()).not.toBeFocused()
  await expect(page.getByRole('alertdialog', { name: 'Reabrir revisión' })).toBeVisible()
})

// ── enrollment-order S1 · the national «cédula de identidad» in the same queue ──────────────────

test('the page is about identity documents and the queue filters by kind', async ({ page }, testInfo) => {
  const calls = await mockApi(page, { cedula: true })
  await page.goto('/migration-documents')
  await expect(page.getByRole('heading', { name: 'Documentos de identidad' }).first()).toBeVisible()
  if (testInfo.project.name === 'desktop-chromium') await expect(page.getByText('cédula de identidad de nacionales')).toBeVisible()
  await page.getByRole('button', { name: 'Cédulas' }).click()
  await expect.poll(() => calls.some((call) => call.path.endsWith('/review-queue') && call.search.get('kind') === 'cedula')).toBe(true)
  await page.getByRole('button', { name: 'Todos' }).click()
  await expect(page.getByRole('button', { name: 'Migratorios' })).toBeVisible()
})

test('a cédula shows its two sides side by side or one at a time and is approved without an expiry', async ({ page }) => {
  desktopOnly(test.info())
  await page.setViewportSize({ width: 1440, height: 900 })
  const calls = await mockApi(page, { cedula: true })
  await page.goto('/migration-documents')
  const viewer = page.getByRole('region', { name: 'Vista del documento', exact: true })
  await expect(viewer.getByRole('img', { name: 'Cédula de identidad de Daniela Roca Suárez (anverso)' })).toBeVisible()
  await expect(viewer.getByRole('img', { name: 'Cédula de identidad de Daniela Roca Suárez (reverso)' })).toBeVisible()
  expect(calls.some((call) => call.path.endsWith('/401/file') && call.search.get('side') === 'back')).toBe(true)
  await reviewShots(page, 'documents-cedula')
  await viewer.getByRole('button', { name: 'Ver reverso' }).click()
  await expect(viewer.getByRole('img')).toHaveCount(1)
  await expect(viewer.getByText('ci-reverso.png')).toBeVisible()
  await viewer.getByRole('button', { name: 'Ver ambos lados' }).click()
  await expect(viewer.getByRole('img')).toHaveCount(2)

  const panel = page.getByRole('complementary', { name: 'Decisión de revisión' })
  const choice = panel.getByRole('group', { name: 'Aprobar o rechazar' })
  await choice.getByRole('button', { name: /Rechazar/ }).click()
  await expect(panel.getByRole('group', { name: 'Plantillas de motivo' })).toContainText('Falta un lado')
  await choice.getByRole('button', { name: /Aprobar/ }).click()
  await expect(panel.getByRole('button', { name: 'Sin vencimiento' })).toHaveAttribute('aria-pressed', 'true')
  await expect(panel.getByText('La cédula queda aprobada para su rematrícula y sus cursos intensivos.')).toBeVisible()
  await panel.getByRole('button', { name: /Aprobar y siguiente/ }).click()
  await expect.poll(() => calls.find((call) => call.path.endsWith('/401/approve'))?.body).toEqual({ expires_on: null })
})

test('on a phone a cédula shows one side at a time', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile-chromium', 'Phone layout')
  await mockApi(page, { cedula: true })
  await page.goto('/migration-documents')
  await rows(page).first().click()
  const viewer = page.getByRole('region', { name: 'Vista del documento', exact: true })
  await expect(viewer.getByRole('img')).toHaveCount(1)
  await viewer.getByRole('button', { name: 'Ver reverso' }).click()
  await expect(viewer.getByRole('img', { name: /\(reverso\)/ })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
})

test('at 1366 px the approve bar sits below the panel content and never over it', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'a desktop width')
  await page.setViewportSize({ width: 1366, height: 768 })
  await open(page)
  await rows(page).filter({ hasText: 'Joao Pedro' }).click()
  await decision(page).getByRole('button', { name: /Aprobar/ }).first().click()
  // Stacked at this width, the bar sticks while there is more to read: at the panel's end it covers nothing.
  await expect.poll(() => decision(page).evaluate((panel) => {
    panel.scrollIntoView({ block: 'end' })
    const footer = panel.querySelector('footer')!
    const content = footer.previousElementSibling!.lastElementChild!
    return content.getBoundingClientRect().bottom - footer.getBoundingClientRect().top
  })).toBeLessThanOrEqual(1)
})
