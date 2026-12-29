import { expect, test, type Page } from '@playwright/test'

import { es } from '../src/i18n/student/es'
import type { ToPayLine } from '../src/lib/studentReenrollmentTypes'
import { ptBR } from '../src/i18n/student/pt-BR'
import {
  annulledNotice, blockedNotice, choiceLines, documentInReview, firstPayment, intensive, listing, mocks, partlyPaid, plans, releasedNotification, request, states, toPay, view, gates, window as openWindow,
} from './support/student-enrollment'
import { reviewShots } from './support/shots'
import { acceptTerms, addSides, fileInput, flow, nextButton, openFlow, submitButton } from './support/document-flow'

// enrollment-order S1, S9, S12, S14-S17, S20, S22: every step and state of the student screens with the mocked API.

interface Portal {
  data: Record<string, unknown>
  gets: Record<string, number>
  posts: { path: string; body: string }[]
}

async function open(page: Page, path: string, data: Record<string, unknown>, posted: Record<string, { status?: number; body: unknown }> = {}) {
  const portal: Portal = { data, gets: {}, posts: [] }
  await page.addInitScript(() => window.localStorage.setItem('student_token', 'e2e-student-token'))
  await page.route((url) => url.pathname.startsWith('/api/'), async (route) => {
    const key = new URL(route.request().url()).pathname.replace('/api/student-portal', '')
    if (route.request().method() === 'POST') {
      portal.posts.push({ path: key, body: route.request().postDataBuffer()?.toString('latin1') ?? '' })
      const answer = posted[key] ?? { body: {} }
      await route.fulfill({ status: answer.status ?? 200, contentType: 'application/json', body: JSON.stringify(answer.body) })
      return
    }
    portal.gets[key] = (portal.gets[key] ?? 0) + 1
    const found = key in portal.data
    await route.fulfill({ status: found ? 200 : 404, contentType: 'application/json', body: JSON.stringify(found ? portal.data[key] : { detail: `Unmocked ${key}` }) })
  })
  await page.goto(path)
  return portal
}

const openState = (page: Page, state: unknown, overrides: Record<string, unknown> = {}, posted = {}) => (
  open(page, '/estudiante/rematricula', mocks(state, overrides), posted)
)
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)
const tracker = (page: Page) => page.getByRole('list', { name: es['tracker.label'] })
const stepOf = (page: Page, index: number) => tracker(page).locator('.gt-step').nth(index)
const due = (page: Page) => page.locator('.gt-due')
const payLink = (page: Page) => due(page).getByRole('link', { name: new RegExp(es['paycard.goPay']) })
const picture = (name: string) => ({ name, mimeType: 'image/jpeg', buffer: Buffer.alloc(2048, 1) })

test('S1 a national uploads the cédula: two labelled sides, each with its own state, sent together', async ({ page }) => {
  const portal = await openState(page, states.documento, { '/migration-submissions': listing('cedula') }, {
    '/migration-submissions': { status: 201, body: { id: 9, status: 'en_revision' } },
  })
  await expect(stepOf(page, 0)).toHaveAttribute('aria-current', 'step')
  await openFlow(page)
  const strip = flow(page).locator('.df-chip')
  await expect(strip).toHaveCount(2)
  await expect(strip.first()).toContainText(es['doc.front'])
  await expect(strip.nth(1)).toContainText(es['doc.back'])
  await expect(flow(page)).toContainText('Paso 1 de 6')

  await fileInput(page).setInputFiles(picture('anverso.jpg'))
  await expect(strip.first()).toContainText(es['docflow.ready'])
  await expect(strip.nth(1)).toContainText(es['docflow.missing'])
  await nextButton(page, es['docflow.next.back']).click()
  // A wrong file says why on its own side only.
  await fileInput(page).setInputFiles({ name: 'nota.txt', mimeType: 'text/plain', buffer: Buffer.from('x') })
  await expect(flow(page).locator('.df-err')).toContainText(es['mig.file.type'])
  await expect(strip.nth(1)).toContainText(es['docflow.invalid'])
  await expect(strip.first()).toContainText(es['docflow.ready'])
  await fileInput(page).setInputFiles(picture('reverso.jpg'))
  await expect(flow(page).locator('.df-err')).toHaveCount(0)
  await nextButton(page, es['docflow.continue']).click()

  await acceptTerms(page, 'ced.consent')
  await submitButton(page).click()
  await expect(page.getByText(es['ced.receivedText'])).toBeVisible()
  await expect(flow(page)).toHaveCount(0)
  expect(portal.posts).toHaveLength(1)
  const body = portal.posts[0].body
  for (const part of ['name="file"; filename="anverso.jpg"', 'name="file_back"; filename="reverso.jpg"', 'name="alternative"\r\n\r\ncedula_identidad', 'name="consent_version"\r\n\r\ncedula-2099']) {
    expect(body).toContain(part)
  }
  expect(await fits(page)).toBe(true)
})

test('S1 a refusal that names a side shows on that side', async ({ page }) => {
  await openState(page, states.documento, { '/migration-submissions': listing('cedula') }, {
    '/migration-submissions': { status: 422, body: { detail: 'Reverso: El archivo está vacío' } },
  })
  await openFlow(page)
  await addSides(page, picture('anverso.jpg'), picture('reverso.jpg'))
  await acceptTerms(page, 'ced.consent')
  await submitButton(page).click()
  await expect(flow(page).locator('.df-err')).toContainText('Reverso: El archivo está vacío')
  await expect(flow(page).locator('.df-chip').nth(1)).toContainText(es['docflow.invalid'])
  await flow(page).locator('.df-chip').nth(1).click()
  await expect(flow(page).locator('.df-err')).toContainText('Reverso: El archivo está vacío')
  await flow(page).locator('.df-chip').first().click()
  await expect(flow(page).locator('.df-err')).toHaveCount(0)
})

test('S1 on a touch screen each side also offers the camera; with a mouse it does not', async ({ page }, testInfo) => {
  await openState(page, states.documento, { '/migration-submissions': listing('cedula') })
  await openFlow(page)
  const camera = flow(page).locator('.df-foot input[capture="environment"]')
  if (testInfo.project.name === 'mobile-chromium') {
    await expect(camera).toHaveCount(1)
    await camera.setInputFiles(picture('foto.jpg'))
    await expect(flow(page).locator('.df-fname')).toHaveText('foto.jpg')
    await expect(camera).toHaveCount(0)
  } else {
    await expect(camera).toHaveCount(0)
    await expect(fileInput(page)).toHaveCount(1)
  }
})

test('S14/S15 the choice opens with the document in review and says when the seat term starts for a foreign student', async ({ page }) => {
  const inReview = view({ gates: gates('eleccion', { is_foreign: true, document_status: 'en_revision' }) })
  await openState(page, inReview, { '/migration-submissions': listing('migratorio') })
  await expect(stepOf(page, 0)).toContainText(es['enab.mig.review'])
  await expect(stepOf(page, 1)).toHaveAttribute('aria-current', 'step')
  await expect(page.locator('.rm-first')).toContainText(es['first.paused'])
  await page.getByRole('radio', { name: /M-01/ }).check()
  await page.locator('.rm-sbar').getByRole('button', { name: es['confirm.choose'] }).click()
  await expect(page.getByRole('alertdialog')).toContainText(es['confirm.choosePaused'])
})

test('S15/S16 confirming the choice leads to «Por pagar» with amount, last day, lines and the payment portal', async ({ page }) => {
  const portal = await openState(page, states.eleccion, {}, { '/reenrollment/request': { body: request('por_pagar') } })
  await page.getByRole('radio', { name: /M-01/ }).check()
  await page.locator('.rm-sbar').getByRole('button', { name: es['confirm.choose'] }).click()
  const dialog = page.getByRole('alertdialog')
  for (const text of ['Plan de pagos', 'Cuota 1 del plan Sin beca', 'Cuota 1 de materias reprobadas', 'Carnet universitario', '2.140 Bs']) await expect(dialog).toContainText(text)
  portal.data['/reenrollment'] = states.porPagar
  await dialog.getByRole('button', { name: es['confirm.choose'] }).click()

  await expect(due(page)).toContainText(es['sent.chosen.title'])
  await expect(due(page).getByRole('heading', { name: es['due.title'] })).toBeVisible()
  await expect(due(page).locator('.gt-due-amount')).toContainText('2.140 Bs')
  await expect(due(page).getByRole('list', { name: es['due.pendingLines'] })).toBeVisible()
  await expect(due(page)).toContainText('Último día para pagar: 15/01/2027')
  await expect(due(page).locator('.gt-due-lines li')).toHaveCount(3)
  await expect(payLink(page)).toHaveAttribute('href', 'https://pagos.upds.edu.bo/')
  await expect(stepOf(page, 2)).toHaveAttribute('aria-current', 'step')
  await expect(stepOf(page, 2)).toContainText('Paga 2.140 Bs hasta el 15/01/2027 inclusive.')
  expect(await fits(page)).toBe(true)
})

test('S15 a waiting choice can be changed and cancelled while the server allows it', async ({ page }) => {
  const portal = await openState(page, states.porPagar, {}, { '/reenrollment/request': { body: request('por_pagar') } })
  await expect(page.getByRole('main').getByRole('radio')).toHaveCount(0)
  const change = due(page).getByRole('button', { name: es['due.change'] })
  await expect(change).toHaveAttribute('aria-expanded', 'false')
  await change.click()
  await expect(page.getByRole('radio', { name: /M-01/ })).toBeChecked()
  await expect(page.getByRole('checkbox', { name: /Lingüística/ })).toBeChecked()
  await page.getByRole('radio', { name: /T-01/ }).check()
  await page.locator('.rm-sbar').getByRole('button', { name: es['confirm.save'] }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: es['confirm.save'] }).click()
  await expect.poll(() => portal.posts.length).toBe(1)
  expect(portal.posts[0].body).toContain('"main_group_id":21')
  await expect(page.getByRole('main').getByRole('radio')).toHaveCount(0)

  await due(page).getByRole('button', { name: es['rm.cancelButton'] }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: es['rm.cancelButton'] }).click()
  await expect.poll(() => portal.posts.at(-1)?.path).toBe('/reenrollment/request/cancel')
})

test('S16 in review the student is told not to pay yet, with no payment link', async ({ page }) => {
  await openState(page, states.revision)
  await expect(due(page).getByRole('heading', { name: es['due.hold'] })).toBeVisible()
  await expect(due(page)).toContainText('Registro está revisando tu situación de pagos')
  await expect(payLink(page)).toHaveCount(0)
})

test('S16 a foreign student with the document in review must not pay yet', async ({ page }) => {
  await openState(page, states.enPausa, { '/migration-submissions': listing('migratorio') })
  await expect(due(page).getByRole('heading', { name: es['due.hold'] })).toBeVisible()
  await expect(due(page)).toContainText(documentInReview)
  await expect(due(page)).toContainText(es['due.paused'])
  await expect(due(page)).not.toContainText(/falta pagar|\bBs\b|situación de pagos/i)
  await expect(payLink(page)).toHaveCount(0)
})

test('S17 with the window closed a waiting choice says until when it can still pay', async ({ page }) => {
  await openState(page, states.cerradaPorPagar)
  await expect(due(page)).toContainText('La rematrícula ya cerró, pero puedes pagar hasta el 15/01/2027 inclusive.')
  await expect(payLink(page)).toBeVisible()
  await expect(due(page).getByRole('button')).toHaveCount(0)
})

test('S15 a registered payment freezes the choice', async ({ page }) => {
  await openState(page, states.pagoRegistrado)
  await expect(due(page).getByRole('heading', { name: es['due.paidTitle'] })).toBeVisible()
  await expect(due(page)).toContainText(es['due.validating'])
  await expect(due(page)).toContainText(es['due.locked'])
  await expect(due(page).getByRole('button')).toHaveCount(0)
})

test('S16 a released seat is said plainly and the student can choose again', async ({ page }) => {
  await openState(page, states.liberado)
  const panel = page.getByRole('status', { name: es['next.label'] })
  await expect(panel).toContainText(es['next.released.title'])
  await expect(panel).toContainText('Se liberó tu lugar en el grupo M-01')
  await expect(page.getByRole('radio', { name: /M-01/ })).toBeEnabled()
})

test('S19 the request is sent by itself once the payment is validated, asking each minute only with the tab visible', async ({ page }) => {
  await page.clock.install()
  const portal = await openState(page, states.porPagar)
  await expect(due(page)).toBeVisible()
  const gets = () => portal.gets['/reenrollment']
  const setVisibility = (state: string) => page.evaluate((value) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value })
    window.dispatchEvent(new Event('visibilitychange'))
  }, state)

  await setVisibility('hidden')
  const hidden = gets()
  await page.clock.fastForward(125_000)
  await page.waitForTimeout(200)
  expect(gets()).toBe(hidden)

  portal.data['/reenrollment'] = states.enviada
  await setVisibility('visible')
  await page.clock.fastForward(61_000)
  await expect(due(page)).toHaveCount(0)
  await expect(page.getByRole('status', { name: es['next.label'] })).toContainText(es['next.review.title'])
  await expect(page.getByRole('main').getByRole('radio')).toHaveCount(0)
  await expect(page.locator('.rm-lock')).toBeVisible()
  await expect(stepOf(page, 3)).toContainText(es['enab.req.sent'])

  const sent = gets()
  await page.clock.fastForward(125_000)
  await page.waitForTimeout(200)
  expect(gets(), 'nothing external left to wait for').toBe(sent)
})

test('S20 «Cambio de materias» reopens the choice', async ({ page }) => {
  await openState(page, states.cambioMaterias)
  const alert = page.getByRole('alert', { name: es['next.label'] })
  await expect(alert).toContainText('Registro observó tu solicitud: Cambio de materias.')
  await expect(alert).toContainText('Te falta incluir Lingüística.')
  await expect(stepOf(page, 1)).toHaveAttribute('aria-current', 'step')
  await expect(page.getByRole('radio', { name: /M-01/ })).toBeChecked()
  await expect(page.locator('.rm-sbar').getByRole('button', { name: es['confirm.save'] })).toBeEnabled()
})

test('S14 a closed window without a choice offers none, and the document can still be uploaded for the courses', async ({ page }) => {
  await openState(page, view({ window: { ...openWindow, is_open: false }, gates: gates('cerrada', { document_status: 'sin_documento', can_edit: false }) }))
  await expect(page.getByRole('status', { name: es['next.label'] })).toContainText(es['next.closed.title'])
  await expect(page.getByRole('main').getByRole('radio')).toHaveCount(0)
  await expect(page.locator('#documento .gt-start')).toBeVisible()
})

test('statuses and steps this version does not know never break the pages', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const unknown = view({ request: request('algo_nuevo'), gates: gates('algo_nuevo', { document_status: 'algo_nuevo' }) })
  const courses = intensive()
  courses.enrollments[0].enrollment.status = 'algo_nuevo'
  const data = mocks(unknown, { '/intensive-courses': courses })
  await open(page, '/estudiante/rematricula', data)
  await expect(tracker(page).locator('.gt-step')).toHaveCount(4)
  for (const path of ['/estudiante', '/estudiante/intensivos']) {
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  }
  await expect(page.locator('li.ci-ticket')).toContainText(es['request.unknown'])
  expect(errors).toEqual([])
})

test('S14/S16 Home follows the same step, with the four steps on the poster', async ({ page }) => {
  const portal = await open(page, '/estudiante', mocks(states.porPagar))
  const poster = page.getByRole('list', { name: es['stepper.label'] })
  await expect(poster.locator('.sp-step')).toHaveCount(4)
  await expect(poster.locator('.sp-step[data-state="current"]')).toContainText(es['enab.payment'])
  const hero = page.locator('.sph-hero-copy')
  await expect(hero).toContainText('Paga 2.140 Bs')
  await expect(hero.getByRole('link', { name: es['cta.pay'] })).toBeVisible()
  await expect(page.locator('.sph-intensive-due')).toContainText('Paga 1.650 Bs del curso Anatomía Humana I hasta el 13/01/2099')

  portal.data['/reenrollment'] = states.documento
  await page.reload()
  await expect(poster.locator('.sp-step[data-state="current"]')).toContainText(es['enab.document'])
  await expect(hero.getByRole('link', { name: es['cta.upload'] })).toBeVisible()
  await expect(page.locator('.gt-start')).toBeVisible()
})

test('S9/S12 without a document the courses ask for it, with a link to the upload', async ({ page }) => {
  await open(page, '/estudiante/intensivos', mocks(states.documento, { '/intensive-courses': intensive('sin_documento') }))
  const offered = page.locator('section[aria-labelledby="cc-available-title"] li.cc-card')
  await expect(offered.first()).toContainText('Faltan 3 inscritos para abrir el curso')
  await expect(offered.nth(1)).toContainText(es['cc.covered'])
  await expect(offered.first().getByRole('button', { name: es['courses.enroll'] })).toBeDisabled()
  await expect(page.locator('li.ci-ticket')).toContainText(es['ci.pay.holdUpload'])
  await page.locator('li.ci-ticket').getByRole('link', { name: es['ci.pay.uploadDocument'] }).click()
  await expect(page).toHaveURL(/\/estudiante\/rematricula#documento$/)
  await expect(page.locator('#documento .gt-start')).toBeInViewport()
})

test('a notice of the new flow has its icon and opens its page', async ({ page }) => {
  await open(page, '/estudiante/notificaciones', mocks(states.liberado, { '/notifications': [releasedNotification] }))
  const row = page.locator('.spn-item').first()
  await expect(row.locator('.spn-chip svg.lucide-calendar-x')).toBeVisible()
  await row.getByRole('link').click()
  await expect(page).toHaveURL(/\/estudiante\/rematricula$/)
})

for (const size of [{ width: 320, height: 640 }, { width: 390, height: 844 }]) {
  for (const [name, state] of Object.entries(states)) {
    test(`S22 ${name} does not overflow at ${size.width}px, in Portuguese and dark`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== 'mobile-chromium', 'Phone layout')
      await page.setViewportSize(size)
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.addInitScript(() => window.localStorage.setItem('sipad.student.lang', 'pt-BR'))
      await openState(page, state)
      await expect(tracker(page).or(page.getByRole('list', { name: ptBR['tracker.label'] }))).toBeVisible()
      expect(await fits(page)).toBe(true)
    })
  }
}

test('S25 a sent request offers no cancel button', async ({ page }) => {
  await openState(page, states.enviada)
  await expect(tracker(page)).toBeVisible()
  await expect(page.getByRole('button', { name: es['rm.cancelButton'] })).toHaveCount(0)
})

test('S25 a request Registro annulled says so and who to ask; unpaid, it can be chosen again', async ({ page }) => {
  await openState(page, states.anulada)
  const status = page.getByRole('status', { name: es['next.label'] })
  await expect(status).toContainText(es['next.annulled.title'])
  await expect(status).toContainText(annulledNotice)
  await expect(page.getByRole('radio', { name: /M-01/ })).toBeVisible()
  expect(await fits(page)).toBe(true)
})

test('S25 a student blocked after an annulment is offered no choice on either page', async ({ page }) => {
  await openState(page, states.bloqueada)
  await expect(page.getByRole('status', { name: es['next.label'] })).toContainText(blockedNotice)
  await expect(page.getByRole('main').getByRole('radio')).toHaveCount(0)
  await expect(stepOf(page, 1)).toContainText(es['enab.choice.annulled'])
  await reviewShots(page, 'student-blocked', { fullPage: true })

  await page.goto('/estudiante')
  await expect(page.getByRole('main')).toContainText(blockedNotice)
  await expect(page.getByRole('link', { name: es['cta.choose'] })).toHaveCount(0)
  await expect(page.getByText(es['home.cancelled.open'])).toHaveCount(0)
  await expect(page.getByText(es['career.editBefore'])).toHaveCount(0)
  expect(await fits(page)).toBe(true)
})

for (const [name, state] of [['cancelled by the student', states.cancelada], ['released for lack of payment', states.liberado]] as const) {
  test(`S25 Home still offers choosing after a request ${name}`, async ({ page }) => {
    await open(page, '/estudiante', mocks(state))
    await expect(page.getByRole('link', { name: es['cta.choose'] })).toBeVisible()
  })
}

test('S29 a part payment says what is missing, until when and what is already paid, on Rematrícula and Home', async ({ page }) => {
  await openState(page, states.parcial)
  await expect(due(page).getByRole('heading', { name: es['due.partTitle'] })).toBeVisible()
  await expect(due(page).locator('.gt-due-amount')).toContainText('400 Bs')
  await expect(due(page)).toContainText('Último día para pagar: 15/01/2027')
  const pending = due(page).getByRole('list', { name: es['due.pendingLines'] })
  await expect(pending.getByRole('listitem')).toHaveCount(1)
  await expect(pending).toContainText('Cuota 1 de MEDICINAROT')
  await expect(pending).toContainText(es['due.fromReport'])
  await expect(due(page).getByRole('list', { name: es['due.paidLines'] }).getByRole('listitem')).toHaveCount(3)
  await expect(due(page)).toContainText('Ya registramos 2.140 Bs')
  await expect(due(page)).not.toContainText(es['due.validating'])
  await expect(payLink(page)).toBeVisible()
  await expect(stepOf(page, 2)).toContainText('Te falta pagar 400 Bs: hasta el 15/01/2027 inclusive.')
  // S26: why it cannot be cancelled, and who to ask.
  await expect(due(page)).toContainText(es['due.locked'])
  await expect(due(page).getByRole('button')).toHaveCount(0)
  expect(await fits(page)).toBe(true)
  await reviewShots(page, 'student-partly-paid', { fullPage: true })

  await page.goto('/estudiante')
  const hero = page.locator('.sph-hero-copy')
  await expect(hero).toContainText('Te falta pagar 400 Bs')
  await expect(hero).not.toContainText('validando')
  await expect(page.getByRole('list', { name: es['stepper.label'] })).toContainText(es['enab.pay.part'])
  await reviewShots(page, 'student-home-partly-paid')
})

test('S5 under review the card names no plantilla, reason nor amount', async ({ page }) => {
  await openState(page, states.revision)
  await expect(due(page).getByRole('heading', { name: es['due.hold'] })).toBeVisible()
  await expect(due(page)).not.toContainText(/MEDICINAROT|MED SIN BECA|Sin beca|\bBs\b/)
  await expect(due(page).getByRole('list')).toHaveCount(0)
  await expect(due(page)).toContainText(es['due.locked'].split(':')[1].trim().slice(0, 10), { ignoreCase: true })
  await reviewShots(page, 'student-under-review', { fullPage: true })
})

test('S26 Registro unlocks a partly paid choice: it can be changed, not cancelled', async ({ page }) => {
  const unlocked = view({
    request: request('por_pagar', { observation_reason: 'cambio_materias' }), to_pay: toPay(partlyPaid),
    gates: gates('pago', { can_edit: true, can_cancel: false, payment_registered: true }),
  })
  await openState(page, unlocked)
  await expect(due(page)).toContainText(es['due.unlocked'])
  await expect(due(page)).toContainText(es['due.noCancel'])
  await expect(due(page).getByRole('button', { name: es['due.change'] })).toBeVisible()
  await expect(due(page).getByRole('button', { name: es['rm.cancelButton'] })).toHaveCount(0)
})

test('S29 the choice being made sums what the quote says is pending', async ({ page }) => {
  const owed = toPay([...choiceLines('pending'), { label: 'Cuota 1 de MEDICINAROT', amount: 400, state: 'pending', source: 'report' }])
  await openState(page, view({ to_pay: owed }))
  await expect(page.locator('.rm-first')).toContainText('Cuota 1 de MEDICINAROT')
  await expect(page.locator('.rm-first-total')).toContainText('2.540 Bs')
})

test('S29 without to_pay the card shows the first payment of the choice', async ({ page }) => {
  await openState(page, view({ request: request('por_pagar'), gates: gates('pago', { can_cancel: true }) }))
  await expect(due(page).locator('.gt-due-amount')).toContainText('2.140 Bs')
  await expect(due(page).getByRole('list', { name: es['due.lines'] }).getByRole('listitem')).toHaveCount(3)
})

test('S22 a timestamp after 20:00 in Cobija keeps its day', async ({ page }) => {
  await openState(page, view({ request: request('pendiente', { submitted_at: '2027-01-13T00:30:00' }), gates: gates('enviada', { can_edit: false }) }))
  await expect(page.locator('.rm-flow')).toContainText('12/01/2027')
})

const MAPPING_REVIEW = 'Recibimos tu pago y Registro lo está revisando. No pagues todavía; te avisaremos.'
const underReview = (over: Record<string, unknown> = {}) => view({
  request: request('por_pagar', { seat: { term_ends_on: null, paused: true, payment_deadline: '2027-01-30', first_payment: null } }),
  to_pay: null, gates: gates('revision_pago', { can_edit: false, can_cancel: false }), financial_status: 'en_revision', financial_message: MAPPING_REVIEW, ...over,
})

test('S33 under review for the mapping the card and Home say the payment arrived, without an amount or a term', async ({ page }) => {
  await openState(page, underReview())
  await expect(due(page)).toContainText(MAPPING_REVIEW)
  // Financial review: the help link opens a consultation about payments.
  await expect(page.getByRole('link', { name: es['help.link'] })).toHaveAttribute('href', '/estudiante/ayuda?nueva=payments')
  await expect(due(page)).not.toContainText('Bs')
  await expect(due(page)).not.toContainText(es['due.until'].split(':')[0])
  await expect(payLink(page)).toHaveCount(0)
  await expect(stepOf(page, 2)).toContainText(MAPPING_REVIEW)
  await reviewShots(page, 'student-mapping-review', { fullPage: true })
  await page.goto('/estudiante')
  await expect(page.getByText(MAPPING_REVIEW).first()).toBeVisible()
  // the status on the poster says the same as the card, not «Por pagar»
  await expect(page.locator('.sph-pill')).toHaveText(es['due.hold'])
  await reviewShots(page, 'student-home-mapping-review')
})

test('S33 changing a choice under review asks for no amount and promises no term', async ({ page }) => {
  await openState(page, underReview({ gates: gates('revision_pago', { can_edit: true }) }))
  await page.getByRole('button', { name: es['due.change'] }).click()
  await expect(page.getByRole('button', { name: es['confirm.save'] })).toBeVisible()
  await expect(page.locator('.rm-first')).toHaveCount(0)
  await expect(page.locator('.rm-sbar-total b')).toHaveText('—')
  await page.getByRole('button', { name: es['confirm.save'] }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText(es['confirm.reviewConsequence'].replace('{message}', underReview().financial_message as string))
  await expect(dialog).not.toContainText(es['confirm.firstPayment'])
})

test('S33 before saving, money to look at means «No pagues todavía» on the form, the dialog and Home, with no amount', async ({ page }) => {
  const unsaved = view({ financial_status: 'en_revision', financial_message: MAPPING_REVIEW })
  const portal = await openState(page, unsaved, {}, { '/reenrollment/request': { body: request('por_pagar') } })
  await page.getByRole('radio', { name: /M-01/ }).check()
  const summary = page.locator('.rm-summary')
  await expect(summary.getByRole('status')).toContainText(es['due.hold'])
  await expect(summary.getByRole('status')).toContainText(MAPPING_REVIEW)
  await expect(page.locator('.rm-first-total')).toHaveCount(0)
  await expect(page.locator('.rm-sbar-total b')).toHaveText('—')
  await expect(stepOf(page, 2)).toContainText(es['due.hold'])
  await expect(stepOf(page, 2)).toContainText(MAPPING_REVIEW)
  expect(await fits(page)).toBe(true)
  await reviewShots(page, 'student-unsaved-review', { fullPage: true })
  await page.getByRole('button', { name: es['confirm.choose'] }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText(MAPPING_REVIEW)
  await expect(dialog).not.toContainText(es['confirm.firstPayment'])
  await dialog.getByRole('button', { name: es['confirm.choose'] }).click()
  await expect.poll(() => portal.posts.map((post) => post.path)).toEqual(['/reenrollment/request'])
  await page.goto('/estudiante')
  await expect(page.locator('.sp-lead')).toContainText(MAPPING_REVIEW)
  await expect(page.locator('.sph-stepper')).toContainText(es['due.hold'])
  await reviewShots(page, 'student-home-unsaved-review')
})

test('S33 the quote of another choice decides whether that choice may be paid', async ({ page }) => {
  const held = { plans, first_payment: firstPayment, to_pay: null, financial_status: 'en_revision', financial_message: MAPPING_REVIEW }
  await openState(page, states.eleccion, {}, { '/reenrollment/quote': { body: held } })
  await expect(page.locator('.rm-first-total')).toContainText('2.140 Bs')
  await page.getByRole('checkbox', { name: /Lingüística/ }).uncheck()
  await expect(page.locator('.rm-summary').getByRole('status')).toContainText(MAPPING_REVIEW)
  await expect(page.locator('.rm-first-total')).toHaveCount(0)
  await expect(page.locator('.rm-sbar-total b')).toHaveText('—')
  await expect(page.getByRole('status').filter({ hasText: MAPPING_REVIEW }).first()).toBeVisible()
  await page.getByRole('checkbox', { name: /Lingüística/ }).click({ force: true })
  await expect(page.locator('.rm-first-total')).toContainText('2.140 Bs')
  await expect(page.getByText(MAPPING_REVIEW)).toHaveCount(0)
})

test('S16 after the term the screens say it ended and ask for nothing, also while changing the choice', async ({ page }) => {
  const over = es['due.overText'].replace('{date}', '15/01/2027')
  const seat = { term_ends_on: '2027-01-15', paused: false, term_over: true, payment_deadline: '2027-01-30', first_payment: firstPayment }
  await openState(page, view({ request: request('por_pagar', { seat }), to_pay: toPay(choiceLines('pending')), gates: gates('pago', { can_cancel: true }) }))
  await expect(due(page)).toContainText(es['due.over'])
  await expect(due(page)).toContainText(over)
  await expect(page.getByRole('link', { name: es['help.link'] })).toHaveAttribute('href', '/estudiante/ayuda?nueva=payments')
  await expect(due(page).locator('.gt-due-amount')).toHaveCount(0)
  await expect(payLink(page)).toHaveCount(0)
  await expect(stepOf(page, 2)).toContainText(over)
  await reviewShots(page, 'student-term-over', { fullPage: true })
  await page.getByRole('button', { name: es['due.change'] }).click()
  await expect(page.locator('.rm-summary').getByRole('status')).toContainText(over)
  await expect(page.locator('.rm-first-total')).toHaveCount(0)
  await expect(page.locator('.rm-sbar-total b')).toHaveText('—')
  await page.getByRole('button', { name: es['confirm.save'] }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText(over)
  await expect(dialog).not.toContainText(es['confirm.firstPayment'])
  await page.goto('/estudiante')
  await expect(page.locator('.sp-lead')).toContainText(over)
  await expect(page.locator('.sph-pill')).toHaveText(es['due.over'])
})

test('S32 a choice with everything paid never says «0 Bs», on the form, the bar or the dialog', async ({ page }) => {
  await openState(page, view({ to_pay: toPay(choiceLines('paid')) }))
  await page.getByRole('radio', { name: /M-01/ }).check()
  await expect(page.getByText(es['first.paidNote'])).toBeVisible()
  await expect(page.locator('.rm-sbar-total')).toContainText(es['first.paid'])
  await page.getByRole('button', { name: es['confirm.choose'] }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText(es['confirm.choosePaid'])
  await expect(dialog).not.toContainText(/(^|[^\d.])0 Bs/)
  await reviewShots(page, 'student-all-paid-dialog')
})

test('a paid course with a rejected document asks to upload it again', async ({ page }) => {
  const courses = intensive('rechazado')
  courses.enrollments[0].enrollment.payment.status = 'pagado'
  await open(page, '/estudiante/intensivos', mocks(states.eleccion, { '/intensive-courses': courses }))
  await expect(page.getByText(es['ci.pay.uploadAgain'])).toBeVisible()
  await expect(page.getByText(es['ci.pay.awaitDocument'])).toHaveCount(0)
  await expect(page.getByLabel(es['ci.pay.label']).getByRole('link', { name: es['ci.pay.uploadDocument'] })).toBeVisible()
  await reviewShots(page, 'student-course-rejected-document', { fullPage: true })
})

const freePlan: ToPayLine = { label: 'Cuota 1 del plan Beca Fundador', amount: 0, state: 'paid', source: 'choice' }
const owedCarnet: ToPayLine = { label: 'Carnet universitario', amount: 250, state: 'pending', source: 'choice' }

test('S40 a line charged at 0 Bs reads «Sin costo» on the card, the stepper and Home', async ({ page }) => {
  const free = view({ request: request('por_pagar'), to_pay: toPay([freePlan, owedCarnet]), gates: gates('pago', { can_cancel: true }) })
  await openState(page, free)
  await expect(due(page).locator('.gt-due-amount')).toContainText('250 Bs')
  await expect(due(page).getByRole('list', { name: es['due.freeLines'] })).toContainText(es['line.free'])
  await expect(due(page)).not.toContainText(/(^|[^\d.])0 Bs/)
  await expect(due(page).getByRole('heading', { name: es['due.title'] })).toBeVisible()
  await expect(stepOf(page, 2)).toContainText('Paga 250 Bs hasta el 15/01/2027 inclusive.')
  await reviewShots(page, 'student-free-line', { fullPage: true })

  await page.goto('/estudiante')
  await expect(page.locator('.sph-hero-copy')).toContainText('Paga 250 Bs')
  await expect(page.locator('.sph-hero-copy')).not.toContainText('Te falta pagar')
})

test('S40 the quote and the confirmation list the free line as «Sin costo»', async ({ page }) => {
  await openState(page, view({ to_pay: toPay([freePlan, owedCarnet]) }))
  const first = page.locator('.rm-first')
  await expect(first.getByRole('listitem').filter({ hasText: 'Beca Fundador' })).toContainText(es['line.free'])
  await expect(first.locator('.rm-first-total')).toContainText('250 Bs')
  await reviewShots(page, 'student-free-quote', { fullPage: true })
  await page.getByRole('radio', { name: /M-01/ }).check()
  await page.locator('.rm-sbar').getByRole('button', { name: es['confirm.choose'] }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText(es['line.free'])
  await expect(dialog).not.toContainText(/(^|[^\d.])0 Bs/)
  await reviewShots(page, 'student-free-dialog')
})

test('S16 a foreign student with the document in review is told why on the card, the stepper, Home and the dialog', async ({ page }) => {
  const held = {
    ...states.enPausa,
    payment: { ...states.enPausa.payment, paid: { plantillas: [], totals: { monto_total: 2140, monto_pagado: 1650, monto_pendiente: 490 } } },
  }
  await openState(page, held, { '/migration-submissions': listing('migratorio') })
  await expect(due(page)).toContainText(documentInReview)
  await expect(due(page)).toContainText(es['due.registered'])
  await expect(due(page)).not.toContainText(/falta pagar|\bBs\b|situación de pagos/i)
  await expect(stepOf(page, 2)).toContainText(documentInReview)
  await reviewShots(page, 'student-foreign-document-review', { fullPage: true })

  await due(page).getByRole('button', { name: es['due.change'] }).click()
  await page.getByRole('button', { name: es['confirm.save'] }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText(es['confirm.reviewConsequence'].replace('{message}', documentInReview))
  await expect(dialog).not.toContainText('situación de pagos')
  await reviewShots(page, 'student-foreign-document-dialog')

  await page.goto('/estudiante')
  const hero = page.locator('.sph-hero-copy')
  await expect(hero).toContainText('Registro está revisando tu documento')
  await expect(hero).not.toContainText(/situación de pagos|falta pagar/i)
  await reviewShots(page, 'student-home-foreign-document-review')
})

test('S16 a seat released after the window closed offers no new choice', async ({ page }) => {
  const notice = 'Se liberó tu lugar en el grupo M-01 porque no registramos tu pago hasta el 15/01/2027. La rematrícula ya cerró: si tienes dudas, acércate a Registro.'
  const closed = view({
    window: { ...openWindow, is_open: false }, request: request('anulada', { seat_released: notice }),
    gates: gates('cerrada', { can_edit: false }),
  })
  await openState(page, closed)
  const main = page.getByRole('main')
  await expect(main).toContainText(notice)
  await expect(main).not.toContainText(/puedes (volver a )?elegir/i)
  await expect(main.getByRole('radio')).toHaveCount(0)
  await reviewShots(page, 'student-released-closed', { fullPage: true })
})
