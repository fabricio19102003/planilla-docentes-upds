import { expect, type Page } from '@playwright/test'

export const sheetOf = (page: Page) => page.locator('[data-slot="sheet-popup"]')
export const column = (page: Page, name: string) => page.getByRole('region', { name: `Columna ${name}` })

/** Lifts a card by its handle and walks it with the arrows until the column is the target, then drops it. */
export async function moveWithKeyboard(page: Page, handle: string, target: string, arrow: 'ArrowLeft' | 'ArrowRight') {
  const button = page.getByRole('button', { name: new RegExp(`^${handle}\\.`) })
  const lifted = page.locator('[data-dnd-dragging]')
  await expect(lifted).toHaveCount(0) // the previous drop is still settling until then
  // a key pressed while the previous drop settles is ignored: lift again until the card is up
  await expect(async () => {
    await button.focus()
    await page.keyboard.press('Space')
    await expect(lifted.first()).toBeAttached({ timeout: 1000 })
  }).toPass({ timeout: 10_000 })
  const goal = column(page, target)
  await expect(async () => {
    await page.keyboard.press(`Shift+${arrow}`)
    await expect(goal).toHaveClass(/ring-2/, { timeout: 100 })
  }).toPass({ intervals: [20], timeout: 20_000 })
  await page.keyboard.press('Space')
}

/** Drags a card by its handle with the mouse, in steps like a hand does, and drops it on the column. */
export async function moveWithMouse(page: Page, handle: string, target: string) {
  await expect(page.locator('[data-dnd-dragging]')).toHaveCount(0)
  const from = await page.getByRole('button', { name: new RegExp(`^${handle}\\.`) }).boundingBox()
  const goal = column(page, target)
  const to = await goal.boundingBox()
  if (!from || !to) throw new Error('the card or the column is not on screen')
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 15 })
  await expect(goal).toHaveClass(/ring-2/)
  await page.mouse.up()
}

export const pageOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
