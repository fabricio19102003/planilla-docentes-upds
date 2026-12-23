import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

import { authenticateAdmin } from './support/admin'

const allowed = { allowed: true, reason: null }

function designation(n: number, status: 'active' | 'finalized') {
  const name = `DOCENTE ${String(n).padStart(2, '0')}`
  return {
    id: n, teacher_ci: `CI-${n}`, teacher_name: name, subject: `MATERIA ${String(n).padStart(2, '0')}`, semester: 'PRIMERO',
    group_code: 'M-1', academic_period: 'II/2026', designation_type: 'regular',
    schedule_json: [{ dia: 'lunes', hora_inicio: '08:00', hora_fin: '09:30', duracion_minutos: 90, horas_academicas: 2 }],
    semester_hours: 40, monthly_hours: 8, weekly_hours: 2, weekly_hours_calculated: 2, schedule_raw: 'Lunes: 08:00-09:30',
    contract_start_date: '2026-08-10', contract_end_date: status === 'active' ? '2027-12-18' : '2026-10-18',
    created_at: '2026-08-01T00:00:00', status, has_contract: n % 2 === 0, attendance_count: 0, classroom_id: null, classroom: null,
    actions: { edit: allowed, edit_dates: allowed, finalize: status === 'active' ? allowed : { allowed: false, reason: 'La designación ya está finalizada.' }, delete: allowed },
  }
}

// 15 vigentes and 45 finalizadas: 60 in the period.
const ALL = [
  ...Array.from({ length: 15 }, (_, index) => designation(index + 1, 'active')),
  ...Array.from({ length: 45 }, (_, index) => designation(index + 16, 'finalized')),
]

function respond(url: URL, items: ReturnType<typeof designation>[]) {
  const params = url.searchParams
  const status = params.get('status') ?? 'all'
  const teacher = params.get('teacher_ci')
  const scoped = items.filter((item) => !teacher || item.teacher_ci === teacher)
  const selected = status === 'all' ? scoped : scoped.filter((item) => item.status === status)
  const base = { academic_period: 'II/2026', periods: ['II/2026', 'I/2026'] }
  if (!params.has('page')) return { ...base, items: selected }
  const perPage = Number(params.get('per_page'))
  const page = Number(params.get('page'))
  const active = scoped.filter((item) => item.status === 'active').length
  return {
    ...base, items: selected.slice((page - 1) * perPage, page * perPage), total: selected.length, page, per_page: perPage,
    summary: {
      total: scoped.length, active, finalized: scoped.length - active, monthly_hours: scoped.length * 8,
      with_contract: scoped.filter((item) => item.has_contract).length, subjects: [...new Set(scoped.map((item) => item.subject))].sort(),
    },
  }
}

async function mockApi(page: Page, items = ALL) {
  const requests: URL[] = []
  await authenticateAdmin(page)
  await page.route('**/api/teachers?*', (route) => route.fulfill({ json: { items: [], total: 0, page: 1, per_page: 20 } }))
  await page.route('**/api/admin/designations?*', async (route) => {
    const url = new URL(route.request().url())
    requests.push(url)
    await route.fulfill({ json: respond(url, items) })
  })
  return requests
}

// The table has a header row; the phone cards are rows without one.
const headerRows = (testInfo: { project: { name: string } }) => (testInfo.project.name.startsWith('mobile') ? 0 : 1)

test('the list opens on the current designations, one page at a time', async ({ page }, testInfo) => {
  const requests = await mockApi(page)
  await page.goto('/designations')

  await expect(page.getByText('MATERIA 01', { exact: true })).toBeVisible()
  const first = requests.find((url) => url.searchParams.has('page'))
  expect(first?.searchParams.get('page')).toBe('1')
  expect(first?.searchParams.get('per_page')).toBe('25')
  expect(first?.searchParams.get('status')).toBe('active')
  await expect(page.getByRole('button', { name: /Vigentes/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('row')).toHaveCount(15 + headerRows(testInfo))
  await expect(page.getByText(/^Página \d+ de \d+$/)).toHaveCount(0)
})

test('the counters keep the whole period while a page and a status are shown', async ({ page }, testInfo) => {
  await mockApi(page)
  await page.goto('/designations')

  const strip = page.getByRole('region', { name: 'Resumen de designaciones' })
  await expect(strip).toContainText('60')
  await expect(strip).toContainText('Vigentes')
  await expect(strip).toContainText('15')
  await expect(strip).toContainText('45')
  await expect(page.getByRole('button', { name: /Todas/ })).toContainText('60')
  await expect(page.getByRole('button', { name: /Finalizadas/ })).toContainText('45')
  const box = await strip.boundingBox()
  expect(box && box.height < (testInfo.project.name.startsWith('mobile') ? 260 : 110)).toBe(true)
})

test('all the designations come in pages of 25 from the server', async ({ page }, testInfo) => {
  const requests = await mockApi(page)
  await page.goto('/designations')
  await page.getByRole('button', { name: /Todas/ }).click()

  await expect(page.getByText('Página 1 de 3')).toBeVisible()
  await expect(page.getByRole('row')).toHaveCount(25 + headerRows(testInfo))
  await page.getByRole('button', { name: 'Siguiente' }).click()
  await expect(page.getByText('Página 2 de 3')).toBeVisible()
  await expect.poll(() => requests.at(-1)?.searchParams.get('page')).toBe('2')
  await expect.poll(() => requests.at(-1)?.searchParams.get('status')).toBe('all')
  await page.getByRole('button', { name: /Finalizadas/ }).click()
  await expect(page.getByText('Página 1 de 2')).toBeVisible()
})

test('without current designations the list opens on all of them', async ({ page }) => {
  const finalizedOnly = ALL.filter((item) => item.status === 'finalized')
  const requests = await mockApi(page, finalizedOnly)
  await page.goto('/designations')

  await expect(page.getByText('MATERIA 16', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /Todas/ })).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => requests.at(-1)?.searchParams.get('status')).toBe('all')
})

test('a status in the address chooses the first filter', async ({ page }) => {
  const requests = await mockApi(page)
  await page.goto('/designations?teacher=CI-20&status=finalized')

  await expect(page.getByText('MATERIA 20', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /Finalizadas/ })).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => requests.at(-1)?.searchParams.get('status')).toBe('finalized')
  await expect.poll(() => requests.at(-1)?.searchParams.get('teacher_ci')).toBe('CI-20')
})

test('at 1280 px the state and the actions are in view and the first row is above the fold', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name.startsWith('mobile'), 'The table is the desktop layout.')
  await page.setViewportSize({ width: 1280, height: 720 })
  await mockApi(page)
  await page.goto('/designations')

  const row = page.getByRole('row', { name: /MATERIA 01/ })
  await expect(row).toBeVisible()
  const rowBox = await row.boundingBox()
  expect(rowBox && rowBox.y < 520).toBe(true)
  const state = await row.getByText('Vigente', { exact: true }).boundingBox()
  expect(state && state.x + state.width <= 1280).toBe(true)
  const edit = await row.getByRole('button', { name: 'Editar' }).boundingBox()
  expect(edit && edit.x + edit.width <= 1280).toBe(true)
  const finalize = await row.getByRole('button', { name: 'Finalizar' }).boundingBox()
  expect(finalize && finalize.x + finalize.width <= 1280).toBe(true)
})

// The pinned column sits over the cells that scroll under it: any alpha lets «Estado y contrato» show through.
const alphaOf = (element: Element) => {
  const context = document.createElement('canvas').getContext('2d')!
  context.fillStyle = getComputedStyle(element).backgroundColor
  context.fillRect(0, 0, 1, 1)
  return context.getImageData(0, 0, 1, 1).data[3]
}

test('at 1280 px the pinned «Acciones» header is opaque, so «Estado y contrato» does not show through it', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name.startsWith('mobile'), 'Desktop table')
  await page.setViewportSize({ width: 1280, height: 720 })
  await mockApi(page)
  await page.goto('/designations')
  const actions = page.getByRole('columnheader', { name: 'Acciones' })
  await expect(actions).toBeVisible()
  const alpha = await actions.evaluate((element) => {
    const context = document.createElement('canvas').getContext('2d')!
    context.fillStyle = getComputedStyle(element).backgroundColor
    context.fillRect(0, 0, 1, 1)
    return context.getImageData(0, 0, 1, 1).data[3]
  })
  expect(alpha).toBe(255)
})

// What the eye sees behind a cell: its own background and those of its ancestors, painted from the page down.
const surfaceOf = (element: Element) => {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  const context = canvas.getContext('2d', { willReadFrequently: true })!
  const chain: Element[] = []
  for (let node: Element | null = element; node; node = node.parentElement) chain.unshift(node)
  for (const node of chain) {
    context.fillStyle = getComputedStyle(node).backgroundColor
    context.fillRect(0, 0, 1, 1)
  }
  return Array.from(context.getImageData(0, 0, 1, 1).data.slice(0, 3))
}

for (const theme of ['light', 'dark']) {
  test(`the pinned «Acciones» header looks like the rest of the header row in the ${theme} theme`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name.startsWith('mobile'), 'Desktop table')
    await page.setViewportSize({ width: 1280, height: 720 })
    await mockApi(page)
    await page.goto('/designations')
    await page.evaluate((on) => document.documentElement.classList.toggle('dark', on), theme === 'dark')
    const pinned = page.getByRole('columnheader', { name: 'Acciones' })
    const neighbour = page.getByRole('columnheader', { name: 'Estado y contrato' })
    await expect(pinned).toBeVisible()
    const [pinnedSurface, neighbourSurface] = [await pinned.evaluate(surfaceOf), await neighbour.evaluate(surfaceOf)]
    pinnedSurface.forEach((channel, index) => expect(Math.abs(channel - neighbourSurface[index])).toBeLessThanOrEqual(1))
    expect(await pinned.evaluate(alphaOf)).toBe(255)
  })
}

for (const theme of ['light', 'dark']) {
  test(`the pinned «Acciones» header and cells are opaque in the ${theme} theme`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name.startsWith('mobile'), 'Desktop table')
    await page.setViewportSize({ width: 1280, height: 720 })
    await mockApi(page)
    await page.goto('/designations')
    await page.evaluate((on) => document.documentElement.classList.toggle('dark', on), theme === 'dark')
    const header = page.getByRole('columnheader', { name: 'Acciones' })
    await expect(header).toBeVisible()
    expect(await header.evaluate(alphaOf)).toBe(255)
    const cell = page.getByRole('row', { name: /MATERIA 01/ }).getByRole('cell').last()
    await expect(cell).toBeVisible()
    expect(await cell.evaluate(alphaOf)).toBe(255)
  })
}

// «Pixel-equal»: the pinned header paints the same colour as every other cell of the header row, at both desktop widths.
for (const width of [1280, 1440]) {
  for (const theme of ['light', 'dark']) {
    test(`the pinned «Acciones» header is pixel-equal to its neighbouring header cells at ${width} px in the ${theme} theme`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name.startsWith('mobile'), 'Desktop table')
      await page.setViewportSize({ width, height: 900 })
      await mockApi(page)
      await page.goto('/designations')
      await page.evaluate((on) => document.documentElement.classList.toggle('dark', on), theme === 'dark')
      const headers = page.getByRole('columnheader')
      const pinned = page.getByRole('columnheader', { name: 'Acciones' })
      await expect(pinned).toBeVisible()
      const pinnedSurface = await pinned.evaluate(surfaceOf)
      const count = await headers.count()
      expect(count).toBeGreaterThan(3)
      for (let index = 0; index < count; index++) {
        const header = headers.nth(index)
        expect({ name: (await header.textContent())?.trim(), surface: await header.evaluate(surfaceOf) })
          .toEqual({ name: (await header.textContent())?.trim(), surface: pinnedSurface })
      }
      expect(await pinned.evaluate(alphaOf)).toBe(255)
    })
  }
}

test('the weekly and monthly hours sit with the subject instead of a column of their own', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name.startsWith('mobile'), 'The table is the desktop layout.')
  await mockApi(page)
  await page.goto('/designations')

  await expect(page.getByRole('columnheader', { name: /Horas/ })).toHaveCount(0)
  await expect(page.getByRole('columnheader')).toHaveCount(6)
  await expect(page.getByRole('row', { name: /MATERIA 01/ })).toContainText('2 h sem. · 8 h mes')
})

test('the previous actions still work from the paged list', async ({ page }) => {
  await mockApi(page)
  await page.goto('/designations')

  await page.getByRole('button', { name: 'Eliminar MATERIA 01 M-1' }).click()
  await expect(page.getByRole('alertdialog')).toBeVisible()
})
