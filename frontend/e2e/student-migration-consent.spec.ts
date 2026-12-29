import { expect, test, type Page, type Route } from '@playwright/test'

import { es } from '../src/i18n/student/es'
import { ptBR } from '../src/i18n/student/pt-BR'
import { MIGRATORY, acceptTerms, addSides, chooseDocument, fileInput, flow, nextButton, openFlow, submitButton } from './support/document-flow'
import { firstPayment, mockStudent, reenrollment, request } from './support/student-reenrollment'

// ai-migratory-review S8, S9, S10: consent, upload limit, expired approval and a decision that arrives by itself.

const SUBMISSIONS = '/api/student-portal/migration-submissions'
/** Not the current version on purpose: the form must send back whatever the listing says. */
const CONSENT_VERSION = '2099-07'
const foreignGates = (over: Record<string, unknown>) => ({ is_foreign: true, migration_regularizado: false, can_edit: true, can_cancel: true, ...over })
const PENDING_GATES = { ...reenrollment, gates: foreignGates({ document_status: 'sin_documento', step: 'documento', can_edit: false }) }
// A saved choice of a foreign student: the payment waits for the document (S14, S16).
const waitingChoice = (termEndsOn: string | null) => request({
  status: 'por_pagar', locked: false, seat: { term_ends_on: termEndsOn, paused: termEndsOn === null, payment_deadline: '2027-01-30', first_payment: firstPayment },
})
const IN_REVIEW = { ...reenrollment, request: waitingChoice(null), gates: foreignGates({ document_status: 'en_revision', step: 'documento' }) }
const APPROVED = { ...reenrollment, request: waitingChoice('2027-01-15'), gates: foreignGates({ document_status: 'aprobado', step: 'pago', migration_regularizado: true }) }
const visaPdf = { name: 'visto.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(2048, 1) }

const SHEET = es['mig.alt.constancia_tramite.title']

const submission = (over: Record<string, unknown> = {}) => ({
  id: 9, student_id: 7, alternative: 'visto_fronterizo', alternative_label: 'Tarjeta vecinal fronteriza (visto fronterizo)',
  original_name: 'visto.pdf', content_type: 'application/pdf', size_bytes: 2048, status: 'en_revision', rejection_reason: null,
  expires_on: null, issued_on: null, decision_source: null, reviewed_at: null, created_at: '2026-12-11T10:00:00Z', ...over,
})

interface Portal {
  items: ReturnType<typeof submission>[]
  view: Record<string, unknown>
  gets: number
  posts: string[]
}

async function json(route: Route, status: number, body: unknown) {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
}

/** A foreign student whose documents and gates the test changes as it goes. */
async function openPortal(page: Page, options: { items?: ReturnType<typeof submission>[]; view?: Record<string, unknown>; path?: string; post?: (route: Route, portal: Portal) => Promise<void> } = {}) {
  const portal: Portal = { items: options.items ?? [], view: options.view ?? PENDING_GATES, gets: 0, posts: [] }
  await mockStudent(page, {
    '/api/student-portal/schedule': { status: { code: 'ok', message: null }, effective_from: null, entries: [], unscheduled: [] },
    '/api/student-portal/history': { history: [] },
    '/api/student-portal/migration-documents': { applies: true, regularizado: false, missing: ['visto_fronterizo'], expired: [] },
  })
  await page.route((url) => url.pathname === '/api/student-portal/reenrollment', (route) => json(route, 200, portal.view))
  await page.route((url) => url.pathname === SUBMISSIONS, async (route) => {
    if (route.request().method() !== 'POST') {
      portal.gets += 1
      await json(route, 200, { alternatives: MIGRATORY, max_bytes: 10485760, consent_version: CONSENT_VERSION, items: portal.items })
      return
    }
    portal.posts.push(route.request().postDataBuffer()?.toString('latin1') ?? '')
    if (options.post) await options.post(route, portal)
    else {
      portal.items = [submission(), ...portal.items]
      await json(route, 201, portal.items[0])
    }
  })
  await page.goto(options.path ?? '/estudiante/rematricula')
  return portal
}

const consentBox = (page: Page) => page.getByRole('checkbox', { name: es['msc.consent'] })
const declarationBox = (page: Page) => page.getByRole('checkbox', { name: es['msc.declare'] })
/** Opens the guided upload and gives the one-file document: it stops at the text to read. */
async function chooseDocumentAndFile(page: Page) {
  await openFlow(page)
  await chooseDocument(page, SHEET)
  await addSides(page, visaPdf)
}
const fitsWidth = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

test('each act has its own screen and box, both unchecked, and the upload sends the version of the listing', async ({ page }) => {
  const portal = await openPortal(page)
  await chooseDocumentAndFile(page)
  await nextButton(page, es['docflow.read.next']).click()
  const consentNext = nextButton(page, es['docflow.consent.next'])
  await expect(consentBox(page)).not.toBeChecked()
  await expect(declarationBox(page)).toHaveCount(0)
  await expect(consentNext).toBeDisabled()
  await expect(consentNext).toHaveAccessibleDescription(es['msc.acceptConsent'])
  await consentBox(page).focus()
  await page.keyboard.press('Space')
  await expect(consentBox(page)).toBeChecked()
  await consentNext.click()

  const declarationNext = nextButton(page, es['docflow.declaration.next'])
  await expect(consentBox(page)).toHaveCount(0)
  await expect(declarationBox(page)).not.toBeChecked()
  await expect(declarationNext).toBeDisabled()
  await expect(declarationNext).toHaveAccessibleDescription(es['msc.acceptDeclaration'])
  await declarationBox(page).focus()
  await page.keyboard.press('Space')
  await declarationNext.click()
  expect(portal.posts).toHaveLength(0)
  await submitButton(page).click()
  await expect(page.getByText(es['msc.received'])).toBeVisible()
  expect(portal.posts).toHaveLength(1)
  expect(portal.posts[0]).toContain(`name="consent_version"\r\n\r\n${CONSENT_VERSION}\r\n`)
  expect(await fitsWidth(page)).toBe(true)
})

test('the full text is read in its order before accepting, and can be read again from each act', async ({ page }) => {
  await openPortal(page)
  await chooseDocumentAndFile(page)
  const parts = flow(page).locator('.df-part')
  const expected = (['msc.terms.liability', 'msc.terms.outcome', 'msc.terms.law', 'msc.terms.data'] as const).map((key) => es[key].replaceAll('**', ''))
  await expect(parts).toHaveCount(4)
  for (const [index, text] of expected.entries()) {
    const read = await parts.nth(index).locator('div').innerText()
    expect(read.replace(/\s+/g, ' ')).toBe(text)
  }
  await nextButton(page, es['docflow.read.next']).click()
  await nextButton(page, es['msc.terms.open']).click()
  await expect(parts).toHaveCount(4)
  expect(await fitsWidth(page)).toBe(true)
})

test('the consent is written in Portuguese too', async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem('sipad.student.lang', 'pt-BR'))
  await openPortal(page)
  await openFlow(page)
  await flow(page).getByRole('radio', { name: ptBR['mig.alt.constancia_tramite.title'] }).check()
  await nextButton(page, ptBR['docflow.continue']).click()
  await fileInput(page).setInputFiles(visaPdf)
  await nextButton(page, ptBR['docflow.continue']).click()
  await nextButton(page, ptBR['docflow.read.next']).click()
  await expect(page.getByRole('checkbox', { name: ptBR['msc.consent'] })).not.toBeChecked()
  await page.getByRole('checkbox', { name: ptBR['msc.consent'] }).check()
  await nextButton(page, ptBR['docflow.consent.next']).click()
  await expect(page.getByRole('checkbox', { name: ptBR['msc.declare'] })).not.toBeChecked()
})

for (const path of ['/estudiante', '/estudiante/rematricula']) {
  test(`an expired approval says so with its date and lets the student upload again on ${path}`, async ({ page }) => {
    const portal = await openPortal(page, { path, items: [submission({ status: 'aprobado', expires_on: '2020-03-05', decision_source: 'registro' })] })
    await expect(page.locator('.gt-tl-item')).toBeVisible()
    await expect(page.getByText(es['msc.approved'])).toHaveCount(0)
    await expect(page.locator('.gt-tl-text')).toHaveText(es['mig.status.expired'].replace('{date}', '05/03/2020'))
    await expect(page.locator('.gt-tl-title')).toContainText(es['mig.badge.vencido'])
    await chooseDocumentAndFile(page)
    await acceptTerms(page)
    await submitButton(page).click()
    await expect(page.getByText(es['msc.received'])).toBeVisible()
    expect(portal.posts).toHaveLength(1)
    expect(await fitsWidth(page)).toBe(true)
  })
}

test('the upload limit shows the server message and keeps the chosen file', async ({ page }) => {
  const limit = 'Alcanzaste el máximo de 5 envíos en 24 horas. Vuelve a intentarlo más tarde.'
  const portal = await openPortal(page, { post: (route) => json(route, 429, { detail: limit }) })
  await chooseDocumentAndFile(page)
  await acceptTerms(page)
  await submitButton(page).click()

  await expect(flow(page).locator('.df-err')).toContainText(limit)
  await expect(nextButton(page, es['docflow.retry'])).toBeEnabled()
  await expect(flow(page).locator('.df-chip')).toContainText(es['docflow.ready'])
  expect(await fitsWidth(page)).toBe(true)

  await flow(page).getByRole('button', { name: new RegExp(`^${es['docflow.see']}\\s*: ${es['docflow.step.consent']}`) }).click()
  await consentBox(page).uncheck()
  await page.goBack()
  await expect(nextButton(page, es['docflow.retry'])).toBeDisabled()
  expect(portal.posts, 'no retry without consent').toHaveLength(1)
})

test('an approval that arrives while the student waits unlocks the next step without reloading', async ({ page }) => {
  await page.clock.install()
  const portal = await openPortal(page, { items: [submission()], view: IN_REVIEW })
  await expect(page.getByText(es['msc.wait'])).toBeVisible()
  const due = page.locator('.gt-due')
  await expect(due).toContainText(es['due.hold'])
  await expect(due.getByRole('link', { name: new RegExp(es['paycard.goPay']) })).toHaveCount(0)

  const before = portal.gets
  portal.items = [submission({ status: 'aprobado', decision_source: 'registro' })]
  portal.view = APPROVED
  await page.clock.fastForward(61_000)
  await expect(due.getByRole('heading', { name: es['due.title'] })).toBeVisible()
  await expect(due.getByRole('link', { name: new RegExp(es['paycard.goPay']) })).toBeVisible()
  expect(portal.gets).toBe(before + 1)

  await page.clock.fastForward(61_000)
  await page.waitForTimeout(200)
  expect(portal.gets, 'polling stops once decided').toBe(before + 1)
})

test('a rejection that arrives shows its lines and asks for the consent again; a hidden tab does not poll', async ({ page }) => {
  await page.clock.install()
  const portal = await openPortal(page)
  await chooseDocumentAndFile(page)
  await acceptTerms(page)
  await submitButton(page).click()
  await expect(page.getByText(es['msc.received'])).toBeVisible()
  await expect.poll(() => portal.gets).toBeGreaterThan(1)

  const setVisibility = (state: string) => page.evaluate((value) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value })
    window.dispatchEvent(new Event('visibilitychange'))
  }, state)
  await setVisibility('hidden')
  const hidden = portal.gets
  await page.clock.fastForward(61_000)
  await page.waitForTimeout(200)
  expect(portal.gets).toBe(hidden)

  portal.items = [submission({ status: 'rechazado', rejection_reason: 'La imagen se ve borrosa.\nEl documento está vencido.', decision_source: 'registro' })]
  await setVisibility('visible')
  await page.clock.fastForward(61_000)
  const reason = page.locator('.gt-tl-text')
  await expect(reason).toContainText('El documento está vencido.')
  await expect(page.getByRole('link', { name: es['help.link'] })).toHaveAttribute('href', '/estudiante/ayuda?nueva=documents')
  expect(await reason.innerText()).toContain('borrosa.\nEl documento')
  await expect(page.getByText(es['msc.received'])).toHaveCount(0)
  await chooseDocumentAndFile(page)
  await nextButton(page, es['docflow.read.next']).click()
  await expect(consentBox(page)).not.toBeChecked()
  await expect(nextButton(page, es['docflow.consent.next'])).toBeDisabled()
})
