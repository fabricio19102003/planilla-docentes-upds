import { expect, test, type Page } from '@playwright/test'

import { authenticateAdmin } from './support/admin'
import { FIRST_RENDER_MS } from './support/timing'

// S2: the popup code of the student shell (account menu, theme menu, tooltips) is a chunk that loads on the first
// hover, focus or press; the trigger is on screen before that and behaves the same afterwards.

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

async function mockStudent(page: Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem('student_token', 'e2e-student-token')
  })
  await page.route((url) => url.pathname.startsWith('/api/'), async (route) => {
    const pathname = new URL(route.request().url()).pathname
    const found = pathname === '/api/student-portal/me'
    await route.fulfill({
      status: found ? 200 : 404,
      contentType: 'application/json',
      body: JSON.stringify(found ? studentProfile : { detail: `Unmocked E2E request: ${pathname}` }),
    })
  })
}

test('the account menu opens with the first click and holds its two actions', async ({ page }) => {
  await mockStudent(page)
  await page.goto('/estudiante')

  const trigger = page.getByRole('button', { name: 'Cuenta de Valeria Mamani' })
  await expect(trigger).toBeVisible()
  await expect(trigger).toHaveAttribute('aria-haspopup', 'menu')
  await trigger.click()

  await expect(page.getByRole('menuitem', { name: 'Cambiar contraseña' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Salir' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menuitem', { name: 'Salir' })).toHaveCount(0)
})

test('the account menu opens from the keyboard and keeps the focus on its trigger', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Keyboard behavior')
  await mockStudent(page)
  await page.goto('/estudiante')

  const trigger = page.getByRole('button', { name: 'Cuenta de Valeria Mamani' })
  await trigger.focus()
  await expect(trigger).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('menuitem', { name: 'Salir' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
})

test('the theme menu lists the three themes and applies the one picked', async ({ page }) => {
  await mockStudent(page)
  await page.goto('/estudiante')

  await page.getByRole('button', { name: /^Tema: / }).click()
  const dark = page.getByRole('menuitemradio', { name: 'Tema: Oscuro' })
  await expect(dark).toBeVisible()
  await expect(page.getByRole('menuitemradio')).toHaveCount(3)
  await dark.click()
  await expect(page.locator('html')).toHaveClass(/dark/)
})

test('the theme toggle tooltip opens on hover and stays described', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Hover behavior')
  await mockStudent(page)
  await page.goto('/estudiante')

  const toggle = page.getByRole('button', { name: /^Tema: / })
  await expect(toggle).toBeVisible()
  await toggle.hover()
  await expect(page.getByRole('tooltip')).toContainText('Cambiar tema')
})

const CHUNK_DELAY_MS = 300

/** The popup chunk arrives well after the press: the press must not be lost meanwhile. */
async function delayChunk(page: Page, name: string) {
  await page.route(`**/${name}*`, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, CHUNK_DELAY_MS))
    await route.continue()
  })
}

/** Tabs until the focus lands on a control whose accessible name matches, like a keyboard user would. */
async function tabTo(page: Page, label: RegExp) {
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab')
    const hit = await page.evaluate(
      ([source]) => new RegExp(source).test(document.activeElement?.getAttribute('aria-label') ?? ''),
      [label.source],
    )
    if (hit) return
  }
  throw new Error(`Tab never reached ${label}`)
}

test('Tab to the theme toggle and Enter at once opens the menu', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Keyboard behavior')
  await delayChunk(page, 'ThemeMenu')
  await mockStudent(page)
  await page.goto('/estudiante')
  await expect(page.getByRole('button', { name: /^Tema: / })).toBeVisible()
  await tabTo(page, /^Tema: /)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('menuitemradio')).toHaveCount(3)
})

test('Tab to the theme toggle and Space at once opens the menu', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Keyboard behavior')
  await delayChunk(page, 'ThemeMenu')
  await mockStudent(page)
  await page.goto('/estudiante')
  await expect(page.getByRole('button', { name: /^Tema: / })).toBeVisible()
  await tabTo(page, /^Tema: /)
  await page.keyboard.press('Space')
  await expect(page.getByRole('menuitemradio')).toHaveCount(3)
})

test('Tab to the account menu and Enter at once opens the menu', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Keyboard behavior')
  await delayChunk(page, 'AccountMenu')
  await mockStudent(page)
  await page.goto('/estudiante')
  await expect(page.getByRole('button', { name: /^Cuenta de / })).toBeVisible()
  await tabTo(page, /^Cuenta de /)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('menuitem', { name: 'Salir' })).toBeVisible()
  // As on the loaded menu: the focus is inside it, and Escape gives it back to the trigger.
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest('[role="menu"]') !== null)).toBe(true)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: /^Cuenta de / })).toBeFocused()
})

test('Tab to the account menu and ArrowDown at once opens the menu', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Keyboard behavior')
  await delayChunk(page, 'AccountMenu')
  await mockStudent(page)
  await page.goto('/estudiante')
  await expect(page.getByRole('button', { name: /^Cuenta de / })).toBeVisible()
  await tabTo(page, /^Cuenta de /)
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('menuitem', { name: 'Salir' })).toBeVisible()
})

test('a click on the account menu before its chunk arrives still opens it', async ({ page }) => {
  await delayChunk(page, 'AccountMenu')
  await mockStudent(page)
  await page.goto('/estudiante')
  await page.getByRole('button', { name: /^Cuenta de / }).click()
  await expect(page.getByRole('menuitem', { name: 'Salir' })).toBeVisible()
})

test('Tab to the staff theme toggle and Enter at once opens the menu', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Keyboard behavior')
  await delayChunk(page, 'ThemeMenu')
  await authenticateAdmin(page)
  await page.goto('/')
  await expect(page.getByRole('button', { name: /^Tema: / })).toBeVisible()
  await tabTo(page, /^Tema: /)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('menuitemradio')).toHaveCount(3)
})

// The tooltip around a control swaps in a few hundred ms after the first hover; a click made at any moment of that
// window still reaches the control.
const HOVER_SWEEP_MS = [450, 550, 650, 750]

test('the theme toggle opens on a click made after hovering it for about half a second', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Hover behavior')
  await mockStudent(page)
  for (const hoverMs of HOVER_SWEEP_MS) {
    await page.goto('/estudiante')
    const toggle = page.getByRole('button', { name: /^Tema: / })
    await expect(toggle).toBeVisible()
    const box = await toggle.boundingBox()
    if (!box) throw new Error('toggle has no box')
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.waitForTimeout(hoverMs)
    await page.mouse.down()
    await page.mouse.up()
    await expect(page.getByRole('menuitemradio'), `hover ${hoverMs} ms`).toHaveCount(3)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menuitemradio')).toHaveCount(0)
  }
})

test('the account menu opens on a click made after hovering it for about half a second', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Hover behavior')
  // one page load per hover time
  test.slow()
  await mockStudent(page)
  for (const hoverMs of [0, 150, 300, ...HOVER_SWEEP_MS]) {
    await page.goto('/estudiante')
    const trigger = page.getByRole('button', { name: /^Cuenta de / })
    await expect(trigger).toBeVisible({ timeout: FIRST_RENDER_MS })
    const box = await trigger.boundingBox()
    if (!box) throw new Error('trigger has no box')
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.waitForTimeout(hoverMs)
    await page.mouse.down()
    await page.mouse.up()
    await expect(page.getByRole('menuitem', { name: 'Salir' }), `hover ${hoverMs} ms`).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menuitem', { name: 'Salir' })).toHaveCount(0)
  }
})

test('the password eye toggles on a click made after hovering it for any time', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Hover behavior')
  for (const hoverMs of [0, 150, 300, ...HOVER_SWEEP_MS]) {
    await page.goto('/estudiante/login')
    const eye = page.locator('button.login-eye')
    await expect(eye).toHaveAttribute('aria-pressed', 'false')
    const box = await eye.boundingBox()
    if (!box) throw new Error('eye has no box')
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.waitForTimeout(hoverMs)
    await page.mouse.down()
    await page.mouse.up()
    await expect(eye, `hover ${hoverMs} ms`).toHaveAttribute('aria-pressed', 'true')
  }
})

// S2/B3: hover-then-click must survive a slow tooltip chunk too (the version before the fix failed at 450-1200 ms with 1500 ms).
test('the theme toggle opens after a hover-then-click while its chunks are slow', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Hover behavior')
  await mockStudent(page)
  for (const hoverMs of [450, 650, 1200]) {
    let armed = false
    await page.route('**/*.{js,ts,tsx}', async (route) => {
      if (armed) await new Promise((r) => setTimeout(r, 1500))
      await route.continue()
    })
    await page.goto('/estudiante')
    const toggle = page.getByRole('button', { name: /^Tema: / })
    await expect(toggle).toBeVisible()
    armed = true
    const box = await toggle.boundingBox()
    if (!box) throw new Error('toggle has no box')
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.waitForTimeout(hoverMs)
    await page.mouse.down()
    await page.mouse.up()
    await expect(page.getByRole('menuitemradio'), `hover ${hoverMs} ms`).toHaveCount(3, { timeout: 5000 })
    await page.waitForTimeout(700)
    await expect(page.getByRole('menuitemradio')).toHaveCount(3)
    await page.keyboard.press('Escape')
    await page.unrouteAll({ behavior: 'ignoreErrors' })
  }
})
