import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

import { json, mockAcademicCatalogs } from './support/academic-catalogs'

// One subject per palette slot (the hash of the name picks the slot): bg/border/text as shipped before the tokens.
const SLOTS: Array<[string, string, string, string]> = [
  ['Materia 17', '#dbeafe', '#2563eb', '#1e3a8a'], ['Materia 7', '#dcfce7', '#16a34a', '#14532d'],
  ['Materia 6', '#fef3c7', '#d97706', '#78350f'], ['Materia 5', '#fce7f3', '#db2777', '#831843'],
  ['Materia 4', '#e0e7ff', '#4f46e5', '#312e81'], ['Materia 10', '#ccfbf1', '#0d9488', '#134e4a'],
  ['Materia 11', '#ffedd5', '#ea580c', '#7c2d12'], ['Materia 12', '#ede9fe', '#7c3aed', '#4c1d95'],
  ['Materia 13', '#fee2e2', '#dc2626', '#7f1d1d'], ['Materia 3', '#ecfccb', '#65a30d', '#365314'],
  ['Materia 2', '#cffafe', '#0891b2', '#164e63'], ['Materia 1', '#f5f5f4', '#57534e', '#292524'],
]
const WEEKDAYS = ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado']

const blocks = SLOTS.map(([name], index) => ({
  key: `b${index}`, semester: 1, group_code: 'M-1', subject_code: null, subject_name: name, activity_type: index % 2 ? 'practice' : 'theory',
  weekday: WEEKDAYS[index % 6], start_time: index < 6 ? '08:00' : '10:00', end_time: index < 6 ? '09:30' : '11:30',
  teacher_ci: '111', teacher_name: 'Ana Pérez', classroom_code: 'A1', classroom_name: 'Aula 1', source_type: 'legacy',
}))

async function openSchedules(page: Page, theme: 'light' | 'dark') {
  await page.addInitScript((value) => window.localStorage.setItem('sipad-theme', value), theme)
  await mockAcademicCatalogs(page, async (path, route) => {
    if (!path.endsWith('/schedule-view')) return false
    await json(route, {
      academic_period: 'II/2026', source: 'current', reference_date: '2026-12-21', draft_id: null,
      semesters: [{ semester: 1, groups: ['M-1'] }], blocks,
    })
    return true
  })
  await page.goto('/academic-management')
  await expect(page.getByRole('region', { name: 'Horario de 1.º semestre, grupo M-1' })).toBeVisible()
}

type Rgb = [number, number, number]
/** Resolves any CSS colour (hex, oklch, color-mix) to sRGB through a canvas pixel. */
async function resolveColors(page: Page) {
  return page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1
    const context = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D
    const rgb = (value: string): [number, number, number] => {
      context.clearRect(0, 0, 1, 1)
      context.fillStyle = '#000'
      context.fillStyle = value
      context.fillRect(0, 0, 1, 1)
      const [r, g, b] = context.getImageData(0, 0, 1, 1).data
      return [r, g, b]
    }
    const grid = document.querySelector('[role="region"][aria-label^="Horario de"]') as HTMLElement
    return [...grid.querySelectorAll<HTMLElement>('li[title]')].map((item) => {
      const style = getComputedStyle(item)
      return { name: item.querySelector('p')?.textContent ?? '', bg: rgb(style.backgroundColor), border: rgb(style.borderLeftColor), text: rgb(style.color) }
    })
  })
}

const luminance = ([r, g, b]: Rgb) => {
  const channel = (value: number) => { const v = value / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}
const contrast = (a: Rgb, b: Rgb) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05) }
const hex = (value: string): Rgb => [1, 3, 5].map((start) => parseInt(value.slice(start, start + 2), 16)) as Rgb
const close = (actual: Rgb, expected: Rgb, tolerance: number) => actual.every((channel, index) => Math.abs(channel - expected[index]) <= tolerance)

test('B2 dark mode: every subject block is a dark tint with readable light text, not a pastel patch', async ({ page }, testInfo) => {
  await openSchedules(page, 'dark')
  await page.screenshot({ path: testInfo.outputPath('schedules-dark.png'), fullPage: true })
  const colors = await resolveColors(page)
  expect(colors).toHaveLength(12)
  for (const { name, bg, text } of colors) {
    expect(luminance(bg), `${name} background ${bg}`).toBeLessThan(0.2)
    expect(contrast(text, bg), `${name} text ${text} on ${bg}`).toBeGreaterThanOrEqual(4.5)
  }
  expect(new Set(colors.map((item) => item.bg.join(','))).size, 'twelve distinguishable hues').toBe(12)
})

test('B2 light mode keeps the palette it always had', async ({ page }) => {
  await openSchedules(page, 'light')
  const colors = await resolveColors(page)
  expect(colors).toHaveLength(12)
  for (const [name, background, border, ink] of SLOTS) {
    const found = colors.find((item) => item.name === name)
    expect(found, name).toBeTruthy()
    // The tokens come from the app's palette, whose steps sit a few points off the old literals: same hue, same weight.
    expect(close(found!.bg, hex(background), 6), `${name} bg ${found!.bg} vs ${background}`).toBe(true)
    expect(close(found!.border, hex(border), 40), `${name} border ${found!.border} vs ${border}`).toBe(true)
    expect(close(found!.text, hex(ink), 25), `${name} text ${found!.text} vs ${ink}`).toBe(true)
  }
})
