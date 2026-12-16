import process from 'node:process'

import { expect, test, type Page } from '@playwright/test'

// S9: the branded launch screen is visible from the first paint until React replaces it.

const LIGHT_CANVAS = 'rgb(239, 247, 254)'
const DARK_CANVAS = 'rgb(5, 13, 23)'
// A cold dev server transforms the whole app graph on the first request, so booting takes longer than the 5 s default.
const APP_BOOT = { timeout: 45_000 }

// Holds the app bundle entry until `release()` is called, like a slow network on a cold start.
async function holdBundle(page: Page) {
  let release: () => void = () => {}
  const released = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route(
    (url) => url.pathname === '/src/main.tsx',
    async (route) => {
      await released
      await route.continue()
    },
  )
  return release
}

async function geometry(page: Page) {
  return page.evaluate(() => {
    const box = (selector: string) => {
      const rect = document.querySelector(selector)!.getBoundingClientRect()
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
    }
    const doc = document.documentElement
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      icon: box('#sipad-launch img'),
      brand: box('.sipad-launch-brand'),
      bar: box('.sipad-launch-progress'),
      overflowX: doc.scrollWidth > doc.clientWidth,
    }
  })
}

for (const colorScheme of ['light', 'dark'] as const) {
  for (const width of [320, 390]) {
    test(`the launch screen shows centred in ${colorScheme} mode at ${width} px while the bundle loads`, async ({ page }) => {
      await page.setViewportSize({ width, height: 700 })
      await page.emulateMedia({ colorScheme })
      const release = await holdBundle(page)
      await page.goto('/', { waitUntil: 'commit' })

      const launch = page.locator('#sipad-launch')
      await expect(launch).toBeVisible()
      await expect(launch).toHaveAttribute('aria-label', 'Cargando UPDS Cobija')
      await expect(page.locator('.sipad-launch-brand')).toHaveText('UPDS Cobija')
      await expect(launch.locator('img')).toBeVisible()
      await expect(page.locator('html')).toHaveClass(colorScheme === 'dark' ? /dark/ : /^(?!.*dark).*$/)
      await expect(launch).toHaveCSS('background-color', colorScheme === 'dark' ? DARK_CANVAS : LIGHT_CANVAS)
      await expect(page.locator('html')).toHaveCSS('background-color', colorScheme === 'dark' ? DARK_CANVAS : LIGHT_CANVAS)
      // Not the "black screen": the page is never left to the UA canvas.
      await expect(page.locator('#sipad-launch-retry')).toBeHidden()

      const g = await geometry(page)
      expect(g.overflowX).toBe(false)
      for (const part of [g.icon, g.brand, g.bar]) {
        expect(part.x).toBeGreaterThanOrEqual(0)
        expect(part.x + part.width).toBeLessThanOrEqual(g.viewport.width)
        expect(Math.abs(part.x + part.width / 2 - g.viewport.width / 2)).toBeLessThanOrEqual(1)
      }
      const stackTop = g.icon.y
      const stackBottom = g.bar.y + g.bar.height
      expect(Math.abs((stackTop + stackBottom) / 2 - g.viewport.height / 2)).toBeLessThanOrEqual(2)

      release()
      await expect(page).toHaveURL('/login', APP_BOOT)
    })
  }
}

test('after the bundle loads the app renders and the launch markup is gone', async ({ page }) => {
  const release = await holdBundle(page)
  await page.goto('/', { waitUntil: 'commit' })
  await expect(page.locator('#sipad-launch')).toBeVisible()

  release()

  await expect(page).toHaveURL('/login', APP_BOOT)
  await expect(page.getByRole('link', { name: '¿Eres estudiante? Ingresa al portal del estudiante' })).toBeVisible(APP_BOOT)
  await expect(page.locator('#sipad-launch')).toHaveCount(0)
  await expect(page.locator('#sipad-launch-retry')).toHaveCount(0)
})

test('the progress indicator animates by default and stops with reduced motion', async ({ page }) => {
  const release = await holdBundle(page)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/', { waitUntil: 'commit' })
  await expect(page.locator('.sipad-launch-progress span')).toHaveCSS('animation-name', 'sipad-launch-progress')

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(page.locator('.sipad-launch-progress span')).toHaveCSS('animation-name', 'none')
  release()
  await expect(page).toHaveURL('/login', APP_BOOT)
})

test('when the bundle never arrives, «Reintentar» appears after 12 s and reloads the page', async ({ page }) => {
  await page.clock.install()
  await holdBundle(page)
  await page.goto('/', { waitUntil: 'commit' })
  const retry = page.getByRole('link', { name: 'Reintentar' })
  await expect(page.locator('#sipad-launch')).toBeVisible()
  await expect(retry).toBeHidden()

  await page.clock.fastForward(11_000)
  await expect(retry).toBeHidden()
  await page.clock.fastForward(1_500)
  await expect(retry).toBeVisible()
  await expect(page.locator('#sipad-launch-slow')).toBeVisible()

  const navigation = page.waitForEvent('framenavigated')
  await retry.click()
  await navigation
  await expect(page.locator('#sipad-launch')).toBeVisible()
  await expect(retry).toBeHidden()
})

// Visual review aid, not a regression test: runs only with LAUNCH_SHOTS_DIR=<absolute directory>.
const shotsDir = process.env.LAUNCH_SHOTS_DIR
test.describe('launch screen screenshots', () => {
  test.skip(!shotsDir, 'set LAUNCH_SHOTS_DIR to capture them')
  const sizes = [
    { name: 'phone-390x844', width: 390, height: 844 },
    { name: 'desktop-1280x800', width: 1280, height: 800 },
  ]
  for (const colorScheme of ['light', 'dark'] as const) {
    for (const size of sizes) {
      test(`${colorScheme} ${size.name}`, async ({ page }, testInfo) => {
        test.skip(testInfo.project.name !== 'desktop-chromium', 'one project is enough')
        await page.setViewportSize({ width: size.width, height: size.height })
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
        const release = await holdBundle(page)
        await page.goto('/', { waitUntil: 'commit' })
        await expect(page.locator('#sipad-launch')).toBeVisible()
        await expect(page.locator('#sipad-launch img')).toHaveJSProperty('complete', true)
        await page.screenshot({ path: `${shotsDir}/launch-${colorScheme}-${size.name}.png` })
        release()
        await expect(page).toHaveURL('/login', APP_BOOT)
      })
    }
  }
})
