import { expect, test, type Page, type Route } from '@playwright/test'

import { es } from '../src/i18n/student/es'
import { acceptTerms, addSides, chooseDocument, flow, submitButton } from './support/document-flow'
import { gates, listing, mocks, request, view } from './support/student-enrollment'
import { mockStudent } from './support/student-reenrollment'
import { reviewShots } from './support/shots'

// enrollment-changes C18 with C19 and C20: a paid request whose «Tarjeta vecinal» lapsed is solved from the notice.

const MESSAGE = 'La aprobación de tu documento venció. Sube tu documento de nuevo. Tu pago está seguro y tu lugar sigue reservado; no pagues nada más todavía.'
const paused = { term_ends_on: null, paused: true, term_over: false, payment_deadline: '2027-01-30', first_payment: null }

const lapsed = (turn: 'subir' | 'revision', paid: boolean) => view({
  request: request('por_pagar', { seat: paused }),
  financial_status: 'en_revision', financial_message: MESSAGE,
  gates: gates(turn === 'subir' ? 'documento' : 'revision_pago', {
    is_foreign: true, migration_regularizado: false, document_status: turn === 'subir' ? 'vencido' : 'en_revision',
    document_lapsed: turn, payment_registered: paid,
  }),
})

// Approved with one file, before two sides were asked, and already expired.
const expired = {
  id: 9, student_id: 7, alternative: 'visto_fronterizo', alternative_label: 'Tarjeta vecinal fronteriza (visto fronterizo)',
  original_name: 'visto.pdf', content_type: 'application/pdf', size_bytes: 2048, status: 'aprobado', rejection_reason: null,
  expires_on: '2026-01-01', issued_on: null, decision_source: 'staff', reviewed_at: '2025-06-01T10:00:00Z', created_at: '2025-06-01T10:00:00Z',
}

const side = (name: string) => ({ name, mimeType: 'application/pdf', buffer: Buffer.alloc(2048, 1) })
const card = (page: Page) => page.locator('.gt-due')

async function json(route: Route, body: unknown, status = 200) {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
}

async function open(page: Page, paid: boolean) {
  const portal = { view: lapsed('subir', paid), items: [expired], posts: [] as string[] }
  await mockStudent(page, Object.fromEntries(Object.entries(mocks(portal.view)).map(([path, body]) => [`/api/student-portal${path}`, body])))
  await page.route((url) => url.pathname === '/api/student-portal/reenrollment', (route) => json(route, portal.view))
  await page.route((url) => url.pathname === '/api/student-portal/migration-documents',
    (route) => json(route, { applies: true, regularizado: false, missing: ['visto_fronterizo'], expired: [] }))
  await page.route((url) => url.pathname === '/api/student-portal/migration-submissions', async (route) => {
    if (route.request().method() !== 'POST') {
      await json(route, listing('migratorio', portal.items))
      return
    }
    portal.posts.push(route.request().postDataBuffer()?.toString('latin1') ?? '')
    const sent = { ...expired, id: 10, status: 'en_revision', expires_on: null, decision_source: null, reviewed_at: null, created_at: '2026-12-28T10:00:00Z' }
    portal.items = [sent, expired]
    portal.view = lapsed('revision', paid)
    await json(route, sent, 201)
  })
  return portal
}

test('the notice opens the page whose payment card opens the upload of both sides', async ({ page }) => {
  const portal = await open(page, true)
  const notice = {
    id: 5, notification_type: 'reenrollment_document_lapsed', title: 'Tu documento venció', message: 'Sube tu documento de nuevo.',
    url: '/estudiante/rematricula', is_read: false, created_at: '2026-12-28T12:00:00',
  }
  await page.route((url) => url.pathname === '/api/student-portal/notifications', (route) => json(route, [notice]))
  await page.goto('/estudiante/notificaciones')
  await page.getByText(notice.title).click()
  await expect(page).toHaveURL(/\/estudiante\/rematricula$/)

  await expect(card(page).getByRole('heading', { name: es['due.uploadTitle'] })).toBeVisible()
  await expect(card(page)).toContainText(MESSAGE)
  await expect(card(page)).not.toContainText(es['due.hold'])
  await expect(card(page)).not.toContainText(es['due.paused'])
  await reviewShots(page, 'lapsed-paid', { fullPage: true })

  await card(page).getByRole('button', { name: es['cta.upload'] }).click()
  await chooseDocument(page, es['mig.alt.visto_fronterizo.title'])
  await addSides(page, side('anverso.pdf'), side('reverso.pdf'))
  await acceptTerms(page)
  await submitButton(page).click()

  await expect(flow(page)).toHaveCount(0)
  await expect(card(page).getByRole('heading', { name: es['due.documentReviewTitle'] })).toBeVisible()
  await expect(card(page).getByRole('button', { name: es['cta.upload'] })).toHaveCount(0)
  expect(portal.posts).toHaveLength(1)
  expect(portal.posts[0]).toContain('filename="anverso.pdf"')
  expect(portal.posts[0]).toContain('name="file_back"; filename="reverso.pdf"')
})

test('with something still owed the card keeps «No pagues todavía» and still opens the upload', async ({ page }) => {
  await open(page, false)
  await page.goto('/estudiante/rematricula')
  await expect(card(page).getByRole('heading', { name: es['due.hold'] })).toBeVisible()
  await expect(card(page)).toContainText('Sube tu documento de nuevo')
  await reviewShots(page, 'lapsed-owing', { fullPage: true })
  await card(page).getByRole('button', { name: es['cta.upload'] }).click()
  await expect(flow(page)).toBeVisible()
})

test('Home sends the student to the upload and never says to hold a payment already made', async ({ page }) => {
  await open(page, true)
  await page.goto('/estudiante')
  await expect(page.locator('.sph-hero-copy')).toContainText('Sube tu documento de nuevo')
  await expect(page.locator('.sph-hero-copy').getByRole('link', { name: es['cta.upload'] })).toBeVisible()
  await expect(page.locator('.sph-poster')).toContainText(es['due.uploadTitle'])
  await expect(page.locator('main')).not.toContainText(es['due.hold'])
  await reviewShots(page, 'lapsed-home', { fullPage: true })
})
