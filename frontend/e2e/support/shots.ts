import process from 'node:process'

import { test, type Locator, type Page } from '@playwright/test'

const SIZES = [{ width: 1440, height: 900 }, { width: 390, height: 844 }]

/** Optional design-review screenshots, in light and dark at 1440 and 390: `QA_SHOTS_DIR=/tmp/x npx playwright test …`. */
export async function reviewShots(page: Page, name: string, { fullPage = false, show }: { fullPage?: boolean; show?: Locator } = {}) {
  const dir = process.env.QA_SHOTS_DIR
  if (!dir || test.info().project.name !== 'desktop-chromium') return
  const original = page.viewportSize()!
  await page.emulateMedia({ reducedMotion: 'reduce' })
  for (const size of SIZES) {
    await page.setViewportSize(size)
    // what changed inside a scrolling panel, at this size
    await show?.evaluate((element) => element.scrollIntoView({ block: 'center' }))
    for (const theme of ['light', 'dark']) {
      await page.evaluate((dark) => document.documentElement.classList.toggle('dark', dark), theme === 'dark')
      await page.waitForTimeout(350)
      await page.screenshot({ path: `${dir}/${name}-${size.width}-${theme}.png`, fullPage })
    }
  }
  await page.evaluate(() => document.documentElement.classList.remove('dark'))
  await page.setViewportSize(original)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
}
