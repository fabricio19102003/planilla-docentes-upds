import process from 'node:process'
import { crc32, deflateSync } from 'node:zlib'

import { expect, test, type Page, type Route } from '@playwright/test'

import type { PublicTicket, SupportCategory, Ticket, TicketRow } from '../src/lib/support'
import type { AdminAnswer, AdminCategory, StaffTicket } from '../src/lib/supportStaff'
import { authenticateAdmin } from './support/admin'
import { column, moveWithKeyboard, pageOverflow, sheetOf } from './support/board'

// odd/tasks/student-support.md H1-H13: the three flows of support, with synthetic data.

test.describe.configure({ timeout: 90_000 })

/** A synthetic grey PNG, large enough to see its thumbnail and the viewer. */
function png(width: number, height: number) {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body) >>> 0, body.length + 4)
    return out
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 0, 0, 0, 0], 8)
  const rows = Buffer.alloc((width + 1) * height, 0x99)
  for (let row = 0; row < height; row += 1) rows[row * (width + 1)] = 0
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])
}
const PIXEL = png(600, 400)
const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

/** Screenshots for review with `SUPPORT_SHOTS=/dir`: 1440, 390 and 320, light and dark. */
async function shots(page: Page, name: string) {
  const dir = process.env.SUPPORT_SHOTS
  if (!dir || test.info().project.name !== 'desktop-chromium') return
  const original = page.viewportSize()!
  await page.emulateMedia({ reducedMotion: 'reduce' })
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 780 })
    for (const theme of ['light', 'dark']) {
      await page.evaluate((dark) => document.documentElement.classList.toggle('dark', dark), theme === 'dark')
      await page.waitForTimeout(350)
      await page.screenshot({ path: `${dir}/${name}-${width}-${theme}.png`, fullPage: width !== 1440 })
    }
  }
  await page.evaluate(() => document.documentElement.classList.remove('dark'))
  await page.setViewportSize(original)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
}

const categories: SupportCategory[] = [
  { id: 1, key: 'access', name: 'Acceso y contraseña', answers: [{ id: 1, question: '¿Cuál es mi primera contraseña?', answer: 'Tu fecha de nacimiento en 8 números.' }] },
  { id: 2, key: 'documents', name: 'Documentos y migración', answers: [{ id: 2, question: 'Rechazaron mi documento', answer: 'Lee el motivo y vuelve a subirlo con las dos caras legibles.' }] },
  { id: 3, key: 'academic', name: 'Consultas académicas', answers: [] },
  { id: 4, key: null, name: 'Pagos y becas', answers: [{ id: 3, question: '¿Cuándo se valida mi pago?', answer: 'Con el siguiente reporte de pagos.' }] },
]

const longText = `${'Subí el documento dos veces y sigue apareciendo como pendiente. '.repeat(6)}\nhttps://ejemplo.invalid/${'x'.repeat(90)}`

const answered = (): Ticket => ({
  id: 11, category: { id: 2, name: 'Documentos y migración' }, subject: 'Mi documento sigue pendiente', status: 'esperando',
  updated_at: '2027-01-12T15:00:00', created_at: '2027-01-11T09:00:00', unread: true, can_reply: true, can_reopen: false,
  messages: [
    { id: 1, from: 'student', body: longText, created_at: '2027-01-11T09:00:00', attachments: [
      { id: 5, name: 'foto-del-documento.png', content_type: 'image/png', size_bytes: 68 },
      { id: 6, name: 'constancia-de-tramite-migratorio-con-un-nombre-largo.pdf', content_type: 'application/pdf', size_bytes: 120_000 },
    ] },
    { id: 2, from: 'staff', body: 'Revisamos tu documento. ¿Puedes subir también el reverso?', created_at: '2027-01-12T15:00:00', attachments: [] },
  ],
})

async function mockStudent(page: Page, { lang = 'es' as 'es' | 'pt-BR' } = {}) {
  const posted: { path: string; body: string }[] = []
  const state = { unread: 1, ticket: answered() }
  const closed: Ticket = {
    ...answered(), id: 9, subject: 'Consulta antigua sobre horarios', status: 'resuelto', unread: false, can_reply: false, can_reopen: false,
    updated_at: '2026-11-01T10:00:00',
    messages: [{ id: 90, from: 'system', body: 'La consulta se cerró por falta de respuesta. Puedes reabrirla respondiendo.', created_at: '2026-11-01T10:00:00', attachments: [] }],
  }
  const row = ({ id, category, subject, status, updated_at, unread }: Ticket): TicketRow => ({ id, category, subject, status, updated_at, unread })
  await page.addInitScript((value) => {
    window.localStorage.setItem('student_token', 'e2e-student-token')
    window.localStorage.setItem('sipad.student.lang', value)
  }, lang)
  await page.route((url) => url.pathname.startsWith('/api/'), async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname.replace('/api/student-portal', '')
    const method = request.method()
    if (path === '/me') return json(route, { id: 7, document_number: '9876543', document_type: 'CI', first_names: 'Valeria', last_names: 'Mamani', full_name: 'Valeria Mamani', is_foreign: false, must_change_password: false })
    if (path === '/notifications') return json(route, [])
    if (path === '/notifications/unread-count') return json(route, { count: state.unread })
    if (path === '/support/unread-count') return json(route, { count: state.unread })
    if (path === '/support/categories') return json(route, categories)
    if (path.startsWith('/support/attachments/')) return route.fulfill({ status: 200, contentType: 'image/png', body: PIXEL })
    if (method === 'POST') posted.push({ path, body: request.postData() ?? '' })
    if (path === '/support/tickets' && method === 'GET') return json(route, { items: [row(closed), row(state.ticket)], open_limit_reached: false })
    if (path === '/support/tickets') {
      state.ticket = { ...answered(), id: 12, status: 'nuevo', unread: false, subject: 'No veo mi beca', messages: [{ id: 3, from: 'student', body: 'Consulta enviada', created_at: '2027-01-13T10:00:00', attachments: [] }] }
      return json(route, state.ticket, 201)
    }
    if (path.endsWith('/read')) {
      state.unread = 0
      state.ticket = { ...state.ticket, unread: false }
      return json(route, { count: 0 })
    }
    if (path === '/support/tickets/11/messages') {
      state.ticket = { ...state.ticket, status: 'en_atencion', messages: [...state.ticket.messages, { id: 4, from: 'student', body: 'Ya subí el reverso.', created_at: '2027-01-12T16:00:00', attachments: [] }] }
      return json(route, state.ticket)
    }
    if (path === '/support/tickets/9') return json(route, closed)
    if (/^\/support\/tickets\/\d+$/.test(path)) return json(route, state.ticket)
    return json(route, { detail: `Unmocked E2E request: ${path}` }, 404)
  })
  return posted
}

test('student: «Ayuda» from the account menu, the conversation, its attachments and a reply', async ({ page }) => {
  const posted = await mockStudent(page)
  await page.goto('/estudiante/notificaciones')
  await expect(page.getByTestId('help-unread-dot')).toBeVisible()
  const account = page.getByRole('button', { name: /^Cuenta de/ })
  await account.focus()
  await page.keyboard.press('Enter')
  const help = page.getByRole('menuitem', { name: /^Ayuda/ })
  await expect(help).toContainText('Respuestas sin leer en Ayuda: 1')
  await help.click()
  await expect(page).toHaveURL('/estudiante/ayuda')
  const mine = page.getByRole('region', { name: 'Mis consultas' })
  // Open tickets first, with state and unread mark.
  await expect(mine.getByRole('listitem').first()).toContainText('Mi documento sigue pendiente')
  await expect(mine.getByRole('listitem').first()).toContainText('Te respondieron')
  await expect(mine.getByRole('listitem').first()).toContainText('Respuesta sin leer')
  await shots(page, 'student-list')

  await mine.getByRole('button', { name: /Mi documento sigue pendiente/ }).press('Enter')
  await expect(page.getByRole('heading', { name: 'Mi documento sigue pendiente' })).toBeFocused()
  await expect.poll(() => posted.some((call) => call.path === '/support/tickets/11/read')).toBe(true)
  await expect(page.getByTestId('help-unread-dot')).toHaveCount(0)
  // The notice of the ticket was read with it: the bell follows at once.
  await expect(page.getByRole('link', { name: /sin leer/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /sin leer/ })).toHaveCount(0)
  const conversation = page.getByRole('list', { name: 'Conversación' })
  await expect(conversation).toContainText('Registro')
  // The long name is cut inside the screen, not pushed past its left edge.
  const download = await conversation.getByRole('button', { name: /^Descargar constancia-de-tramite/ }).boundingBox()
  expect(download!.x).toBeGreaterThanOrEqual(0)
  expect(download!.x + download!.width).toBeLessThanOrEqual(page.viewportSize()!.width)
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
  await shots(page, 'student-conversation')

  await conversation.getByRole('button', { name: 'Ver imagen foto-del-documento.png' }).click()
  await expect(page.getByRole('dialog')).toContainText('foto-del-documento.png')
  await shots(page, 'student-image-viewer')
  await page.getByRole('button', { name: 'Cerrar' }).click()

  await page.getByLabel('Tu respuesta').fill('Ya subí el reverso.')
  await page.getByTestId('support-file-input').setInputFiles({ name: 'virus.exe', mimeType: 'application/x-msdownload', buffer: PIXEL })
  await expect(page.getByRole('alert')).toContainText('solo se permiten archivos PDF, JPEG, PNG o WEBP')
  await page.getByTestId('support-file-input').setInputFiles({ name: 'reverso.png', mimeType: 'image/png', buffer: PIXEL })
  await page.getByRole('button', { name: 'Responder', exact: true }).click()
  await expect(conversation).toContainText('Ya subí el reverso.')
  await expect(page.getByLabel('Tu respuesta')).toHaveValue('')
  expect(posted.find((call) => call.path === '/support/tickets/11/messages')!.body).toContain('reverso.png')
})

test('student: three steps with the common answers, by keyboard, and the contextual category', async ({ page }) => {
  const posted = await mockStudent(page)
  await page.goto('/estudiante/ayuda')
  await page.getByRole('button', { name: 'Nueva consulta' }).press('Enter')
  await expect(page.getByRole('heading', { name: '¿Sobre qué es tu consulta?' })).toBeFocused()
  await shots(page, 'student-new-category')
  await page.getByRole('button', { name: 'Pagos y becas' }).press('Enter')
  await page.locator('summary', { hasText: '¿Cuándo se valida mi pago?' }).press('Enter')
  await expect(page.getByText('Con el siguiente reporte de pagos.')).toBeVisible()
  await shots(page, 'student-new-answers')
  await page.getByRole('button', { name: 'Con esto lo resolví' }).press('Enter')
  await expect(page.getByRole('status').filter({ hasText: 'No hace falta que envíes nada' })).toBeVisible()
  expect(posted).toHaveLength(0)

  // A contextual link arrives with the category of its key, past the first step.
  await page.goto('/estudiante/ayuda?nueva=documents')
  await expect(page.getByRole('heading', { name: 'Respuestas comunes' })).toBeVisible()
  await expect(page.getByText('Paso 2 de 3 · Documentos y migración')).toBeVisible()
  // No category carries this key: the student chooses, whatever the names say.
  await page.goto('/estudiante/ayuda?nueva=payments')
  await expect(page.getByRole('heading', { name: '¿Sobre qué es tu consulta?' })).toBeVisible()

  await page.getByRole('button', { name: 'Consultas académicas' }).click()
  await expect(page.getByRole('heading', { name: 'Escribe tu consulta' })).toBeFocused()
  await page.getByRole('button', { name: 'Enviar consulta' }).click()
  await expect(page.getByRole('alert')).toContainText('Completa el asunto y el mensaje')
  await page.getByLabel('Asunto').fill('No veo mi beca')
  await page.getByLabel('Mensaje').fill('No aparece en mi historial.')
  await shots(page, 'student-new-write')
  await page.getByRole('button', { name: 'Enviar consulta' }).press('Enter')
  await expect(page).toHaveURL('/estudiante/ayuda?ticket=12')
  await expect(page.getByRole('heading', { name: 'No veo mi beca' })).toBeVisible()
  expect(posted[0].body).toContain('name="category_id"')

  await page.goto('/estudiante/ayuda?ticket=9')
  await expect(page.getByText(/ya no admite respuestas/)).toBeVisible()
  await expect(page.getByLabel('Tu respuesta')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Nueva consulta' })).toBeVisible()
  await shots(page, 'student-closed')
})

test('student: the screens speak Portuguese', async ({ page }) => {
  await mockStudent(page, { lang: 'pt-BR' })
  await page.goto('/estudiante/ayuda?ticket=11')
  await expect(page.getByRole('list', { name: 'Conversa' })).toContainText('Registro')
  await expect(page.locator('body')).not.toContainText(/Secretaria|chamado/)
  await expect(page.getByRole('button', { name: 'Responder', exact: true })).toBeVisible()
  await shots(page, 'student-conversation-pt')
})

async function mockPublic(page: Page) {
  const sent: { path: string; body: Record<string, string> }[] = []
  const state = { limited: false }
  const ticket: PublicTicket = {
    status: 'esperando', created_at: '2027-01-10T10:00:00', can_reply: true,
    messages: [
      { from: 'student', body: 'No puedo entrar con mi fecha de nacimiento.', created_at: '2027-01-10T10:00:00' },
      { from: 'staff', body: 'Te vamos a llamar al teléfono registrado.', created_at: '2027-01-10T12:00:00' },
    ],
  }
  await page.route((url) => url.pathname.startsWith('/api/'), async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname.replace('/api/public/support', '')
    if (path === '/api/student-portal/auth/options') return json(route, { birth_date_access: true })
    if (path === '/answers') return json(route, [{ id: 1, question: 'Olvidé mi contraseña', answer: 'Escríbenos y Registro te llama.' }])
    const body = (request.postDataJSON() ?? {}) as Record<string, string>
    sent.push({ path, body })
    if (state.limited) return json(route, { detail: 'Demasiados intentos. Espera unos minutos.' }, 429)
    if (path === '/tickets') return json(route, { code: 'K7QM-2FXA-9TRB-4WHD' }, 201)
    if (path === '/lookup') return body.code === 'K7QM-2FXA-9TRB-4WHD' ? json(route, ticket) : json(route, { detail: 'No encontramos una consulta con ese código.' }, 404)
    if (path === '/reply') {
      ticket.messages.push({ from: 'student', body: body.body, created_at: '2027-01-10T13:00:00' })
      return json(route, ticket)
    }
    return json(route, { detail: 'Unmocked' }, 404)
  })
  return { sent, state }
}

test('login: «No puedo entrar», the code shown once, then reading and replying with it', async ({ page, context }) => {
  const { sent, state } = await mockPublic(page)
  await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => undefined)
  await page.goto('/estudiante/login')
  await page.getByRole('button', { name: 'No puedo entrar' }).press('Enter')
  await expect(page.getByRole('heading', { name: 'No puedo entrar' })).toBeVisible()
  const answers = page.getByRole('region', { name: 'Respuestas comunes' })
  // The birth date rule comes first while it is on.
  await expect(answers.getByRole('listitem').first()).toContainText('Contraseña')
  await expect(answers.getByRole('listitem')).toHaveCount(2)
  await shots(page, 'login-help')

  await page.getByRole('button', { name: 'Enviar' }).click()
  await expect(page.getByRole('alert')).toContainText('Completa tu documento')
  expect(sent).toHaveLength(0)
  await page.getByLabel('Número de documento').fill('9876543')
  await page.keyboard.press('Tab')
  await page.keyboard.type('Valeria Mamani')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await page.keyboard.type('No puedo entrar con mi fecha de nacimiento.')
  // The honeypot is not reachable by keyboard and travels empty.
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: 'Enviar' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Guarda tu código' })).toBeVisible()
  await expect(page.getByText('K7QM-2FXA-9TRB-4WHD')).toBeVisible()
  expect(sent[0].body).toEqual({ document_number: '9876543', name: 'Valeria Mamani', body: 'No puedo entrar con mi fecha de nacimiento.', website: '' })
  // «Atrás» does not lose the code, shown once: it stays and the page says why.
  await page.goBack()
  await expect(page.getByRole('alert')).toContainText('Si sales ahora pierdes tu código')
  await expect(page.getByRole('heading', { name: 'Guarda tu código' })).toBeVisible()
  await page.goBack()
  await expect(page.getByText('K7QM-2FXA-9TRB-4WHD')).toBeVisible()
  await expect(page).toHaveURL(/ayuda=1/)
  // A line may break between groups, never inside one, also on a narrow phone.
  const original = page.viewportSize()!
  await page.setViewportSize({ width: 320, height: 700 })
  const groups = page.locator('[aria-label^="Tu código"] span')
  await expect(groups).toHaveCount(4)
  expect(await groups.evaluateAll((spans) => spans.map((span) => span.getClientRects().length))).toEqual([1, 1, 1, 1])
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
  await page.setViewportSize(original)
  await page.getByRole('button', { name: 'Copiar' }).click()
  await expect(page.getByRole('status').filter({ hasText: /copi/i })).toBeVisible()
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
  await shots(page, 'login-code')
  await page.getByRole('button', { name: 'Ya lo guardé' }).click()
  await expect(page.getByText('K7QM-2FXA-9TRB-4WHD')).toHaveCount(0)

  await page.getByRole('button', { name: 'Ya tengo un código' }).press('Enter')
  await page.getByLabel('Código de seguimiento').fill('MAL-0000')
  await page.getByRole('button', { name: 'Ver respuestas' }).click()
  await expect(page.getByRole('alert')).toContainText('No encontramos una consulta con ese código.')
  await page.getByLabel('Código de seguimiento').fill('K7QM-2FXA-9TRB-4WHD')
  await page.keyboard.press('Enter')
  const conversation = page.getByRole('list', { name: 'Conversación' })
  await expect(conversation).toContainText('Te vamos a llamar')
  await page.getByLabel('Tu respuesta').fill('Mi teléfono cambió.')
  await page.getByRole('button', { name: 'Responder' }).click()
  await expect(conversation).toContainText('Mi teléfono cambió.')
  await shots(page, 'login-conversation')
  state.limited = true
  await page.getByRole('button', { name: 'Actualizar' }).click()
  // The limit is said in place, the conversation stays and nothing is retried on its own.
  await expect(page.getByRole('alert')).toContainText('Demasiados intentos')
  await expect(conversation).toContainText('Mi teléfono cambió.')
  expect(sent.filter((call) => call.path === '/lookup')).toHaveLength(3)
  await page.getByRole('button', { name: 'Usar otro código' }).click()
  await page.getByLabel('Código de seguimiento').fill('K7QM-2FXA-9TRB-4WHD')
  await page.getByRole('button', { name: 'Ver respuestas' }).click()
  await expect(page.getByRole('alert')).toContainText('Demasiados intentos')
  await page.getByRole('button', { name: 'Volver', exact: true }).click()
  await page.getByRole('button', { name: 'Volver al ingreso' }).click()
  await expect(page.getByRole('button', { name: 'Ingresar' })).toBeVisible()
  await shots(page, 'login')
})

test('login: «No puedo entrar» in Portuguese at 320 px', async ({ page }) => {
  await mockPublic(page)
  await page.addInitScript(() => window.localStorage.setItem('sipad.student.lang', 'pt-BR'))
  await page.setViewportSize({ width: 320, height: 700 })
  await page.goto('/estudiante/login?ayuda=1')
  await expect(page.getByRole('heading', { name: 'Não consigo acessar' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Já tenho um código' })).toBeVisible()
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
  if (process.env.SUPPORT_SHOTS && test.info().project.name === 'desktop-chromium') {
    await page.screenshot({ path: `${process.env.SUPPORT_SHOTS}/login-help-pt-320-light.png`, fullPage: true })
  }
})

const staffMembers = [{ id: 1, full_name: 'E2E Admin' }, { id: 2, full_name: 'Rosa Registro' }]
const student = { id: 41, full_name: 'Valeria Mamani', document_number: '9876543', phone: '72911111', account_state: 'active' as const }
const base = {
  category: { id: 1, name: 'Acceso y contraseña' }, created_at: '2027-01-10T10:00:00', updated_at: '2027-01-12T10:00:00', assignee: null,
  identity_confirmed: null,
  events: [
    { id: 1, kind: 'opened', actor_name: 'Valeria M.', message: null, created_at: '2027-01-10T10:00:00' },
    { id: 2, kind: 'assigned', actor_name: 'E2E Admin', message: 'Rosa Registro', created_at: '2027-01-10T11:00:00' },
    { id: 3, kind: 'moved', actor_name: 'E2E Admin', message: 'en_atencion', created_at: '2027-01-10T11:00:00' },
  ],
  last_message_id: 1,
  notes: [],
}
const makeStaffTickets = (): StaffTicket[] => [
  { ...base, id: 21, subject: 'No puedo entrar con mi fecha', status: 'nuevo', source: 'public', student,
    public: { document_number: '9876543', name: 'Valeria M.', contact: '70000000' },
    messages: [{ id: 1, from: 'student', body: 'No puedo entrar.', created_at: '2027-01-10T10:00:00' }] },
  { ...base, id: 22, subject: 'Mi documento sigue pendiente', status: 'en_atencion', source: 'portal', student, public: null, assignee: staffMembers[1],
    category: { id: 2, name: 'Documentos y migración' },
    messages: [{ id: 2, from: 'student', body: longText, created_at: '2027-01-11T09:00:00', attachments: [{ id: 5, name: 'foto.png', content_type: 'image/png', size_bytes: 68 }] }] },
  { ...base, id: 23, subject: 'Nunca entré al portal', status: 'esperando', source: 'public', student: { ...student, account_state: 'never_entered' },
    public: { document_number: '9876543', name: 'Valeria Mamani', contact: null }, messages: [] },
  { ...base, id: 24, subject: 'Cuenta deshabilitada', status: 'resuelto', source: 'public', student: { ...student, account_state: 'disabled' },
    public: { document_number: '9876543', name: 'Valeria Mamani', contact: null }, messages: [] },
]

async function mockStaff(page: Page, { view = 'board' as 'board' | 'table' } = {}) {
  const calls: { method: string; path: string; search: URLSearchParams; body: string }[] = []
  const tickets = makeStaffTickets()
  const adminCategories: AdminCategory[] = [
    { id: 1, key: 'access', name: 'Acceso y contraseña', name_pt: 'Acesso e senha', sort_order: 1, is_active: true },
    { id: 2, key: 'documents', name: 'Documentos y migración', name_pt: null, sort_order: 2, is_active: true },
  ]
  let adminAnswers: AdminAnswer[] = [
    { id: 1, category_id: 1, question: '¿Cuál es mi primera contraseña?', answer: 'Tu fecha de nacimiento.', question_pt: null, answer_pt: null, sort_order: 1, is_active: true },
  ]
  await page.addInitScript((value) => window.localStorage.setItem('support-tickets-view', value), view)
  await authenticateAdmin(page)
  await page.route((url) => /^\/api\/admin\/(support|reenrollment)\b/.test(url.pathname), async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()
    const path = url.pathname.replace('/api/admin/support', '')
    const body = request.postData() ?? ''
    calls.push({ method, path, search: url.searchParams, body })
    if (url.pathname === '/api/admin/reenrollment/staff') return json(route, staffMembers)
    if (path === '/new-count') return json(route, { count: tickets.filter((ticket) => ticket.status === 'nuevo').length })
    if (path === '/categories' && method === 'GET') return json(route, adminCategories)
    if (path.startsWith('/categories')) return json(route, adminCategories[0])
    if (path === '/answers' && method === 'GET') return json(route, adminAnswers)
    if (path.startsWith('/answers') && method === 'DELETE') {
      adminAnswers = []
      return route.fulfill({ status: 204 })
    }
    if (path.startsWith('/answers')) return json(route, adminAnswers[0])
    if (path.startsWith('/attachments/')) return route.fulfill({ status: 200, contentType: 'image/png', body: PIXEL })
    const match = /^\/tickets\/(\d+)(?:\/([a-z-]+))?$/.exec(path)
    if (match) {
      const ticket = tickets.find((item) => item.id === Number(match[1]))!
      if (match[2] === 'messages') {
        ticket.status = body.includes('name="resolve"\r\n\r\ntrue') ? 'resuelto' : 'esperando'
        ticket.messages = [...ticket.messages, { id: 50, from: 'staff', author_name: 'E2E Admin', body: 'Te llamamos hoy.', created_at: '2027-01-13T10:00:00' }]
      }
      if (match[2] === 'confirm-identity') ticket.identity_confirmed = { by: 'E2E Admin', at: '2027-01-13T10:00:00' }
      if (match[2] === 'status') ticket.status = JSON.parse(body).status
      if (match[2] === 'assignee') ticket.assignee = staffMembers.find((member) => member.id === JSON.parse(body).user_id) ?? null
      if (match[2] === 'notes') ticket.notes = [{ id: 9, actor_name: 'E2E Admin', message: JSON.parse(body).message, created_at: '2027-01-13T10:00:00' }]
      return json(route, ticket)
    }
    const status = url.searchParams.get('status')
    const items = tickets.filter((ticket) => !status || ticket.status === status)
    return json(route, { items, total: items.length, page: 1, page_size: 30 })
  })
  return calls
}

test('staff: the board, the menu count, and a drop that only opens the ticket', async ({ page }, testInfo) => {
  const desktop = testInfo.project.name === 'desktop-chromium'
  const calls = await mockStaff(page)
  await page.goto('/support')
  if (desktop) {
    const sidebar = page.getByRole('complementary', { name: 'Navegación principal' })
    await expect(sidebar.getByText('1 ticket de soporte nuevo')).toBeAttached()
  }
  for (const name of ['Nuevo', 'En atención', 'Esperando al estudiante', 'Resuelto']) await expect(column(page, name)).toBeVisible()
  await expect(column(page, 'Nuevo')).toContainText('Sin verificar')
  await shots(page, 'staff-board')
  if (desktop) {
    await moveWithKeyboard(page, 'Mover el ticket 22 de Valeria Mamani', 'Resuelto', 'ArrowRight')
    await expect(sheetOf(page)).toContainText('Mi documento sigue pendiente')
    expect(calls.some((call) => call.method === 'POST')).toBe(false)
    await page.keyboard.press('Escape')
    await moveWithKeyboard(page, 'Mover el ticket 22 de Valeria Mamani', 'Nuevo', 'ArrowLeft')
    await expect.poll(() => calls.find((call) => call.path === '/tickets/22/status')?.body).toContain('nuevo')
  } else {
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
  }
})

test('staff: a public ticket, identity before the reset, answers and notes', async ({ page }) => {
  const calls = await mockStaff(page, { view: 'table' })
  await page.goto('/support')
  if (page.viewportSize()!.width < 640) await page.getByRole('button', { name: /^Filtros/ }).click()
  await page.getByLabel('Buscar', { exact: true }).fill('fecha')
  await expect.poll(() => calls.some((call) => call.search.get('search') === 'fecha')).toBe(true)
  await shots(page, 'staff-table')
  await page.getByRole('button', { name: 'Abrir ticket 21 de Valeria M.' }).press('Enter')
  const sheet = sheetOf(page)
  await expect(sheet.getByRole('region', { name: 'Lo que escribió la persona' })).toContainText('Sin verificar')
  const identity = sheet.getByRole('region', { name: 'Identidad y acceso' })
  await expect(identity.getByRole('link', { name: '72911111' })).toBeVisible()
  await expect(identity).toContainText('documento registrado: 9876543')
  const history = sheet.getByRole('list', { name: 'Historial' })
  await expect(history).toContainText('Se abrió la consulta')
  await expect(history).toContainText('Quedó a cargo de Rosa Registro')
  await expect(history).toContainText('Pasó a «En atención»')
  await expect(history).not.toContainText(/opened|assigned|moved|en_atencion/)
  await expect(identity.getByRole('link', { name: 'Ver su ficha' })).toHaveAttribute('href', '/students/41')
  await expect(identity.getByRole('button', { name: 'Restablecer acceso' })).toHaveCount(0)
  // Nothing can be attached for whoever asked without a session.
  await expect(sheet.getByRole('button', { name: 'Adjuntar' })).toHaveCount(0)
  await shots(page, 'staff-sheet-public')

  await identity.getByRole('checkbox', { name: 'Confirmé su identidad llamando al teléfono registrado' }).press('Space')
  await expect(identity).toContainText('Identidad confirmada por E2E Admin')
  await identity.getByRole('button', { name: 'Restablecer acceso' }).click()
  const confirmation = page.getByRole('alertdialog')
  await expect(confirmation).toContainText('fecha de nacimiento')
  expect(calls.some((call) => call.path.endsWith('/reset-access'))).toBe(false)
  await confirmation.getByRole('button', { name: 'Restablecer acceso' }).click()
  await expect(identity.getByRole('status')).toContainText('Acceso restablecido')

  await sheet.getByLabel('Nota interna').fill('Llamé y confirmó sus datos.')
  await sheet.getByRole('button', { name: 'Agregar nota' }).click()
  await expect(sheet.getByRole('list', { name: 'Notas internas' })).toContainText('Llamé y confirmó sus datos.')
  await sheet.getByLabel('Respuesta para el estudiante').fill('Te llamamos hoy.')
  await sheet.getByRole('button', { name: 'Responder y resolver' }).click()
  await expect.poll(() => calls.find((call) => call.path === '/tickets/21/messages')?.body).toContain('name="resolve"\r\n\r\ntrue')
  await expect(sheet).toContainText('Resuelto')
})

test('staff: never entered, disabled, and a portal ticket with its attachment', async ({ page }) => {
  await mockStaff(page, { view: 'table' })
  await page.goto('/support?ticket=23')
  const identity = sheetOf(page).getByRole('region', { name: 'Identidad y acceso' })
  await expect(identity).toContainText('su primera contraseña es su fecha de nacimiento')
  await expect(identity.getByRole('checkbox')).toHaveCount(0)
  await page.goto('/support?ticket=24')
  await expect(identity).toContainText('La cuenta está deshabilitada')
  await expect(identity.getByRole('button')).toHaveCount(0)
  await page.goto('/support?ticket=22')
  const sheet = sheetOf(page)
  await expect(sheet.getByRole('button', { name: 'Adjuntar' })).toBeVisible()
  await expect(sheet.getByRole('region', { name: 'Identidad y acceso' })).toHaveCount(0)
  await expect(sheet.getByRole('button', { name: 'Ver imagen foto.png' })).toBeVisible()
  await shots(page, 'staff-sheet-portal')
})

test('staff: categories and common answers, with the preview of the student', async ({ page }) => {
  const calls = await mockStaff(page)
  await page.goto('/support/settings')
  await expect(page.getByRole('group', { name: 'Acceso y contraseña' })).toContainText('Solo español')
  await shots(page, 'staff-settings')
  await page.getByRole('button', { name: 'Editar la categoría Acceso y contraseña' }).press('Enter')
  await expect(sheetOf(page).getByRole('checkbox', { name: 'Activa' })).toBeDisabled()
  await expect(sheetOf(page)).toContainText('No se puede desactivar')
  await sheetOf(page).getByRole('button', { name: 'Guardar categoría' }).click()
  await expect.poll(() => calls.find((call) => call.method === 'PUT')?.body).toContain('Acceso y contraseña')
  expect(calls.find((call) => call.method === 'PUT')!.body).not.toContain('"key"')

  await page.getByRole('button', { name: 'Editar la respuesta ¿Cuál es mi primera contraseña?' }).click()
  const preview = sheetOf(page).getByRole('region', { name: 'Cómo lo ve el estudiante' })
  await preview.getByRole('button', { name: 'Português' }).click()
  // Without Portuguese the Spanish text is what the student reads.
  await expect(preview).toContainText('¿Cuál es mi primera contraseña?')
  await sheetOf(page).getByLabel('Pregunta en portugués (opcional)').fill('Qual é a minha primeira senha?')
  await expect(preview).toContainText('Qual é a minha primeira senha?')
  await preview.getByText('Qual é a minha primeira senha?').click()
  await shots(page, 'staff-answer-editor')
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: 'Eliminar la respuesta ¿Cuál es mi primera contraseña?' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Eliminar' }).click()
  await expect(page.getByRole('group', { name: 'Acceso y contraseña' })).toContainText('Sin respuestas comunes.')
})

test('login: a refused send says why in place and keeps what the person wrote', async ({ page }) => {
  const { state } = await mockPublic(page)
  const detail = 'Ya enviaste 10 mensajes. Espera la respuesta o acércate a Registro.'
  await page.route((url) => ['/api/public/support/tickets', '/api/public/support/reply'].includes(url.pathname), (route) => (
    state.limited ? json(route, { detail }, 429) : route.fallback()
  ))
  state.limited = true
  await page.goto('/estudiante/login?ayuda=1')
  await page.getByLabel('Número de documento').fill('9876543')
  await page.getByLabel('Nombre completo').fill('Valeria Mamani')
  await page.getByLabel('Qué te pasa').fill('No puedo entrar.')
  await page.getByRole('button', { name: 'Enviar' }).click()
  await expect(page.getByRole('alert')).toHaveText(detail)
  await expect(page.getByLabel('Qué te pasa')).toHaveValue('No puedo entrar.')
  await expect(page.getByLabel('Número de documento')).toHaveValue('9876543')

  state.limited = false
  await page.getByRole('button', { name: 'Ya tengo un código' }).click()
  await page.getByLabel('Código de seguimiento').fill('K7QM-2FXA-9TRB-4WHD')
  await page.getByRole('button', { name: 'Ver respuestas' }).click()
  await page.getByLabel('Tu respuesta').fill('Sigo sin poder entrar.')
  state.limited = true
  await page.getByRole('button', { name: 'Responder' }).click()
  await expect(page.getByRole('alert')).toHaveText(detail)
  await expect(page.getByLabel('Tu respuesta')).toHaveValue('Sigo sin poder entrar.')
})

test('staff: resolving over an unread answer is refused, keeps the text and shows the answer', async ({ page }) => {
  await mockStaff(page, { view: 'table' })
  const sent: string[] = []
  let arrived = false
  const ticket = { ...makeStaffTickets()[1] }
  await page.route((url) => url.pathname.startsWith('/api/admin/support/tickets/22'), async (route) => {
    const request = route.request()
    if (request.method() === 'GET') return json(route, ticket)
    sent.push(request.postData() ?? '')
    if (arrived) return json(route, ticket)
    arrived = true
    ticket.messages = [...ticket.messages, { id: 60, from: 'student', body: 'Espera, tengo otra duda.', created_at: '2027-01-13T10:00:00' }]
    return json(route, { detail: 'El estudiante acaba de responder: léelo antes de cerrar' }, 409)
  })
  await page.goto('/support?ticket=22')
  const sheet = sheetOf(page)
  await sheet.getByLabel('Respuesta para el estudiante').fill('Listo, quedó resuelto.')
  await sheet.getByRole('button', { name: 'Responder y resolver' }).click()
  await expect(sheet.getByRole('alert')).toContainText('léelo antes de cerrar')
  await expect(sheet.getByRole('list', { name: 'Mensajes del ticket' })).toContainText('Espera, tengo otra duda.')
  await expect(sheet.getByLabel('Respuesta para el estudiante')).toHaveValue('Listo, quedó resuelto.')
  expect(sent[0]).toContain('name="last_message_id"\r\n\r\n2\r\n')
  await shots(page, 'fix-staff-unread-answer')
  await sheet.getByRole('button', { name: 'Responder y resolver' }).click()
  await expect.poll(() => sent.length).toBe(2)
  expect(sent[1]).toContain('name="last_message_id"\r\n\r\n60\r\n')
})

test('staff: several public questions are resolved from the table with one text', async ({ page }) => {
  await mockStaff(page, { view: 'table' })
  const sent: unknown[] = []
  await page.route((url) => url.pathname === '/api/admin/support/tickets/resolve', async (route) => {
    sent.push(route.request().postDataJSON())
    return json(route, { resolved: [21], refused: [{ id: 23, detail: 'El estudiante acaba de responder: léelo antes de cerrar' }] })
  })
  await page.goto('/support')
  // Only public questions still open can be chosen: not the portal one, nor the resolved one.
  await expect(page.getByRole('checkbox', { name: /^Elegir la consulta \d/ })).toHaveCount(2)
  await page.getByRole('checkbox', { name: 'Elegir las consultas sin sesión de esta página' }).click()
  await expect(page.getByRole('status').filter({ hasText: '2 elegida(s)' })).toBeVisible()
  await shots(page, 'fix-staff-group-chosen')
  await page.getByRole('button', { name: 'Resolver elegidas' }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog.getByRole('button', { name: 'Resolver', exact: true })).toBeDisabled()
  await dialog.getByLabel('Texto de cierre').fill('Pasa por Registro.')
  await shots(page, 'fix-staff-group-dialog')
  await dialog.getByRole('button', { name: 'Resolver', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Se resolvieron 1' })).toContainText('#23')
  expect(sent).toEqual([{ body: 'Pasa por Registro.', tickets: [{ id: 21, last_message_id: 1 }, { id: 23, last_message_id: 1 }] }])
  await expect(page.getByRole('button', { name: 'Resolver elegidas' })).toHaveCount(0)
})

test('staff: a resolved public question offers no confirmation, and the reset says it was spent', async ({ page }) => {
  await mockStaff(page, { view: 'table' })
  await page.goto('/support?ticket=21')
  const identity = sheetOf(page).getByRole('region', { name: 'Identidad y acceso' })
  await expect(identity).toContainText('vence a las 24 horas')
  await shots(page, 'fix-staff-identity')
  const resolved = { ...makeStaffTickets()[0], status: 'resuelto' as const }
  await page.route((url) => url.pathname === '/api/admin/support/tickets/21', (route) => json(route, resolved))
  await page.reload()
  await expect(identity).toContainText('llámala de nuevo')
  await expect(identity.getByRole('checkbox')).toHaveCount(0)
  await expect(identity.getByRole('button', { name: 'Restablecer acceso' })).toHaveCount(0)
})
