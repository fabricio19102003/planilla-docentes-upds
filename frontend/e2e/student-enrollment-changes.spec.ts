import { expect, test, type Page } from '@playwright/test'

import { es } from '../src/i18n/student/es'
import { ptBR } from '../src/i18n/student/pt-BR'
import { gates, mocks, request, view } from './support/student-enrollment'
import { reviewShots } from './support/shots'

// enrollment-changes C1-C13: the student asks for another group or withdraws subjects after the re-enrollment is completed.

test.describe.configure({ timeout: 90_000 })

const change = (over: Record<string, unknown> = {}) => ({
  id: 7, kind: 'cambio_grupo', status: 'pendiente', reason: 'Empecé a trabajar por las mañanas.', created_at: '2027-02-01T14:00:00',
  created_by_staff: false, before: { main_group: { id: 11, code: 'M-01', shift: 'M' } }, after: { main_group: { id: 21, code: 'T-01', shift: 'T' } },
  amounts: null, resolution_reason: null, resolved_at: null, ...over,
})
const withdrawal = (over: Record<string, unknown> = {}) => change({
  id: 8, kind: 'retiro_materia', reason: 'No puedo cursar Lingüística este período.',
  before: { subjects: [{ code: 'FUN 0400', name: 'Fisiología II' }, { code: 'INF 0410', name: 'Informática II' }, { code: 'LIN 0130', name: 'Lingüística' }] },
  after: { subjects: [{ code: 'FUN 0400', name: 'Fisiología II' }, { code: 'INF 0410', name: 'Informática II' }] },
  ...over,
})
const changes = (over: Record<string, unknown> = {}) => ({
  can_change_group: true, can_withdraw: true, group_until: '2099-02-15', withdraw_until: '2099-02-20', blocked_reason: null,
  current: null, history: [], ...over,
})
const completed = (block: Record<string, unknown>) => view({
  request: request('realizada', { handled_at: '2027-01-14T10:00:00', receipt_available: true, locked: false }),
  gates: gates('realizada', { can_edit: false }), changes: block,
})
const options = {
  main: {
    current: { id: 11, code: 'M-01', shift: 'M' },
    groups: [
      { id: 21, code: 'T-01', shift: 'T', places: 4, clashes: [] },
      { id: 31, code: 'N-01', shift: 'N', places: 12, clashes: ['Choca con Lingüística (lunes 08:00-10:00)'] },
      { id: 41, code: 'M-02', shift: 'M', places: 0, clashes: [] },
    ],
  },
  items: [{ item_id: 1, code: 'LIN 0130', name: 'Lingüística', current: null, groups: [{ id: 51, code: 'N-02', shift: 'N', places: 1, clashes: [] }] }],
  withdrawable: [
    { code: 'FUN 0400', name: 'Fisiología II', kind: 'regular' },
    { code: 'INF 0410', name: 'Informática II', kind: 'regular' },
    { code: 'LIN 0130', name: 'Lingüística', kind: 'recursado' },
  ],
}

interface Answer { status?: number; body: unknown; then?: Record<string, unknown> }

async function open(page: Page, block: Record<string, unknown>, posted: Record<string, Answer> = {}, lang?: 'pt-BR') {
  const posts: { path: string; body: unknown }[] = []
  const data = mocks(completed(block), { '/reenrollment/changes/options': options })
  await page.addInitScript((language) => {
    window.localStorage.setItem('student_token', 'e2e-student-token')
    if (language) window.localStorage.setItem('sipad.student.lang', language)
  }, lang)
  await page.route((url) => url.pathname.startsWith('/api/'), async (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api/student-portal', '')
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (route.request().method() === 'POST') {
      posts.push({ path, body: route.request().postDataJSON() })
      const answer = posted[path] ?? { status: 201, body: {} }
      if (answer.then) data['/reenrollment'] = completed(answer.then)
      return json(answer.body, answer.status ?? 201)
    }
    return path in data ? json(data[path]) : json({ detail: `Unmocked ${path}` }, 404)
  })
  await page.goto('/estudiante/rematricula')
  return posts
}

const section = (page: Page) => page.locator('.rm-chg')
const action = (page: Page, name: string) => section(page).getByRole('button', { name })
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)

test('C4 each action says its last day, and the disabled one says why', async ({ page }) => {
  await open(page, changes())
  await expect(page.getByRole('heading', { name: es['done.hero.title'] })).toBeVisible()
  await expect(action(page, es['chg.action.cambio_grupo'])).toBeEnabled()
  await expect(action(page, es['chg.action.cambio_grupo'])).toHaveAccessibleDescription('Puedes pedirlo hasta el 15/02/2099 inclusive.')
  await expect(action(page, es['chg.action.retiro_materia'])).toHaveAccessibleDescription('Puedes pedirlo hasta el 20/02/2099 inclusive.')
  await reviewShots(page, 'student-actions', { show: section(page) })
  expect(await fits(page)).toBe(true)
})

test('C4 without a date or after it the action cannot be used', async ({ page }) => {
  await open(page, changes({ can_change_group: false, group_until: null, can_withdraw: false, withdraw_until: '2020-03-01' }))
  await expect(action(page, es['chg.action.cambio_grupo'])).toBeDisabled()
  await expect(action(page, es['chg.action.cambio_grupo'])).toHaveAccessibleDescription(es['chg.why.noDate'])
  await expect(action(page, es['chg.action.retiro_materia'])).toBeDisabled()
  await expect(action(page, es['chg.action.retiro_materia'])).toHaveAccessibleDescription('El plazo terminó el 01/03/2020.')
  await reviewShots(page, 'student-disabled', { show: section(page) })
})

test('C3/C5 a group change shows places and clashes, the summary with before and after, and then what is pending', async ({ page }) => {
  const posts = await open(page, changes(), {
    '/reenrollment/changes': { body: change(), then: changes({ can_change_group: false, can_withdraw: false, current: change() }) },
  })
  let optionReads = 0
  page.on('request', (sent) => { if (sent.url().includes('/reenrollment/changes/options')) optionReads += 1 })
  await action(page, es['chg.action.cambio_grupo']).click()
  const form = page.getByRole('form', { name: es['chg.action.cambio_grupo'] })
  await expect(form.getByRole('radio', { name: /^N-01/ })).toBeDisabled()
  await expect(form).toContainText('Choca con Lingüística (lunes 08:00-10:00)')
  await expect(form.getByRole('radio', { name: /^M-02/ })).toBeDisabled()
  await expect(form).toContainText(es['chg.form.full'])
  const review = form.getByRole('button', { name: es['chg.form.review'] })
  await expect(review).toBeDisabled()
  await form.getByRole('radio', { name: /^T-01/ }).check()
  await expect(form).toContainText('4 lugares libres')
  await expect(review).toHaveAccessibleDescription(es['chg.problem.reason'])
  await form.getByLabel(es['chg.reason']).fill('Empecé a trabajar por las mañanas.')
  await reviewShots(page, 'student-group-form', { show: form.getByRole('radio', { name: /^T-01/ }) })
  expect(await fits(page)).toBe(true)
  await review.click()
  const dialog = page.getByRole('alertdialog')
  for (const text of ['Grupo principal: M-01', 'Grupo principal: T-01', 'Empecé a trabajar', es['chg.sum.groupNext']]) await expect(dialog).toContainText(text)
  await reviewShots(page, 'student-group-confirm')
  await dialog.getByRole('button', { name: es['chg.sum.confirm'] }).click()

  const pending = page.getByRole('group', { name: es['chg.current.title'] })
  await expect(pending).toContainText('Grupo principal: M-01 → T-01')
  await expect(pending).toContainText(es['chg.current.keep'])
  await expect(section(page).getByRole('status')).toContainText(es['chg.sent'])
  await expect(action(page, es['chg.action.cambio_grupo'])).toHaveCount(0)
  expect(posts).toEqual([{ path: '/reenrollment/changes', body: { kind: 'cambio_grupo', target: { scope: 'main', group_id: 21 }, reason: 'Empecé a trabajar por las mañanas.' } }])
  expect(optionReads).toBe(1) // an accepted request leaves nothing to ask for
  await reviewShots(page, 'student-pending', { show: pending })
})

test('C5 a recursada subject can be the one that changes', async ({ page }) => {
  const posts = await open(page, changes())
  await action(page, es['chg.action.cambio_grupo']).click()
  const form = page.getByRole('form', { name: es['chg.action.cambio_grupo'] })
  await form.getByRole('radio', { name: /^Lingüística/ }).check()
  await form.getByRole('radio', { name: /^N-02/ }).check()
  await form.getByLabel(es['chg.reason']).fill('Me queda mejor de noche.')
  await form.getByRole('button', { name: es['chg.form.review'] }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: es['chg.sum.confirm'] }).click()
  await expect.poll(() => posts[0]?.body).toEqual({ kind: 'cambio_grupo', target: { scope: 'item', item_id: 1, group_id: 51 }, reason: 'Me queda mejor de noche.' })
})

test('C6/C7 a withdrawal names Finance, promises nothing and never takes every subject', async ({ page }) => {
  const posts = await open(page, changes(), { '/reenrollment/changes': { body: withdrawal() } })
  await action(page, es['chg.action.retiro_materia']).click()
  const form = page.getByRole('form', { name: es['chg.action.retiro_materia'] })
  await expect(form).toContainText(es['chg.finance'])
  await form.getByLabel(es['chg.reason']).fill('No puedo cursar Lingüística este período.')
  for (const name of [/Fisiología II/, /Informática II/, /Lingüística/]) await form.getByRole('checkbox', { name }).check()
  await expect(form).toContainText(es['chg.problem.all'])
  await expect(form.getByRole('button', { name: es['chg.form.review'] })).toBeDisabled()
  for (const name of [/Fisiología II/, /Informática II/]) await form.getByRole('checkbox', { name }).uncheck()
  // A failed subject is paid although it is not taken: said before sending (C23).
  const stillPaid = es['chg.stillPaid.one'].replace('{subjects}', 'Lingüística')
  await expect(form).toContainText(stillPaid)
  await reviewShots(page, 'student-withdraw-form', { show: form.getByRole('checkbox', { name: /Lingüística/ }) })
  await form.getByRole('button', { name: es['chg.form.review'] }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText('Fisiología II, Informática II, Lingüística')
  await expect(dialog).toContainText(es['chg.sum.withdrawNext'])
  await expect(dialog).toContainText(stillPaid)
  await reviewShots(page, 'student-withdraw-confirm')
  await dialog.getByRole('button', { name: es['chg.sum.confirm'] }).click()
  await expect.poll(() => posts[0]?.body).toEqual({ kind: 'retiro_materia', subject_codes: ['LIN 0130'], reason: 'No puedo cursar Lingüística este período.' })
})

test('a refusal shows the server text in place and reads the page again', async ({ page }) => {
  const posts = await open(page, changes(), {
    '/reenrollment/changes': { status: 409, body: { detail: 'El grupo T-01 se quedó sin cupos.' }, then: changes({ can_withdraw: false, blocked_reason: null, withdraw_until: '2020-03-01' }) },
  })
  await action(page, es['chg.action.cambio_grupo']).click()
  const form = page.getByRole('form', { name: es['chg.action.cambio_grupo'] })
  await form.getByRole('radio', { name: /^T-01/ }).check()
  await form.getByLabel(es['chg.reason']).fill('Trabajo por las mañanas.')
  await form.getByRole('button', { name: es['chg.form.review'] }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: es['chg.sum.confirm'] }).click()
  await expect(section(page).getByRole('alert')).toHaveText('El grupo T-01 se quedó sin cupos.')
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await expect(action(page, es['chg.action.retiro_materia'])).toBeDisabled()
  expect(posts).toHaveLength(1)
  await reviewShots(page, 'student-refusal', { show: section(page).getByRole('alert') })
})

test('C3 a pending change is cancelled after confirming', async ({ page }) => {
  const posts = await open(page, changes({ can_change_group: false, can_withdraw: false, current: change() }), {
    '/reenrollment/changes/7/cancel': { status: 200, body: change({ status: 'cancelado' }), then: changes({ history: [change({ status: 'cancelado', resolved_at: '2027-02-02T10:00:00' })] }) },
  })
  await page.getByRole('button', { name: es['chg.current.cancel'] }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText('Grupo principal: M-01 → T-01')
  await reviewShots(page, 'student-cancel-confirm')
  expect(posts).toHaveLength(0)
  await dialog.getByRole('button', { name: es['chg.current.cancel'] }).click()
  await expect(section(page).getByRole('status')).toContainText(es['chg.cancel.done'])
  await expect(section(page).getByRole('region', { name: es['chg.result.title'] })).toContainText(es['chg.status.cancelado'])
  await expect(action(page, es['chg.action.cambio_grupo'])).toBeEnabled()
  expect(posts.map((post) => post.path)).toEqual(['/reenrollment/changes/7/cancel'])
})

const history = [
  change({ id: 9, status: 'rechazado', resolution_reason: 'El grupo T-01 ya no tiene laboratorio disponible.', resolved_at: '2027-02-05T15:00:00' }),
  withdrawal({ id: 6, status: 'realizado', resolved_at: '2027-01-25T15:00:00', under_review: true, applied_amount: null }),
  withdrawal({ id: 5, status: 'realizado', resolved_at: '2027-01-20T15:00:00', under_review: false, applied_amount: 'nuevo', amounts: { before: 9450, after: 8250, paid: 1890 } }),
]

test('C9/C10 the last result shows its reason and the earlier ones are folded', async ({ page }) => {
  await open(page, changes({ history }))
  const result = section(page).getByRole('region', { name: es['chg.result.title'] })
  await expect(result).toContainText(es['chg.status.rechazado'])
  await expect(result).toContainText('El grupo T-01 ya no tiene laboratorio disponible.')
  const past = section(page).getByRole('button', { name: 'Pedidos anteriores (2)' })
  await expect(past).toHaveAttribute('aria-expanded', 'false')
  await expect(section(page).getByText(es['chg.amount.review'])).toBeHidden()
  await past.click()
  await expect(section(page).getByText(es['chg.amount.review'])).toBeVisible()
  await expect(section(page)).toContainText('Se aplica el monto nuevo: 8.250 Bs en el período.')
  await reviewShots(page, 'student-results', { show: result })
  expect(await fits(page)).toBe(true)
})

test('pt-BR reads the whole flow in Portuguese', async ({ page }) => {
  await open(page, changes({ history }), {}, 'pt-BR')
  await expect(action(page, ptBR['chg.action.cambio_grupo'])).toBeVisible()
  await section(page).getByRole('button', { name: 'Pedidos anteriores (2)' }).click()
  await reviewShots(page, 'ptbr-results', { show: section(page) })
  await action(page, ptBR['chg.action.retiro_materia']).click()
  const form = page.getByRole('form', { name: ptBR['chg.action.retiro_materia'] })
  await expect(form).toContainText(ptBR['chg.finance'])
  await form.getByRole('checkbox', { name: /Lingüística/ }).check()
  await form.getByLabel(ptBR['chg.reason']).fill('Não consigo cursar.')
  await reviewShots(page, 'ptbr-withdraw-form', { show: form.getByRole('checkbox', { name: /Lingüística/ }) })
  await form.getByRole('button', { name: ptBR['chg.form.review'] }).click()
  await expect(page.getByRole('alertdialog')).toContainText(ptBR['chg.sum.withdrawNext'])
  await reviewShots(page, 'ptbr-withdraw-confirm')
  expect(await fits(page)).toBe(true)
})

test('C9 a notice of a change opens the re-enrollment page', async ({ page }) => {
  await open(page, changes({ history }))
  const notice = {
    id: 3, notification_type: 'reenrollment_change_rejected', title: 'Tu pedido de cambio fue rechazado', message: 'Motivo: sin cupos.',
    url: '/estudiante/rematricula', is_read: false, created_at: '2027-02-05T15:00:00',
  }
  await page.route((url) => url.pathname === '/api/student-portal/notifications', (route) => route.fulfill({ json: [notice] }))
  await page.goto('/estudiante/notificaciones')
  await page.getByText(notice.title).click()
  await expect(page).toHaveURL(/\/estudiante\/rematricula$/)
  await expect(section(page)).toContainText('El grupo T-01 ya no tiene laboratorio disponible.')
})

test('C13 the QR page says the receipt changed after being printed', async ({ page }) => {
  const payload = {
    valid: true, term: 'I/2027', student: { full_name: 'Valeria Mamani', document_number: '9876543' }, target_semester: 4,
    main_group: { code: 'T-01', shift: 'T' }, completed_at: '2027-01-14T10:00:00',
    subjects: { regular: [{ code: 'FUN 0400', name: 'Fisiología II' }], recursado: [], pendiente: [] },
    plans: { semester: { category: 'sin_beca', label: 'Sin beca', cuota: 1650, cuotas: 5, total: 8250, counted_subjects: 3 }, reprobadas: null },
    verification_code: 'A7K2-9QXM', changed_at: '2027-02-05T15:00:00', changed_after_print: true,
  }
  await page.route((url) => url.pathname.startsWith('/api/public/reenrollment-receipts/'), (route) => route.fulfill({ json: payload }))
  await page.goto('/verificar/rematricula/MTIz.c2lnbmF0dXJl')
  await expect(page.getByRole('note')).toHaveText(es['verify.changed'])
  await expect(page.locator('.rv-row[data-row="changed"]')).toContainText('05/02/2027')
  await reviewShots(page, 'qr-changed', { fullPage: true })
})
