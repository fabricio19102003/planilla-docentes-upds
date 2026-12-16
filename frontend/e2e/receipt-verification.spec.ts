import { expect, test, type Locator, type Page } from '@playwright/test'

// qa-round S4: the public page a receipt QR opens. No login, no student session, no PII in the console.

const TOKEN = 'MTIz.c2lnbmF0dXJl'
const ENDPOINT = `/api/public/reenrollment-receipts/${TOKEN}`

const valid = {
  valid: true,
  term: 'I/2027',
  student: { full_name: 'Valeria Mamani', document_number: '9876543' },
  target_semester: 4,
  main_group: { code: 'M-02', shift: 'M' },
  completed_at: '2027-01-14T10:00:00',
  subjects: {
    regular: [{ code: 'FUN 0400', name: 'Fisiología II' }, { code: 'INF 0410', name: 'Informática II' }],
    recursado: [{ code: 'LIN 0130', name: 'Lingüística' }],
    pendiente: [{ code: 'CBC 0200', name: 'Bioquímica' }],
  },
  plans: {
    semester: { category: 'desafio', label: 'Beca Desafío', cuota: 1320, cuotas: 5, total: 6600, counted_subjects: 3 },
    reprobadas: { subjects: 1, charged: 1, cuota: 240, cuotas: 5, total: 1200 },
  },
  verification_code: 'A7K2-9QXM',
}

/** The rendered RGB of a CSS color of an element (the tokens are oklch, so the canvas turns them into pixels). */
const rgbOf = (locator: Locator, property: 'color' | 'borderBottomColor') =>
  locator.evaluate((element, name) => {
    const context = document.createElement('canvas').getContext('2d')!
    context.fillStyle = getComputedStyle(element)[name]
    context.fillRect(0, 0, 1, 1)
    return Array.from(context.getImageData(0, 0, 1, 1).data.slice(0, 3))
  }, property)

const noHorizontalOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

/** Answers the public endpoint and records the headers the browser sent, so the test can prove no session leaks. */
async function mockVerification(page: Page, answer: { status: number; body: unknown; delay?: number }) {
  const headers: Record<string, string>[] = []
  await page.route((url) => url.pathname === ENDPOINT, async (route) => {
    headers.push(route.request().headers())
    if (answer.delay) await new Promise((resolve) => setTimeout(resolve, answer.delay))
    await route.fulfill({ status: answer.status, contentType: 'application/json', body: JSON.stringify(answer.body) })
  })
  return headers
}

test('a valid receipt shows «Comprobante válido» in green with the identity, the code and the whole receipt', async ({ page }) => {
  // Stale sessions of both portals in the browser must not be sent.
  await page.addInitScript(() => {
    window.localStorage.setItem('student_token', 'e2e-student-token')
    window.localStorage.setItem('auth_token', 'e2e-staff-token')
  })
  const sent = await mockVerification(page, { status: 200, body: valid })
  const logs: string[] = []
  page.on('console', (message) => logs.push(message.text()))
  await page.goto(`/verificar/rematricula/${TOKEN}`)

  await expect(page).toHaveURL(`/verificar/rematricula/${TOKEN}`)
  const hero = page.locator('.rv-hero[data-state="valid"]')
  await expect(hero.getByRole('heading', { name: 'Comprobante válido' })).toBeVisible()
  await expect(page.getByText('UPDS Cobija', { exact: true })).toBeVisible()
  await expect(hero.locator('.rv-code')).toContainText('Código de verificación')
  await expect(hero.locator('.rv-code b')).toHaveText('A7K2-9QXM')
  await expect(hero.locator('svg').first()).toBeVisible()
  const [red, green, blue] = await rgbOf(hero, 'borderBottomColor')
  expect(green).toBeGreaterThan(red)
  expect(green).toBeGreaterThan(blue)

  for (const [row, text] of [['term', 'I/2027'], ['student', 'Valeria Mamani'], ['document', '9876543'], ['semester', '4'], ['group', 'M-02 · Mañana'], ['completed', '14/01/2027']]) {
    await expect(page.locator(`.rv-row[data-row="${row}"]`)).toContainText(text)
  }
  await expect(page.locator('.rv-kind[data-kind="regular"]')).toContainText('FUN 0400')
  await expect(page.locator('.rv-kind[data-kind="regular"]')).toContainText('Informática II')
  await expect(page.locator('.rv-kind[data-kind="recursado"]')).toContainText('Lingüística')
  await expect(page.locator('.rv-kind[data-kind="pendiente"]')).toContainText('Bioquímica')
  await expect(page.locator('.rv-plans')).toContainText('5 cuotas × 1.320 Bs = 6.600 Bs')
  await expect(page.locator('.rv-plans')).toContainText('5 cuotas × 240 Bs = 1.200 Bs')
  await expect(page.locator('.rv-total')).toContainText('7.800 Bs')
  expect(await noHorizontalOverflow(page)).toBe(true)

  // A plain request: no Authorization, and nothing of the receipt in the console.
  expect(sent).toHaveLength(1)
  expect(sent[0].authorization).toBeUndefined()
  expect(logs.filter((line) => /Valeria|9876543|A7K2|MTIz/.test(line))).toEqual([])
})

test('an invalid or no longer valid receipt says «Comprobante no válido o ya no vigente» in red and shows no data', async ({ page }) => {
  await mockVerification(page, { status: 404, body: { detail: 'Comprobante no válido o ya no vigente' } })
  await page.goto(`/verificar/rematricula/${TOKEN}`)

  const hero = page.locator('.rv-hero[data-state="invalid"]')
  await expect(hero.getByRole('heading', { name: 'Comprobante no válido o ya no vigente' })).toBeVisible()
  await expect(page.getByText('UPDS Cobija', { exact: true })).toBeVisible()
  const [red, green, blue] = await rgbOf(hero, 'borderBottomColor')
  expect(red).toBeGreaterThan(green)
  expect(red).toBeGreaterThan(blue)
  await expect(page.locator('.rv-hero[data-state="valid"]')).toHaveCount(0)
  await expect(page.locator('.rv-row')).toHaveCount(0)
  await expect(page.getByText('Valeria Mamani')).toHaveCount(0)
  expect(await noHorizontalOverflow(page)).toBe(true)
})

test('while the server answers the page says it is verifying', async ({ page }) => {
  await mockVerification(page, { status: 200, body: valid, delay: 1200 })
  await page.goto(`/verificar/rematricula/${TOKEN}`)

  await expect(page.locator('.rv-loading')).toContainText('Verificando comprobante')
  await expect(page.getByRole('status')).toHaveCount(1)
  await expect(page.locator('.rv-hero')).toHaveCount(0)
  await expect(page.locator('.rv-hero[data-state="valid"]')).toBeVisible()
})

test('a failed check is not called invalid: it offers to try again and then shows the receipt', async ({ page }) => {
  let calls = 0
  await page.route((url) => url.pathname === ENDPOINT, async (route) => {
    calls += 1
    if (calls === 1) await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ detail: 'boom' }) })
    else await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(valid) })
  })
  await page.goto(`/verificar/rematricula/${TOKEN}`)

  const hero = page.locator('.rv-hero[data-state="unavailable"]')
  await expect(hero.getByRole('heading', { name: 'No pudimos verificar el comprobante' })).toBeVisible()
  await expect(page.getByText('Comprobante no válido')).toHaveCount(0)
  await hero.getByRole('button', { name: 'Reintentar' }).click()
  await expect(page.locator('.rv-hero[data-state="valid"]')).toBeVisible()
})

test('the public page does not redirect to any login, with or without a session', async ({ page }) => {
  await mockVerification(page, { status: 404, body: { detail: 'x' } })
  await page.goto(`/verificar/rematricula/${TOKEN}`)
  await expect(page).toHaveURL(new RegExp(`/verificar/rematricula/${TOKEN}$`))
  await expect(page.locator('.rv-hero[data-state="invalid"]')).toBeVisible()
})

test('the page speaks Portuguese when the portal language is Portuguese', async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem('sipad.student.lang', 'pt-BR'))
  await mockVerification(page, { status: 200, body: valid })
  await page.goto(`/verificar/rematricula/${TOKEN}`)
  await expect(page.getByRole('heading', { name: 'Comprovante válido' })).toBeVisible()
})
