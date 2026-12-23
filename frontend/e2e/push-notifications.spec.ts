import { expect, test, type Page } from '@playwright/test'

import { es } from '../src/i18n/student/es'
import { ptBR } from '../src/i18n/student/pt-BR'
import { E2E_VAPID_PUBLIC_KEY, mockAuthenticatedDocente } from './support/api'
import { collidingMondaySchedule } from './support/fixtures'
import { E2E_ENDPOINT, IPHONE_UA, mockPushBrowser, pushState, rememberRegistration, type FakePushOptions } from './support/push'

// S5/S6/S8: history bells and pages of both portals, the «Activar notificaciones» control and the logout cleanup.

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

interface Notice {
  id: number
  title: string
  message: string
  notification_type: string
  url: string | null
  is_read: boolean
  created_at: string
}

const notice = (id: number, overrides: Partial<Notice> = {}): Notice => ({
  id,
  title: `Aviso ${id}`,
  message: `Mensaje ${id}`,
  notification_type: 'generic',
  url: null,
  is_read: false,
  created_at: '2026-11-10T14:30:00',
  ...overrides,
})

const teacherNotices = [
  notice(1, { title: 'Planilla de octubre publicada', message: 'Tu pago neto es Bs 3.043,20.', notification_type: 'billing_published', url: '/portal/planilla' }),
  notice(2, { title: 'Nuevo mensaje de Registro', message: 'Registro respondió tu consulta.', url: '/portal/chat' }),
  notice(3, { title: 'Aviso sin pantalla', message: 'Sin enlace.' }),
  notice(4, { title: 'Enlace de otro sitio', message: 'No debe enlazar.', url: 'https://evil.example/portal/x' }),
  notice(5, { title: 'Contrato anterior', message: 'Ya leído.', url: '/portal/profile', is_read: true }),
]

interface StudentMock {
  calls: { call: string; body: unknown; authorization: string | null }[]
  notices: Notice[]
}

async function mockStudent(page: Page, notices: Notice[] = [], extra: { publicKey?: string | null; lang?: 'es' | 'pt-BR' } = {}): Promise<StudentMock> {
  const mock: StudentMock = { calls: [], notices: notices.map((item) => ({ ...item })) }
  await page.addInitScript((lang) => {
    window.localStorage.setItem('student_token', 'e2e-student-token')
    if (lang) window.localStorage.setItem('sipad.student.lang', lang)
  }, extra.lang ?? null)
  await page.route((url) => url.pathname.startsWith('/api/'), async (route) => {
    const request = route.request()
    const pathname = new URL(request.url()).pathname
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    const method = request.method()
    if (method === 'GET' && pathname === '/api/student-portal/me') return json(studentProfile)
    if (method === 'GET' && pathname === '/api/student-portal/notifications') return json(mock.notices)
    if (method === 'GET' && pathname === '/api/student-portal/notifications/unread-count') return json({ count: mock.notices.filter((item) => !item.is_read).length })
    if (method === 'GET' && pathname === '/api/student-portal/push/public-key') return json({ public_key: extra.publicKey === undefined ? E2E_VAPID_PUBLIC_KEY : extra.publicKey })
    if (method !== 'GET' && pathname.startsWith('/api/student-portal/')) {
      mock.calls.push({ call: `${method} ${pathname}`, body: request.postDataJSON(), authorization: request.headers().authorization ?? null })
      const read = pathname.match(/\/notifications\/(\d+)\/read$/)
      if (read) mock.notices = mock.notices.map((item) => (item.id === Number(read[1]) ? { ...item, is_read: true } : item))
      if (pathname.endsWith('/notifications/read-all')) mock.notices = mock.notices.map((item) => ({ ...item, is_read: true }))
      return route.fulfill({ status: 204 })
    }
    return json({ detail: `Unmocked E2E request: ${method} ${pathname}` }, 404)
  })
  return mock
}

const noHorizontalOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

async function openTeacher(page: Page, path: string, options: Parameters<typeof mockAuthenticatedDocente>[3] = {}, push: FakePushOptions = {}) {
  await mockPushBrowser(page, push)
  const log = await mockAuthenticatedDocente(page, collidingMondaySchedule, [], options)
  await page.goto(path)
  return log
}

async function openStudent(page: Page, path: string, notices: Notice[] = [], push: FakePushOptions = {}, extra: Parameters<typeof mockStudent>[2] = {}) {
  await mockPushBrowser(page, push)
  const mock = await mockStudent(page, notices, extra)
  await page.goto(path)
  return mock
}

async function logoutTeacher(page: Page, projectName: string) {
  if (projectName === 'mobile-chromium') await page.getByRole('button', { name: 'Abrir menú de navegación' }).click()
  await page.getByRole('button', { name: 'Abrir menú de usuario' }).click()
  await page.getByRole('menuitem', { name: 'Cerrar Sesión' }).click()
}

// ─── Teacher ─────────────────────────────────────────────────────────────────

test.describe('Docente', () => {
  test('the notifications page links the items that have a screen and nothing else', async ({ page }) => {
    await openTeacher(page, '/portal/notifications', { notifications: teacherNotices, unreadNotifications: 4 })

    await expect(page.getByRole('button', { name: 'Notificaciones, 4 sin leer' })).toBeVisible()
    await expect(page.getByText('4 sin leer', { exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: /Planilla de octubre publicada/ })).toHaveAttribute('href', '/portal/planilla')
    await expect(page.getByRole('link', { name: /Nuevo mensaje de Registro/ })).toHaveAttribute('href', '/portal/chat')
    await expect(page.getByRole('link', { name: /Contrato anterior/ })).toHaveAttribute('href', '/portal/profile')
    // No link of its own, and never one that leaves the portal.
    await expect(page.getByRole('link', { name: /Aviso sin pantalla/ })).toHaveCount(0)
    await expect(page.getByRole('link', { name: /Enlace de otro sitio/ })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /Aviso sin pantalla/ })).toBeVisible()
    expect(await noHorizontalOverflow(page)).toBe(true)
  })

  test('opening an unread item marks it read and goes to its screen', async ({ page }) => {
    const log = await openTeacher(page, '/portal/notifications', { notifications: teacherNotices, unreadNotifications: 4 })

    await page.getByRole('link', { name: /Planilla de octubre publicada/ }).click()
    await expect(page).toHaveURL('/portal/planilla')
    await expect.poll(() => log.pushCalls.map((entry) => entry.call)).toContain('POST /api/portal/notifications/1/read')
  })

  test('an unread item without a link is marked read in place and «Marcar todo como leído» marks every item', async ({ page }) => {
    const log = await openTeacher(page, '/portal/notifications', { notifications: teacherNotices, unreadNotifications: 4 })

    await page.getByRole('button', { name: /Aviso sin pantalla/ }).click()
    await expect.poll(() => log.pushCalls.map((entry) => entry.call)).toContain('POST /api/portal/notifications/3/read')
    await expect(page).toHaveURL('/portal/notifications')

    await page.getByRole('button', { name: 'Marcar todo como leído' }).click()
    await expect.poll(() => log.pushCalls.map((entry) => entry.call)).toContain('POST /api/portal/notifications/read-all')
  })

  test('«Activar notificaciones» asks for the permission only after the tap and registers the teacher subscription', async ({ page }) => {
    const log = await openTeacher(page, '/portal/notifications', { notifications: teacherNotices })

    const enable = page.getByRole('button', { name: 'Activar notificaciones' })
    await expect(enable).toBeVisible()
    expect((await pushState(page)).asked).toBe(0)

    await enable.click()
    await expect(page.getByText('Las notificaciones están activadas en este dispositivo.')).toBeVisible()
    await expect(enable).toHaveCount(0)

    const state = await pushState(page)
    expect(state.asked).toBe(1)
    expect(state.subscribeCalls).toBe(1)
    // The server key reaches the browser as the 65 raw bytes of the uncompressed P-256 point.
    expect(state.serverKey).toHaveLength(65)
    expect(state.serverKey[0]).toBe(4)
    const post = log.pushCalls.filter((entry) => entry.call === 'POST /api/portal/push/subscriptions')
    expect(post).toHaveLength(1)
    expect(post[0].body).toEqual({ endpoint: E2E_ENDPOINT, keys: { p256dh: 'P256DH', auth: 'AUTH' } })
    expect(post[0].authorization).toBe('Bearer e2e-docente-token')
    expect(log.pushCalls.some((entry) => entry.call.includes('/api/student-portal/'))).toBe(false)
  })

  test('a denied prompt explains how to re-enable and registers nothing', async ({ page }) => {
    const log = await openTeacher(page, '/portal/notifications', {}, { prompt: 'denied' })

    await page.getByRole('button', { name: 'Activar notificaciones' }).click()
    await expect(page.getByText(/bloqueadas las notificaciones de este sitio/)).toBeVisible()
    await expect(page.getByText(/configuración del navegador/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Activar notificaciones' })).toHaveCount(0)
    expect(log.pushCalls).toEqual([])
  })

  test('a browser that already blocked notifications shows the explanation instead of the button', async ({ page }) => {
    await openTeacher(page, '/portal/notifications', {}, { permission: 'denied' })

    await expect(page.getByText(/bloqueadas las notificaciones de este sitio/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Activar notificaciones' })).toHaveCount(0)
    expect((await pushState(page)).asked).toBe(0)
  })

  test('an unsupported browser says so, and an iPhone tab explains the home screen install', async ({ page }) => {
    await openTeacher(page, '/portal/notifications', {}, { unsupported: true })
    await expect(page.getByText(/Este navegador no permite notificaciones/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Activar notificaciones' })).toHaveCount(0)
  })

  test.describe('on an iPhone', () => {
    test.use({ userAgent: IPHONE_UA })

    test('the control explains it needs the app installed (iOS 16.4+)', async ({ page }) => {
      await openTeacher(page, '/portal/notifications', {}, { unsupported: true })
      await expect(page.getByText(/pantalla de inicio \(iOS 16\.4 o superior\)/)).toBeVisible()
      await expect(page.getByRole('button', { name: 'Activar notificaciones' })).toHaveCount(0)
    })
  })

  test('without a service worker registration (development) the control says it is not available', async ({ page }) => {
    await openTeacher(page, '/portal/notifications', {}, { registration: false })
    await expect(page.getByText('Las notificaciones no están disponibles por ahora. Inténtalo más tarde.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Activar notificaciones' })).toHaveCount(0)
  })

  test('a server without VAPID keys is reported and nothing is registered', async ({ page }) => {
    const log = await openTeacher(page, '/portal/notifications', { pushPublicKey: null })
    await page.getByRole('button', { name: 'Activar notificaciones' }).click()
    await expect(page.getByText('Las notificaciones todavía no están configuradas en el servidor.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Activar notificaciones' })).toBeVisible()
    expect(log.pushCalls).toEqual([])
  })

  test('a device that already registered this teacher shows the control as activated', async ({ page }) => {
    await rememberRegistration(page, 'teacher', '42')
    await openTeacher(page, '/portal/notifications', {}, { permission: 'granted', subscribed: true })
    await expect(page.getByText('Las notificaciones están activadas en este dispositivo.')).toBeVisible()
  })

  test('logout deletes the teacher subscription of this device with the teacher token, and only that one', async ({ page }, testInfo) => {
    await rememberRegistration(page, 'teacher', '42')
    await rememberRegistration(page, 'student', '7')
    const log = await openTeacher(page, '/portal', {}, { permission: 'granted', subscribed: true })

    await logoutTeacher(page, testInfo.project.name)

    await expect(page).toHaveURL('/login')
    await expect.poll(() => log.pushCalls.map((entry) => entry.call)).toEqual(['DELETE /api/portal/push/subscriptions'])
    expect(log.pushCalls[0].body).toEqual({ endpoint: E2E_ENDPOINT })
    expect(log.pushCalls[0].authorization).toBe('Bearer e2e-docente-token')
    const stored = await page.evaluate(() => ({ teacher: localStorage.getItem('sipad.push.teacher'), student: localStorage.getItem('sipad.push.student'), token: localStorage.getItem('auth_token') }))
    expect(stored.teacher).toBeNull()
    expect(stored.student).not.toBeNull()
    expect(stored.token).toBeNull()
  })

  test('a failing subscription call does not stop the logout', async ({ page }, testInfo) => {
    await rememberRegistration(page, 'teacher', '42')
    await openTeacher(page, '/portal', {}, { permission: 'granted', subscribed: true })
    let attempts = 0
    await page.route('**/api/portal/push/subscriptions', (route) => {
      attempts += 1
      return route.fulfill({ status: 500, contentType: 'application/json', body: '{"detail":"boom"}' })
    })

    await logoutTeacher(page, testInfo.project.name)
    await expect(page).toHaveURL('/login')
    expect(await page.evaluate(() => localStorage.getItem('auth_token'))).toBeNull()
    await expect.poll(() => attempts).toBe(1)
  })
})

// ─── Student ─────────────────────────────────────────────────────────────────

const studentNotices = [
  notice(11, { title: 'Tu solicitud de rematrícula fue observada', message: 'Motivo: falta el comprobante de pago.', notification_type: 'reenrollment_observed', url: '/estudiante/rematricula' }),
  notice(12, { title: 'Documento migratorio aprobado', message: 'Tu documento fue aprobado.', notification_type: 'migration_approved', url: '/estudiante' }),
  notice(13, { title: 'Aviso general', message: 'Sin enlace propio.' }),
  notice(14, { title: 'Aviso ya leído', message: 'Leído.', url: '/estudiante/horario', is_read: true }),
  notice(15, { title: 'Enlace del portal docente', message: 'No debe enlazar.', url: '/portal/planilla' }),
]

test.describe('Estudiante', () => {
  test('the header bell shows the unread count and opens the history page', async ({ page }) => {
    await openStudent(page, '/estudiante', studentNotices)

    const bell = page.getByRole('link', { name: 'Notificaciones, 4 sin leer' })
    await expect(bell).toBeVisible()
    await expect(bell).toContainText('4')
    await bell.click()
    await expect(page).toHaveURL('/estudiante/notificaciones')
    await expect(page.getByRole('heading', { level: 1, name: 'Notificaciones' })).toBeVisible()
  })

  test('the bell without unread notices has no badge and caps the count at 9+', async ({ page }) => {
    await openStudent(page, '/estudiante', [])
    await expect(page.getByRole('link', { name: 'Notificaciones', exact: true })).toBeVisible()
    await expect(page.locator('.spn-badge')).toHaveCount(0)

    const many = Array.from({ length: 12 }, (_, index) => notice(100 + index))
    const other = await page.context().newPage()
    await mockPushBrowser(other)
    await mockStudent(other, many)
    await other.goto('/estudiante')
    await expect(other.getByRole('link', { name: 'Notificaciones, 12 sin leer' })).toContainText('9+')
  })

  test('the history lists every notice with its unread mark and links only inside /estudiante', async ({ page }) => {
    await openStudent(page, '/estudiante/notificaciones', studentNotices)

    await expect(page.getByText('4 sin leer', { exact: true })).toBeVisible()
    await expect(page.getByRole('list', { name: 'Notificaciones' }).getByRole('listitem')).toHaveCount(5)
    await expect(page.getByRole('link', { name: /Tu solicitud de rematrícula fue observada/ })).toHaveAttribute('href', '/estudiante/rematricula')
    await expect(page.getByText('Motivo: falta el comprobante de pago.')).toBeVisible()
    await expect(page.getByRole('link', { name: /Aviso ya leído/ })).toHaveAttribute('href', '/estudiante/horario')
    await expect(page.getByRole('link', { name: /Aviso general/ })).toHaveCount(0)
    await expect(page.getByRole('link', { name: /Enlace del portal docente/ })).toHaveCount(0)
    await expect(page.locator('.spn-pill')).toHaveCount(4)
    expect(await noHorizontalOverflow(page)).toBe(true)
  })

  test('opening an unread notice marks it read and goes to its screen; the badge follows', async ({ page }) => {
    const mock = await openStudent(page, '/estudiante/notificaciones', studentNotices)

    await page.getByRole('link', { name: /Documento migratorio aprobado/ }).click()
    await expect(page).toHaveURL('/estudiante')
    await expect.poll(() => mock.calls.map((entry) => entry.call)).toContain('POST /api/student-portal/notifications/12/read')
    await expect(page.getByRole('link', { name: 'Notificaciones, 3 sin leer' })).toBeVisible()
  })

  test('marking one notice in place and then all of them empties the unread count', async ({ page }) => {
    const mock = await openStudent(page, '/estudiante/notificaciones', studentNotices)

    await page.getByRole('button', { name: /Aviso general/ }).click()
    await expect(page.getByText('3 sin leer', { exact: true })).toBeVisible()
    expect(mock.calls.map((entry) => entry.call)).toContain('POST /api/student-portal/notifications/13/read')

    await page.getByRole('button', { name: 'Marcar todo como leído' }).click()
    await expect(page.getByText('Todas leídas', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Marcar todo como leído' })).toHaveCount(0)
    await expect(page.locator('.spn-pill')).toHaveCount(0)
    expect(mock.calls.map((entry) => entry.call)).toContain('POST /api/student-portal/notifications/read-all')
    await expect(page.getByRole('link', { name: 'Notificaciones', exact: true })).toBeVisible()
  })

  test('the header with the bell and the history page fit a 320px screen', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile-chromium', 'Mobile layout')
    await page.setViewportSize({ width: 320, height: 640 })
    await openStudent(page, '/estudiante/notificaciones', studentNotices)
    await expect(page.getByRole('link', { name: 'Notificaciones, 4 sin leer' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Cuenta de Valeria Mamani' })).toBeVisible()
    expect(await noHorizontalOverflow(page)).toBe(true)
    const bell = await page.getByRole('link', { name: 'Notificaciones, 4 sin leer' }).boundingBox()
    expect(bell?.width ?? 0).toBeGreaterThanOrEqual(36)
    expect((bell?.x ?? 0) + (bell?.width ?? 0)).toBeLessThanOrEqual(320)
  })

  test('an empty history says so', async ({ page }) => {
    await openStudent(page, '/estudiante/notificaciones', [])
    await expect(page.getByText(es['notifications.empty'])).toBeVisible()
    await expect(page.getByText(es['notifications.emptyText'])).toBeVisible()
  })

  test('«Activar notificaciones» asks only after the tap and registers the student subscription', async ({ page }) => {
    const mock = await openStudent(page, '/estudiante/notificaciones', studentNotices)

    const enable = page.getByRole('button', { name: 'Activar notificaciones' })
    await expect(enable).toBeVisible()
    expect((await pushState(page)).asked).toBe(0)
    await enable.click()
    await expect(page.getByText(es['push.active'])).toBeVisible()

    const post = mock.calls.filter((entry) => entry.call === 'POST /api/student-portal/push/subscriptions')
    expect(post).toHaveLength(1)
    expect(post[0].body).toEqual({ endpoint: E2E_ENDPOINT, keys: { p256dh: 'P256DH', auth: 'AUTH' } })
    expect(post[0].authorization).toBe('Bearer e2e-student-token')
    expect((await pushState(page)).serverKey).toHaveLength(65)
  })

  test('a denied prompt shows the blocked explanation in «tú» form and registers nothing', async ({ page }) => {
    const mock = await openStudent(page, '/estudiante/notificaciones', [], { prompt: 'denied' })
    await page.getByRole('button', { name: 'Activar notificaciones' }).click()
    await expect(page.getByText(es['push.blocked'])).toBeVisible()
    expect(mock.calls).toEqual([])
  })

  test('an unsupported browser and an iPhone tab get their own explanation', async ({ page }) => {
    await openStudent(page, '/estudiante/notificaciones', [], { unsupported: true })
    await expect(page.getByText(es['push.unsupported'])).toBeVisible()
    await expect(page.getByRole('button', { name: 'Activar notificaciones' })).toHaveCount(0)
  })

  test.describe('on an iPhone', () => {
    test.use({ userAgent: IPHONE_UA })

    test('the control explains it needs the app installed (iOS 16.4+), in both languages', async ({ page }) => {
      await openStudent(page, '/estudiante/notificaciones', [], { unsupported: true })
      await expect(page.getByText(es['push.ios'])).toBeVisible()
      await expect(page.getByText(/iOS 16\.4/)).toBeVisible()
    })

    test('…in Portuguese when the portal is in pt-BR', async ({ page }) => {
      await openStudent(page, '/estudiante/notificaciones', [], { unsupported: true }, { lang: 'pt-BR' })
      await expect(page.getByText(ptBR['push.ios'])).toBeVisible()
    })
  })

  test('development build: the control says it is not available', async ({ page }) => {
    await openStudent(page, '/estudiante/notificaciones', [], { registration: false })
    await expect(page.getByText(es['push.unavailable'])).toBeVisible()
  })

  test('the portal in pt-BR shows the bell, the page and the control in Portuguese', async ({ page }) => {
    await openStudent(page, '/estudiante/notificaciones', studentNotices, {}, { lang: 'pt-BR' })
    await expect(page.getByRole('link', { name: ptBR['notifications.bell.unread'].replace('{count}', '4') })).toBeVisible()
    await expect(page.getByRole('heading', { level: 1, name: ptBR['notifications.title'] })).toBeVisible()
    await expect(page.getByRole('button', { name: ptBR['push.enable'] })).toBeVisible()
    await expect(page.getByRole('button', { name: ptBR['notifications.markAll'] })).toBeVisible()
  })

  test('logout deletes the student subscription of this device with the student token, and only that one', async ({ page }) => {
    await rememberRegistration(page, 'student', '7')
    await rememberRegistration(page, 'teacher', '42')
    const mock = await openStudent(page, '/estudiante', [], { permission: 'granted', subscribed: true })

    await page.getByRole('button', { name: 'Cuenta de Valeria Mamani' }).click()
    await page.getByRole('menuitem', { name: 'Salir' }).click()

    await expect(page).toHaveURL('/estudiante/login')
    await expect.poll(() => mock.calls.map((entry) => entry.call)).toEqual(['DELETE /api/student-portal/push/subscriptions'])
    expect(mock.calls[0].body).toEqual({ endpoint: E2E_ENDPOINT })
    expect(mock.calls[0].authorization).toBe('Bearer e2e-student-token')
    const stored = await page.evaluate(() => ({ teacher: localStorage.getItem('sipad.push.teacher'), student: localStorage.getItem('sipad.push.student'), token: localStorage.getItem('student_token') }))
    expect(stored.student).toBeNull()
    expect(stored.teacher).not.toBeNull()
    expect(stored.token).toBeNull()
  })

  test('a device that never opted in sends no DELETE on logout', async ({ page }) => {
    const mock = await openStudent(page, '/estudiante', [])
    await page.getByRole('button', { name: 'Cuenta de Valeria Mamani' }).click()
    await page.getByRole('menuitem', { name: 'Salir' }).click()
    await expect(page).toHaveURL('/estudiante/login')
    expect(mock.calls).toEqual([])
  })
})
