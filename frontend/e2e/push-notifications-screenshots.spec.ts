import { test, type Page } from '@playwright/test'

import { E2E_VAPID_PUBLIC_KEY } from './support/api'
import { mockPushBrowser, rememberRegistration, type FakePushOptions } from './support/push'

// Visual review aid, not a regression test: runs only with PUSH_UI_SHOTS_DIR=<absolute directory>.
const outDir = process.env.PUSH_UI_SHOTS_DIR

const notices = [
  { id: 1, title: 'Tu solicitud de rematrícula fue observada', message: 'Motivo: falta el comprobante de pago de la cuota de enero.', notification_type: 'reenrollment_observed', url: '/estudiante/rematricula', is_read: false, created_at: '2026-11-10T14:30:00' },
  { id: 2, title: 'Documento migratorio aprobado', message: 'Tu documento fue aprobado por Registro.', notification_type: 'migration_approved', url: '/estudiante', is_read: false, created_at: '2026-11-09T09:05:00' },
  { id: 3, title: 'Se abrió la rematrícula I/2027', message: 'Puedes enviar tu solicitud hasta el 25 de enero.', notification_type: 'window_opened', url: '/estudiante/rematricula', is_read: true, created_at: '2026-11-02T08:00:00' },
]

const STATES: [string, FakePushOptions, boolean][] = [
  ['idle', {}, false],
  ['active', { permission: 'granted', subscribed: true }, true],
  ['blocked', { permission: 'denied' }, false],
  ['ios', { unsupported: true, iphone: true }, false],
  ['unavailable', { registration: false }, false],
]

async function mock(page: Page) {
  await page.addInitScript(() => window.localStorage.setItem('student_token', 'e2e-student-token'))
  await page.route((url) => url.pathname.startsWith('/api/'), async (route) => {
    const pathname = new URL(route.request().url()).pathname
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    if (pathname === '/api/student-portal/me') return json({ id: 7, document_number: '9876543', document_type: 'CI', first_names: 'Valeria', last_names: 'Mamani', full_name: 'Valeria Mamani', is_foreign: false, must_change_password: false })
    if (pathname === '/api/student-portal/notifications') return json(notices)
    if (pathname === '/api/student-portal/notifications/unread-count') return json({ count: 2 })
    if (pathname === '/api/student-portal/push/public-key') return json({ public_key: E2E_VAPID_PUBLIC_KEY })
    return route.fulfill({ status: 404, contentType: 'application/json', body: '{"detail":"Unmocked"}' })
  })
}

for (const theme of ['light', 'dark'] as const) {
  test(`student bell, history page and opt-in states, ${theme}`, async ({ page }, testInfo) => {
    test.skip(!outDir, 'Set PUSH_UI_SHOTS_DIR to capture the student notifications UI')
    test.setTimeout(120_000)
    const device = testInfo.project.name === 'mobile-chromium' ? 'mobile' : 'desktop'

    for (const [name, options, remembered] of STATES) {
      const fresh = await page.context().newPage()
      await fresh.addInitScript((value) => window.localStorage.setItem('sipad-theme', value), theme)
      await mockPushBrowser(fresh, options)
      await mock(fresh)
      if (remembered) await rememberRegistration(fresh, 'student', '7')
      await fresh.goto('/estudiante/notificaciones')
      await fresh.waitForLoadState('networkidle')
      await fresh.waitForTimeout(500)
      await fresh.screenshot({ path: `${outDir}/student-notifications-${name}-${theme}-${device}.png`, fullPage: true })
      if (name === 'idle') {
        await fresh.goto('/estudiante')
        await fresh.waitForLoadState('networkidle')
        await fresh.waitForTimeout(500)
        await fresh.screenshot({ path: `${outDir}/student-header-bell-${theme}-${device}.png` })
      }
      await fresh.close()
    }
  })
}
