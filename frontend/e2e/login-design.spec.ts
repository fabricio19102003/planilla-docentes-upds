import { expect, test, type Page, type Route } from '@playwright/test'

import { es } from '../src/i18n/student/es'
import { ptBR } from '../src/i18n/student/pt-BR'

// login-redesign L1-L10: both logins share the «La cinta» design and keep what they did before.

const answer = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

interface Mock { birthDate?: boolean; login?: (route: Route) => Promise<void> | void }

async function mockApi(page: Page, { birthDate = true, login }: Mock = {}) {
  const logins: unknown[] = []
  await page.route((url) => url.pathname.startsWith('/api/'), (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/student-portal/auth/options') return answer(route, 200, { birth_date_access: birthDate })
    if (path === '/api/auth/login' || path === '/api/student-portal/auth/login') {
      logins.push(route.request().postDataJSON())
      return login ? login(route) : answer(route, 401, { detail: 'Documento o contraseña incorrectos' })
    }
    if (path.startsWith('/api/support/public') || path.includes('/support/')) return answer(route, 200, [])
    return answer(route, 404, { detail: 'Unmocked E2E request' })
  })
  return logins
}

const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)

async function expectInViewport(page: Page, name: string) {
  const box = await page.getByRole('button', { name, exact: true }).boundingBox()
  expect(box).not.toBeNull()
  expect(box!.y + box!.height).toBeLessThanOrEqual(page.viewportSize()!.height)
}

for (const size of [{ width: 1366, height: 768 }, { width: 390, height: 844 }]) {
  test(`L9: «Ingresar» is visible without scrolling at ${size.width}x${size.height}, in both logins and both languages`, async ({ page }) => {
    await mockApi(page)
    await page.setViewportSize(size)
    await page.goto('/login')
    await expect(page.getByRole('heading', { level: 1, name: 'Bienvenido' })).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    await expectInViewport(page, 'Ingresar al Sistema')

    await page.goto('/estudiante/login')
    await expect(page.getByText('05032001')).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    await expectInViewport(page, es['login.submit'])
    await page.getByRole('button', { name: ptBR['lang.pt'] }).click()
    await expect(page.getByRole('heading', { level: 1, name: ptBR['portal.title'] })).toBeVisible()
    await expectInViewport(page, ptBR['login.submit'])
  })
}

test('L9: nothing overflows at 320 px, in both logins, both languages, with an error on screen', async ({ page }) => {
  await mockApi(page)
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto('/login')
  await expect(page.getByRole('heading', { level: 1, name: 'Bienvenido' })).toBeVisible()
  expect(await overflow(page)).toBeLessThanOrEqual(0)

  await page.goto('/estudiante/login')
  await expect(page.getByText('05032001')).toBeVisible()
  await page.getByRole('button', { name: ptBR['lang.pt'] }).click()
  await page.getByLabel(ptBR['login.document']).fill('7485000')
  await page.locator('#student-password').fill('01012001')
  await page.getByRole('button', { name: ptBR['login.submit'] }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  expect(await overflow(page)).toBeLessThanOrEqual(0)
})

// 683x384 is what a 1366x768 screen shows at 200 %; 390x420 is a phone with its keyboard open.
for (const size of [{ width: 683, height: 384 }, { width: 390, height: 420 }]) {
  test(`L9: at ${size.width}x${size.height} nothing overflows and the focused field stays in view`, async ({ page }) => {
    await mockApi(page)
    await page.setViewportSize(size)
    for (const [path, field] of [['/login', '#login-password'], ['/estudiante/login', '#student-password']]) {
      await page.goto(path)
      await page.locator(field).focus()
      await expect(page.locator(field)).toBeInViewport({ ratio: 1 })
      expect(await overflow(page)).toBeLessThanOrEqual(0)
    }
  })
}

test('L2: the flags choose the language, with name, tooltip, pressed state and 44 px target', async ({ page }) => {
  await mockApi(page)
  await page.goto('/estudiante/login')
  const group = page.getByRole('group', { name: es['lang.label'] })
  const spanish = group.getByRole('button', { name: 'Español' })
  const portuguese = group.getByRole('button', { name: 'Português' })

  await expect(group.getByRole('button')).toHaveCount(2)
  await expect(spanish).toHaveAttribute('aria-pressed', 'true')
  await expect(portuguese).toHaveAttribute('aria-pressed', 'false')
  await expect(spanish).toHaveAttribute('title', 'Español')
  await expect(portuguese).toHaveAttribute('title', 'Português')
  for (const button of [spanish, portuguese]) {
    await expect(button.locator('svg')).toHaveCount(1)
    await expect(button).toHaveText('')
    const box = (await button.boundingBox())!
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44)
  }
  // Not by colour alone: only the chosen one carries an outline.
  const outline = (element: Element) => getComputedStyle(element).borderTopColor
  expect(await spanish.evaluate(outline)).not.toBe('rgba(0, 0, 0, 0)')
  expect(await portuguese.evaluate(outline)).toBe('rgba(0, 0, 0, 0)')

  await portuguese.press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: ptBR['portal.title'] })).toBeVisible()
  await expect(page.getByText(ptBR['login.headline'], { exact: true })).toHaveCount(1)
  await expect(page.getByRole('img', { name: ptBR['login.photoAlt'] })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Português' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: 'Español' })).toHaveAttribute('aria-pressed', 'false')
})

test('L5: the first-time panel shows only while access with the birth date is on', async ({ page }) => {
  await mockApi(page, { birthDate: false })
  await page.goto('/estudiante/login')
  await expect(page.getByText(es['login.leadKey'])).toBeVisible()
  await expect(page.getByText(es['login.forgot'])).toBeVisible()
  await expect(page.locator('main')).not.toContainText(/Primera vez|05032001|nacimiento/)
  expect(await overflow(page)).toBeLessThanOrEqual(0)
})

test('L5: with access on, the panel shows the example date and replaces the old hint', async ({ page }) => {
  await mockApi(page)
  await page.goto('/estudiante/login')
  const panel = page.getByRole('note')
  await expect(panel).toContainText(`${es['login.firstTime']} ${es['login.firstTimeRule']}`)
  for (const part of ['05', es['login.day'], '03', es['login.month'], '2001', es['login.year'], '05032001']) {
    await expect(panel).toContainText(part)
  }
  await expect(page.getByText(es['login.forgot'])).toHaveCount(0)
})

test('L3: wrong student data is announced above the fields and marks both', async ({ page }) => {
  await mockApi(page)
  await page.goto('/estudiante/login')
  const documentInput = page.getByLabel(es['login.document'])
  const password = page.locator('#student-password')
  await documentInput.fill('7485000')
  await password.fill('01012001')
  await page.getByRole('button', { name: es['login.submit'] }).click()

  const alert = page.getByRole('alert')
  await expect(alert).toContainText('Documento o contraseña incorrectos')
  await expect(alert).toHaveCSS('color', 'rgb(163, 24, 15)')
  await expect(alert).toHaveCSS('background-color', 'rgb(253, 236, 234)')
  for (const input of [documentInput, password]) {
    await expect(input).toHaveAttribute('aria-invalid', 'true')
    await expect(input).toHaveAttribute('aria-describedby', (await alert.getAttribute('id'))!)
  }
  expect((await alert.boundingBox())!.y).toBeLessThan((await documentInput.boundingBox())!.y)
})

test('L4: an empty student form sends nothing and takes the focus to what is missing', async ({ page }) => {
  const logins = await mockApi(page)
  await page.goto('/estudiante/login')
  const submit = page.getByRole('button', { name: es['login.submit'] })
  await submit.click()
  await expect(page.getByLabel(es['login.document'])).toBeFocused()
  await page.getByLabel(es['login.document']).fill('7485000')
  await submit.click()
  await expect(page.locator('#student-password')).toBeFocused()
  expect(logins).toEqual([])
})

for (const portal of [
  { path: '/login', document: '#login-ci', password: '#login-password', submit: 'Ingresar al Sistema', sending: 'Ingresando...' },
  { path: '/estudiante/login', document: '#student-document', password: '#student-password', submit: es['login.submit'], sending: es['login.sending'] },
]) {
  test(`L3: while ${portal.path} sends, the fields are read only and the button waits`, async ({ page }) => {
    let release = () => {}
    const held = new Promise<void>((resolve) => { release = resolve })
    const logins = await mockApi(page, { login: async (route) => { await held; await answer(route, 401, { detail: 'no' }) } })
    await page.goto(portal.path)
    await page.locator(portal.document).fill('7485000')
    await page.locator(portal.password).fill('clave')
    await page.getByRole('button', { name: portal.submit }).click()

    const button = page.getByRole('button', { name: portal.sending })
    await expect(button).toBeDisabled()
    for (const field of [portal.document, portal.password]) await expect(page.locator(field)).toHaveAttribute('readonly', '')
    await page.locator(portal.password).press('Enter')
    release()
    await expect(page.getByRole('alert')).toBeVisible()
    expect(logins).toHaveLength(1)
    await expect(page.locator(portal.password)).not.toHaveAttribute('readonly', '')
  })
}

test('L3: the staff login says the session expired, and the other states keep their meaning', async ({ page }) => {
  let status = 403
  await mockApi(page, { login: (route) => answer(route, status, status === 403 ? { detail: 'Tu cuenta ha sido deshabilitada.' } : {}) })
  await page.addInitScript(() => window.sessionStorage.setItem('auth_logout_reason', 'session-expired'))
  await page.goto('/login')
  const alert = page.getByRole('alert')
  await expect(alert).toHaveText('Tu sesión venció. Ingresa nuevamente para continuar donde estabas.')
  await expect(alert).toHaveCSS('background-color', 'rgb(125, 211, 252)')

  const submit = page.getByRole('button', { name: 'Ingresar al Sistema' })
  await submit.click()
  await expect(page.getByText('Ingresa tu CI y contraseña.')).toBeVisible()
  await page.locator('#login-ci').fill('12345678')
  await page.locator('#login-password').fill('clave')
  await submit.click()
  const disabled = page.getByRole('alert').filter({ hasText: 'deshabilitada' })
  await expect(disabled).toHaveCSS('background-color', 'rgb(125, 211, 252)')
  status = 500
  await submit.click()
  await expect(page.getByRole('alert').filter({ hasText: 'No se pudo conectar' })).toHaveCSS('color', 'rgb(163, 24, 15)')
})

test('L4: each login links to the other', async ({ page }) => {
  await mockApi(page)
  await page.goto('/login')
  await page.getByRole('link', { name: '¿Eres estudiante? Ingresa a tu portal' }).click()
  await expect(page).toHaveURL('/estudiante/login')
  await page.getByRole('link', { name: es['login.staffLink'] }).click()
  await expect(page).toHaveURL('/login')
})

test('L4: «No puedo entrar» opens inside the same design and returns', async ({ page }) => {
  await mockApi(page)
  await page.goto('/estudiante/login')
  await page.getByLabel(es['login.document']).fill('7485000')
  await page.getByRole('button', { name: es['login.cantEnter'] }).click()
  await expect(page.getByRole('heading', { level: 1, name: es['login.cantEnter'] })).toBeVisible()
  await expect(page.getByRole('img', { name: es['login.photoAlt'] })).toBeVisible()
  await expect(page.getByRole('group', { name: es['lang.label'] })).toBeVisible()
  await page.getByRole('button', { name: 'Volver al ingreso' }).click()
  await expect(page.getByRole('heading', { level: 1, name: es['portal.title'] })).toBeVisible()
  await expect(page.getByLabel(es['login.document'])).toHaveValue('7485000')
})

for (const path of ['/login', '/estudiante/login', '/estudiante/login?ayuda=1']) {
  test(`L7: ${path} stays light with the dark theme chosen`, async ({ page }) => {
    await mockApi(page)
    await page.addInitScript(() => window.localStorage.setItem('sipad-theme', 'dark'))
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    await expect(page.locator('main')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
    await expect(page.locator('main')).toHaveCSS('color-scheme', 'light')
    for (const field of await page.locator('main input:visible:not([tabindex="-1"])').all()) {
      await expect(field).toHaveCSS('color', 'rgb(10, 37, 64)')
    }
  })
}

test('L8: the title font and the photo come from us, and each login downloads only its own photo', async ({ page }) => {
  await mockApi(page)
  const urls: string[] = []
  const images: string[] = []
  page.on('request', (request) => {
    urls.push(request.url())
    // The dev server also asks for each asset as a module: only what is shown counts.
    if (request.resourceType() === 'image') images.push(request.url())
  })
  await page.goto('/estudiante/login')
  await expect(page.getByText('05032001')).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  expect(await page.evaluate(() => [...document.fonts].some((face) => face.family.includes('Archivo Login') && face.status === 'loaded'))).toBe(true)
  await expect.poll(() => images.filter((url) => /companeras.*\.webp/.test(url)).length).toBeGreaterThan(0)
  expect(images.filter((url) => /puerta/.test(url))).toEqual([])
  expect(urls.filter((url) => !url.startsWith(new URL(page.url()).origin))).toEqual([])
  const phone = page.viewportSize()!.width < 900
  expect(images.filter((url) => /companeras/.test(url)).map((url) => /companeras-phone/.test(url))).toEqual([phone])

  images.length = 0
  await page.goto('/login')
  await expect.poll(() => images.filter((url) => /puerta.*\.webp/.test(url)).length).toBeGreaterThan(0)
  expect(images.filter((url) => /companeras/.test(url))).toEqual([])
})

test('L10: keyboard focus is visible on every control of the student login', async ({ page }) => {
  await mockApi(page)
  await page.goto('/estudiante/login')
  await expect(page.getByText('05032001')).toBeVisible()
  for (let step = 0; step < 8; step += 1) {
    await page.keyboard.press('Tab')
    await expect(page.locator(':focus')).toHaveCSS('outline', 'rgb(20, 99, 216) solid 3px')
  }
  await expect(page.getByRole('link', { name: es['login.staffLink'] })).toBeFocused()
})

test('L10: the sending spinner stops with reduced motion', async ({ page }) => {
  await mockApi(page, { login: () => new Promise<void>(() => {}) })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/login')
  await page.locator('#login-ci').fill('1')
  await page.locator('#login-password').fill('x')
  await page.getByRole('button', { name: 'Ingresar al Sistema' }).click()
  await expect(page.getByRole('button', { name: 'Ingresando...' }).locator('svg')).toHaveCSS('animation-name', 'none')
})
