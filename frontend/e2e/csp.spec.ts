import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'

import { expect, test as base, type APIRequestContext, type Page } from '@playwright/test'

import { authenticateAdmin } from './support/admin'
import { mockAuthenticatedDocente, mockInvalidCredentials } from './support/api'
import { FakeChatApi, PNG_BYTES } from './support/chat'
import { collidingMondaySchedule } from './support/fixtures'

// phase2 S2: the Content-Security-Policy is ENFORCED. These flows run the production build behind the real deploy/nginx
// config (frontend/e2e/support/csp-run.sh) and must finish with zero `securitypolicyviolation` events and zero CSP console
// errors. The dev server cannot send the header, so every test skips itself there.

const EXAMS_ORIGIN = 'https://examenes.upds-cobija.cloud'
const PDF = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF'

interface Watch {
  violations: string[]
  consoleErrors: string[]
  /** For a test that provokes a violation on purpose: returns what was seen and clears it. */
  take: () => { violations: string[]; consoleErrors: string[] }
}

/** Collects every CSP violation of the page (events and console), across navigations. */
async function watchCsp(page: Page): Promise<Watch> {
  const watch: Watch = {
    violations: [],
    consoleErrors: [],
    take() {
      const seen = { violations: [...watch.violations], consoleErrors: [...watch.consoleErrors] }
      watch.violations.length = 0
      watch.consoleErrors.length = 0
      return seen
    },
  }
  await page.exposeBinding('__cspViolation', (_source, text: string) => {
    watch.violations.push(text)
  })
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      const report = (window as unknown as { __cspViolation?: (text: string) => void }).__cspViolation
      report?.(`${event.disposition} ${event.effectiveDirective} blocked=${event.blockedURI} at ${event.documentURI} (${event.sourceFile}:${event.lineNumber})`)
    })
  })
  page.on('console', (message) => {
    if (/content security policy|refused to (load|execute|apply|connect|frame|create|evaluate)/i.test(message.text())) watch.consoleErrors.push(message.text())
  })
  return watch
}

const test = base.extend<{ csp: Watch }>({
  csp: [
    async ({ page }, use) => {
      const watch = await watchCsp(page)
      await use(watch)
      expect(watch.violations, 'securitypolicyviolation events').toEqual([])
      expect(watch.consoleErrors, 'CSP console errors').toEqual([])
    },
    { auto: true },
  ],
})

test.beforeEach(() => {
  test.skip(!process.env.CSP_BASE_URL, 'serves the production build behind the real nginx: run frontend/e2e/support/csp-run.sh')
})

const desktopOnly = (testInfo: { project: { name: string } }) => test.skip(testInfo.project.name !== 'desktop-chromium', 'One browser is enough for this flow')

/** Staff API fallback: whatever a page asks that the test did not mock answers a plain 404. */
async function mockApiFallback(page: Page) {
  await page.route((url) => url.pathname.startsWith('/api/'), (route) => route.fulfill({ status: 404, json: { detail: 'Unmocked E2E request' } }))
}

async function appHasMounted(page: Page) {
  await expect(page.locator('#sipad-launch')).toHaveCount(0, { timeout: 30_000 })
}

function parsePolicy(value: string): Map<string, string[]> {
  const policy = new Map<string, string[]>()
  for (const directive of value.split(';').map((part) => part.trim()).filter(Boolean)) {
    const [name, ...sources] = directive.split(/\s+/)
    policy.set(name, sources)
  }
  return policy
}

// ---- the header itself ---------------------------------------------------------------------------------------------

test.describe('the header', () => {
  async function assetPath(request: APIRequestContext): Promise<string> {
    const html = await (await request.get('/')).text()
    return /src="(\/assets\/[^"]+\.js)"/.exec(html)![1]
  }

  test('every kind of response carries the enforced policy: pages, SPA routes, assets, worker, manifest, offline page, icons and errors', async ({ request }, testInfo) => {
    desktopOnly(testInfo)
    const paths = [
      '/',
      '/login',
      '/estudiante/login',
      '/verificar/rematricula/abc.def',
      '/sw.js',
      '/manifest.webmanifest',
      '/offline.html',
      '/icons/icon-192.png',
      '/theme-init.js',
      await assetPath(request),
      '/assets/missing-file.js',
      '/health',
    ]
    for (const path of paths) {
      const response = await request.get(path)
      const headers = response.headers()
      expect(headers['content-security-policy-report-only'], `${path} must not be report-only`).toBeUndefined()
      const policy = parsePolicy(headers['content-security-policy'] ?? '')
      expect(policy.get('script-src'), `${path} script-src`).toEqual(["'self'"])
      expect(policy.get('default-src'), `${path} default-src`).toEqual(["'self'"])
      expect(policy.get('frame-ancestors'), `${path} frame-ancestors`).toEqual(["'none'"])
      expect(policy.get('report-uri'), `${path} report-uri`).toEqual(['/api/csp-reports'])
      expect(policy.get('report-to'), `${path} report-to`).toEqual(['csp-endpoint'])
      expect(policy.get('connect-src'), `${path} connect-src`).toEqual(["'self'", EXAMS_ORIGIN])
      expect(headers['reporting-endpoints'], `${path} reporting-endpoints`).toBe('csp-endpoint="/api/csp-reports"')
      expect(headers['x-content-type-options'], `${path} nosniff`).toBe('nosniff')
      expect(headers['x-frame-options'], `${path} x-frame-options`).toBe('DENY')
    }
  })

  test('the pages ship no inline script: every <script> is an external same-origin file', async ({ request }, testInfo) => {
    desktopOnly(testInfo)
    for (const path of ['/', '/offline.html']) {
      const html = await (await request.get(path)).text()
      const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)]
      expect(scripts.length, `${path} has scripts`).toBeGreaterThan(0)
      for (const [, attributes, body] of scripts) {
        expect(attributes, `${path}: <script${attributes}>`).toMatch(/\bsrc="\/[^"/][^"]*"/)
        expect(body.trim(), `${path}: inline script body`).toBe('')
      }
      expect(html, `${path} inline event handlers`).not.toMatch(/\son[a-z]+\s*=/i)
      expect(html, `${path} javascript: URLs`).not.toMatch(/javascript:/i)
    }
  })

  test('a script injected into the page is blocked (enforced, not report-only) and the browser says so', async ({ page, csp }) => {
    await page.goto('/login')
    await appHasMounted(page)

    await page.evaluate(() => {
      const script = document.createElement('script')
      script.textContent = 'window.__injected = true'
      document.head.append(script)
    })

    expect(await page.evaluate(() => (window as unknown as { __injected?: boolean }).__injected)).toBeUndefined()
    await expect.poll(() => csp.violations.length).toBeGreaterThan(0)
    const seen = csp.take()
    expect(seen.violations.join('\n')).toMatch(/^enforce script-src-elem blocked=inline /m)
  })

  test('the violation sink answers through nginx: 202 from the backend, 204 for a body over 8 KB, 429 when flooded', async ({ request }, testInfo) => {
    desktopOnly(testInfo)
    const report = { 'csp-report': { 'document-uri': 'https://sipad.example.test/login', 'violated-directive': 'script-src-elem', 'blocked-uri': 'inline' } }
    const send = (data: string) => request.post('/api/csp-reports', { data, headers: { 'Content-Type': 'application/csp-report' } })

    const small = await send(JSON.stringify(report))
    expect(small.status()).toBe(202) // the stub backend's answer: the request reached the backend through nginx
    expect(small.headers()['content-security-policy']).toContain("script-src 'self'")

    const oversized = await send(JSON.stringify({ ...report, pad: 'x'.repeat(9 * 1024) }))
    expect(oversized.status()).toBe(204) // nginx answers it itself, the backend never sees it
    expect(await oversized.text()).toBe('')

    const statuses = await Promise.all(Array.from({ length: 150 }, () => send(JSON.stringify(report)).then((response) => response.status())))
    expect(statuses).toContain(429)
    expect(statuses.filter((status) => status === 202).length).toBeGreaterThanOrEqual(30)
    const limited = await send(JSON.stringify(report))
    expect(limited.status()).toBe(429)
    expect(limited.headers()['retry-after']).toBe('60')
  })
})

// ---- staff ---------------------------------------------------------------------------------------------------------

test('staff login: the page, the keyboard flow and a rejected password', async ({ page }) => {
  await mockInvalidCredentials(page)
  await page.goto('/login')
  await appHasMounted(page)

  await page.getByRole('textbox', { name: 'Cédula de Identidad' }).fill('12345678')
  await page.getByLabel('Contraseña', { exact: true }).fill('wrong-password')
  await page.getByRole('button', { name: 'Mostrar contraseña' }).click()
  await page.getByRole('button', { name: 'Ingresar al Sistema' }).click()

  await expect(page.getByRole('alert')).toHaveText('CI o contraseña incorrectos.')
})

test('staff dashboard and planilla open with their lazy chunks, fonts and styles', async ({ page }) => {
  await mockApiFallback(page)
  await authenticateAdmin(page)

  await page.goto('/')
  await appHasMounted(page)
  await expect(page.locator('header').first()).toBeVisible()
  await page.waitForLoadState('networkidle')

  await page.goto('/planilla')
  await appHasMounted(page)
  await page.waitForLoadState('networkidle')
  await expect(page).toHaveURL(/\/planilla/)
})

test('theme toggle: the menu chunk, the saved theme and the class on <html> after a reload', async ({ page }) => {
  await mockApiFallback(page)
  await authenticateAdmin(page)
  await page.goto('/')
  await appHasMounted(page)

  await page.getByRole('button', { name: /^Tema:/ }).first().click()
  await page.getByRole('menuitemradio', { name: 'Tema: Oscuro' }).click()
  await expect(page.locator('html')).toHaveClass(/dark/)
  expect(await page.evaluate(() => localStorage.getItem('sipad-theme'))).toBe('dark')

  await page.reload()
  await expect(page.locator('html')).toHaveClass(/dark/)
  await appHasMounted(page)
  await page.getByRole('button', { name: /^Tema:/ }).first().click()
  await page.getByRole('menuitemradio', { name: 'Tema: Claro' }).click()
  await expect(page.locator('html')).not.toHaveClass(/dark/)
})

test('weekly schedule: «Exportar Imagen» (html-to-image) and «Exportar PDF» download', async ({ page }) => {
  await mockAuthenticatedDocente(page, collidingMondaySchedule)
  await page.route('**/api/portal/schedule/pdf', (route) => route.fulfill({ status: 200, contentType: 'application/pdf', body: PDF }))
  await page.goto('/portal/schedule')
  await appHasMounted(page)
  await page.getByRole('button', { name: 'Grilla Semanal' }).click()

  const image = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Exportar Imagen' }).click()
  expect((await image).suggestedFilename()).toMatch(/^horario_.*\.png$/)

  const pdf = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Exportar PDF' }).click()
  expect((await pdf).suggestedFilename()).toMatch(/\.pdf$/)
})

test('staff chat: an attachment is previewed from a blob: image', async ({ page }) => {
  const chat = new FakeChatApi()
  await chat.install(page, 'docente')
  await page.goto('/portal/chat')
  await appHasMounted(page)

  await page.getByRole('textbox', { name: 'Escribir mensaje' }).fill('Hola, adjunto mi carnet')
  await page.getByTestId('chat-file-input').setInputFiles({ name: 'carnet.png', mimeType: 'image/png', buffer: PNG_BYTES })
  await page.getByRole('button', { name: 'Enviar mensaje' }).click()
  const log = page.getByRole('log', { name: 'Mensajes de la conversación' })
  await expect(log.getByRole('button', { name: 'Ver imagen carnet.png' })).toBeVisible()

  await log.getByRole('button', { name: 'Ver imagen carnet.png' }).click()
  const image = page.getByRole('dialog').getByRole('img', { name: 'carnet.png' })
  await expect(image).toBeVisible()
  await expect(image).toHaveAttribute('src', /^blob:/)
  expect(await image.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth > 0)).toBe(true)
})

test('PDF preview in the migration review: the blob: <object> is allowed', async ({ page }, testInfo) => {
  desktopOnly(testInfo)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.addInitScript(() => Object.defineProperty(navigator, 'pdfViewerEnabled', { value: true, configurable: true }))
  await mockApiFallback(page)
  await authenticateAdmin(page)
  const root = '/api/admin/migration-documents'
  const document = {
    id: 101, status: 'en_revision', effective_status: 'en_revision', alternative: 'visto_fronterizo', alternative_label: 'Tarjeta vecinal fronteriza (visto fronterizo)',
    original_name: 'tarjeta-ferreira.pdf', content_type: 'application/pdf', size_bytes: 2_202_009, rejection_reason: null, expires_on: null,
    created_at: '2026-12-14T10:30:00', reviewed_at: null, reviewed_by_name: null, waiting_since: '2026-12-14T10:30:00',
    student: { id: 1101, full_name: 'Ana Carolina Ferreira Souza', document_number: 'FX512093', nationality: 'Brasil', career: 'Medicina', semester: 3 },
    reenrollment: { request_status: null, blocked_by_migration: false }, payment: { status: 'al_dia' }, previous_submissions: [],
  }
  await page.route((url) => url.pathname.startsWith(root), (route) => {
    const path = new URL(route.request().url()).pathname.slice(root.length)
    if (path === '/review-queue') {
      return route.fulfill({ json: { items: [document], total: 1, page: 1, page_size: 50, counts: { en_revision: 1, rechazado: 0, aprobado: 0, por_vencer: 0, vencido: 0 } } })
    }
    if (path === '/submissions/101/file') return route.fulfill({ status: 200, contentType: 'application/pdf', body: PDF })
    return route.fulfill({ status: 404, json: { detail: 'Unmocked E2E request' } })
  })

  await page.goto('/migration-documents')
  const object = page.locator('object[type="application/pdf"]')
  await expect(object).toHaveAttribute('data', /^blob:/, { timeout: 30_000 })
  await expect(object).toBeVisible()
  await page.waitForTimeout(1500) // the browser's PDF viewer loads inside the object: give a violation time to show
})

// ---- student -------------------------------------------------------------------------------------------------------

test('student login and portal', async ({ page }) => {
  await page.route((url) => url.pathname.startsWith('/api/'), (route) => route.fulfill({ status: 401, json: { detail: 'Documento o contraseña incorrectos.' } }))
  await page.goto('/estudiante/login')
  await appHasMounted(page)
  await page.locator('#student-document').fill('9876543')
  await page.locator('input[type="password"]').first().fill('wrong-password')
  await page.locator('form button[type="submit"]').first().click()
  await expect(page.getByRole('alert')).toBeVisible()

  const profile = {
    id: 7, document_number: '9876543', document_type: 'CI', first_names: 'Valeria', last_names: 'Mamani', full_name: 'Valeria Mamani',
    is_foreign: false, must_change_password: false,
  }
  await page.addInitScript(() => localStorage.setItem('student_token', 'e2e-student-token'))
  await page.route((url) => url.pathname.startsWith('/api/'), (route) => {
    const path = new URL(route.request().url()).pathname
    return path === '/api/student-portal/me' ? route.fulfill({ json: profile }) : route.fulfill({ status: 404, json: { detail: 'Unmocked E2E request' } })
  })
  await page.goto('/estudiante')
  await expect(page.getByRole('button', { name: 'Cuenta de Valeria Mamani' })).toBeVisible()
  await page.waitForLoadState('networkidle')
})

test('public receipt verification page (/verificar/rematricula/<token>)', async ({ page }) => {
  const token = 'MTIz.c2lnbmF0dXJl'
  await page.route((url) => url.pathname === `/api/public/reenrollment-receipts/${token}`, (route) =>
    route.fulfill({
      json: {
        valid: true, term: 'I/2027', student: { full_name: 'Valeria Mamani', document_number: '9876543' }, target_semester: 4,
        main_group: { code: 'M-02', shift: 'M' }, completed_at: '2027-01-14T10:00:00',
        subjects: { regular: [{ code: 'FUN 0400', name: 'Fisiología II' }], recursado: [], pendiente: [] },
        plans: { semester: { category: 'desafio', label: 'Beca Desafío', cuota: 1320, cuotas: 5, total: 6600, counted_subjects: 1 }, reprobadas: null },
        verification_code: 'A7K2-9QXM',
      },
    }),
  )
  await page.goto(`/verificar/rematricula/${token}`)

  await expect(page.locator('.rv-hero[data-state="valid"]').getByRole('heading', { name: 'Comprobante válido' })).toBeVisible()
})

// ---- the exam system -----------------------------------------------------------------------------------------------

test.describe('exams handoff (probeExamsOrigin does a no-cors fetch to the exam system origin)', () => {
  async function mockExams(page: Page, handoffUrl: string) {
    await page.route(`${EXAMS_ORIGIN}/**`, (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<h1>Sistema de exámenes</h1>' }))
    await mockApiFallback(page)
    await page.route('**/api/integrations/exams/handoff', (route) => route.fulfill({ json: { url: handoffUrl } }))
    await authenticateAdmin(page)
  }

  test('the staff handoff reaches the exam system: the probe is allowed by connect-src', async ({ page }) => {
    await mockExams(page, `${EXAMS_ORIGIN}/sso#ticket=e2e`)
    await page.goto('/examenes')

    await expect(page).toHaveURL(`${EXAMS_ORIGIN}/sso#ticket=e2e`)
    await expect(page.getByRole('heading', { name: 'Sistema de exámenes' })).toBeVisible()
  })

  test('the student handoff reaches the exam system too', async ({ page }) => {
    await page.route(`${EXAMS_ORIGIN}/**`, (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<h1>Sistema de exámenes</h1>' }))
    await page.addInitScript(() => localStorage.setItem('student_token', 'e2e-student-token'))
    await page.route((url) => url.pathname.startsWith('/api/'), (route) => {
      const path = new URL(route.request().url()).pathname
      if (path === '/api/student-portal/me') {
        return route.fulfill({ json: { id: 7, document_number: '9876543', document_type: 'CI', first_names: 'Valeria', last_names: 'Mamani', full_name: 'Valeria Mamani', is_foreign: false, must_change_password: false } })
      }
      if (path === '/api/student-portal/exams/handoff') return route.fulfill({ json: { url: `${EXAMS_ORIGIN}/sso#ticket=e2e` } })
      return route.fulfill({ status: 404, json: { detail: 'Unmocked E2E request' } })
    })
    await page.goto('/estudiante/examenes')

    await expect(page).toHaveURL(`${EXAMS_ORIGIN}/sso#ticket=e2e`)
  })

  test('only the exam system origin is allowed: any other origin is blocked by connect-src', async ({ page, csp }) => {
    await mockExams(page, 'https://other-origin.example.test/sso#ticket=e2e')
    await page.goto('/examenes')

    await expect(page.getByRole('alert')).toContainText('El sistema de exámenes no está disponible en este momento')
    await expect(page).toHaveURL('/examenes')
    expect(csp.take().violations.join('\n')).toMatch(/^enforce connect-src blocked=https:\/\/other-origin\.example\.test\//m)
  })
})

// ---- the PWA -------------------------------------------------------------------------------------------------------

async function waitForControllingWorker(page: Page) {
  await page.evaluate(() => navigator.serviceWorker.ready)
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)), { timeout: 20_000 }).toBe(true)
}

test('PWA: the worker installs and takes control, and a new version shows the update prompt', async ({ page }, testInfo) => {
  desktopOnly(testInfo)
  const dist = process.env.CSP_E2E_DIST
  test.skip(!dist, 'csp-run.sh exports CSP_E2E_DIST: the served build, which this test changes to publish a "new version"')
  await page.route((url) => url.pathname.startsWith('/api/'), (route) => route.fulfill({ status: 404, json: { detail: 'Unmocked E2E request' } }))
  await page.goto('/login')
  await appHasMounted(page)
  await waitForControllingWorker(page)

  // A deploy that changes the worker: the next check for an update finds other bytes, installs them and waits.
  const worker = join(dist!, 'sw.js')
  const original = readFileSync(worker, 'utf8')
  try {
    writeFileSync(worker, `${original}\n// e2e: a newer version\n`)
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready
      await registration.update()
    })

    await expect(page.getByText('Hay una nueva versión de UPDS Cobija')).toBeVisible({ timeout: 20_000 })
    const reloaded = page.waitForEvent('load')
    await page.getByRole('button', { name: 'Actualizar' }).click()
    await reloaded
    await appHasMounted(page)
  } finally {
    writeFileSync(worker, original)
  }
})

test('PWA: offline, the shell serves /offline.html with its saved theme from the worker cache, scripts included', async ({ page, context }, testInfo) => {
  desktopOnly(testInfo)
  await page.addInitScript(() => localStorage.setItem('sipad-theme', 'dark'))
  await page.route((url) => url.pathname.startsWith('/api/'), (route) => route.fulfill({ status: 404, json: { detail: 'Unmocked E2E request' } }))
  await page.goto('/login')
  await appHasMounted(page)
  await waitForControllingWorker(page)

  await context.setOffline(true)
  await page.goto('/estudiante/login', { waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('heading', { name: 'Sin conexión' })).toBeVisible()
  await expect(page.locator('html')).toHaveClass(/dark/) // the theme script of the offline page ran from the cache
  const reload = page.waitForEvent('framenavigated')
  await page.getByRole('button', { name: 'Reintentar' }).click() // and so did its retry script
  await reload
  await context.setOffline(false)
})

test('PWA: /offline.html opens online, applies the saved theme and retries', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('sipad-theme', 'dark'))
  await page.goto('/offline.html')

  await expect(page.getByRole('heading', { name: 'Sin conexión' })).toBeVisible()
  await expect(page.locator('html')).toHaveClass(/dark/)
  const reload = page.waitForEvent('load')
  await page.getByRole('button', { name: 'Reintentar' }).click()
  await reload
})

// ---- the launch screen ---------------------------------------------------------------------------------------------

test('launch screen: the theme applies before the bundle and «Reintentar» appears after 12 s, both from files', async ({ page }) => {
  await page.clock.install()
  await page.addInitScript(() => localStorage.setItem('sipad-theme', 'dark'))
  let release: () => void = () => {}
  const released = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route((url) => /^\/assets\/index-[^/]+\.js$/.test(url.pathname), async (route) => {
    await released
    await route.continue()
  })

  await page.goto('/', { waitUntil: 'commit' })
  await expect(page.locator('#sipad-launch')).toBeVisible()
  await expect(page.locator('html')).toHaveClass(/dark/)
  await expect(page.locator('#sipad-launch')).toHaveCSS('background-color', 'rgb(5, 13, 23)')
  await expect(page.locator('#sipad-launch-retry')).toBeHidden()

  await page.clock.fastForward(12_500)
  await expect(page.getByRole('link', { name: 'Reintentar' })).toBeVisible()
  await expect(page.locator('#sipad-launch-slow')).toBeVisible()
  release()
})
