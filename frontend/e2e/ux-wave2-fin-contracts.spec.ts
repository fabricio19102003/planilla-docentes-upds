import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

import { authenticateAdmin } from './support/admin'

const pad = (n: number) => String(n).padStart(2, '0')

function line(number: number, subject: string) {
  return {
    line_number: number, activity_kind: 'theory', rate_class: 'regular', hourly_rate: 70, hours: 8, hour_basis: 'weekly',
    subject_label: subject, group_label: 'M-1', semester_label: 'I', schedule_label: 'Lunes', effective_from: '2026-08-01',
    effective_to: '2026-12-18', source_kind: 'legacy', source_id: number, change_kind: 'full', previous_hours: null, previous_hourly_rate: null,
  }
}

function document(ci: string, name: string, period: string, sequence: number) {
  return {
    id: Number(ci.slice(2)) * 10 + sequence, public_id: `${ci}-${period}-${sequence}`, teacher_ci: ci, teacher_name: name, academic_period: period,
    document_kind: sequence === 0 ? 'original' : 'amendment', amendment_sequence: sequence, version: sequence + 1,
    effective_date: '2026-08-10', issued_at: '2026-10-30T10:00:00', source_digest: 'a'.repeat(64), artifact_sha256: 'b'.repeat(64),
    artifact_size: 1000, filename: `${ci}.pdf`, download_url: `/api/contracts/documents/${ci}/download`, status: 'issued',
    lines: [line(1, 'ANATOMIA'), line(2, 'FISIOLOGIA'), line(3, 'HISTOLOGIA')],
  }
}

// 40 teachers with an original and an amendment in II/2026, and 5 that only have I/2026.
const DOCUMENTS = [
  ...Array.from({ length: 40 }, (_, index) => {
    const ci = `T-${pad(index + 1)}`
    const name = `TEACHER ${pad(index + 1)}`
    return [document(ci, name, 'II/2026', 0), document(ci, name, 'II/2026', 1)]
  }).flat(),
  ...Array.from({ length: 5 }, (_, index) => document(`T-${pad(index + 41)}`, `TEACHER ${pad(index + 41)}`, 'I/2026', 0)),
]

const SUMMARY = { documents: DOCUMENTS.length, originals: 45, amendments: 40, teachers: 45, hours: 1080, amount: 75600 }

function respond(url: URL) {
  const params = url.searchParams
  const period = params.get('academic_period')
  const search = (params.get('search') ?? '').toLowerCase()
  const kind = params.get('kind')
  const scoped = DOCUMENTS.filter((d) => (!period || d.academic_period === period) && (!search || d.teacher_name.toLowerCase().includes(search) || d.teacher_ci.toLowerCase().includes(search)))
  const filtered = scoped.filter((d) => !kind || d.document_kind === kind)
  if (!params.has('page')) return filtered
  const perPage = Number(params.get('per_page') ?? 20)
  const page = Number(params.get('page'))
  const cis = [...new Set(filtered.map((d) => d.teacher_ci))].sort()
  const pageCis = cis.slice((page - 1) * perPage, page * perPage)
  return {
    items: filtered.filter((d) => pageCis.includes(d.teacher_ci)), page, per_page: perPage, total_teachers: cis.length, total_documents: filtered.length,
    kind_counts: { all: scoped.length, original: scoped.filter((d) => d.document_kind === 'original').length, amendment: scoped.filter((d) => d.document_kind === 'amendment').length },
    periods: ['II/2026', 'I/2026'], summary: SUMMARY,
  }
}

async function mockContracts(page: Page) {
  const requests: URL[] = []
  await authenticateAdmin(page)
  await page.route('**/api/contracts/history*', async (route) => {
    const url = new URL(route.request().url())
    requests.push(url)
    await route.fulfill({ json: respond(url) })
  })
  await page.route('**/api/admin/settings', (route) => route.fulfill({
    json: { active_academic_period: 'II/2026', hourly_rate: 70, practice_hourly_rate: 50, company_name: 'X', company_nit: '1' },
  }))
  await page.route('**/api/teachers?*', (route) => route.fulfill({ json: { items: [], total: 0, page: 1, per_page: 500 } }))
  return requests
}

test('the history asks for one page of teachers of the active period', async ({ page }) => {
  const requests = await mockContracts(page)
  await page.goto('/contracts')

  await expect(page.getByRole('heading', { level: 4 })).toHaveCount(15)
  const first = requests.find((url) => url.searchParams.has('page'))
  expect(first?.searchParams.get('academic_period')).toBe('II/2026')
  expect(first?.searchParams.get('per_page')).toBe('15')
  await expect(page.getByRole('combobox', { name: 'Período académico' })).toContainText('II/2026')
  await expect(page.getByText('Página 1 de 3')).toBeVisible()
})

test('the figures of the ledger fit one line', async ({ page }, testInfo) => {
  await mockContracts(page)
  await page.goto('/contracts')

  const strip = page.getByRole('region', { name: 'Resumen del historial' })
  await expect(strip).toContainText('Documentos emitidos')
  await expect(strip).toContainText('45')
  await expect(strip).toContainText('Bs 75.600')
  const box = await strip.boundingBox()
  const maxHeight = testInfo.project.name.startsWith('mobile') ? 260 : 100
  expect(box && box.height < maxHeight).toBe(true)
})

test('each teacher shows the latest version and folds the previous ones', async ({ page }) => {
  await mockContracts(page)
  await page.goto('/contracts')

  const latest = page.getByRole('table', { name: 'Líneas de versión 2 de TEACHER 01' })
  const original = page.getByRole('table', { name: 'Líneas de contrato original de TEACHER 01' })
  await expect(latest).toBeVisible()
  await expect(original).toHaveCount(0)

  await page.getByRole('button', { name: 'Ver 1 versión anterior de TEACHER 01' }).click()
  await expect(original).toBeVisible()
  await expect(latest).toBeVisible()
})

test('the page buttons, the search and the period filter go to the server', async ({ page }) => {
  const requests = await mockContracts(page)
  await page.goto('/contracts')
  await expect(page.getByText('TEACHER 01', { exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'Siguiente' }).click()
  await expect(page.getByText('TEACHER 16', { exact: true })).toBeVisible()
  await expect.poll(() => requests.at(-1)?.searchParams.get('page')).toBe('2')

  await page.getByLabel('Buscar en el historial').fill('TEACHER 07')
  await expect(page.getByRole('heading', { level: 4 })).toHaveCount(1)
  await expect(page.getByText('TEACHER 07', { exact: true })).toBeVisible()
  await expect.poll(() => requests.at(-1)?.searchParams.get('search')).toBe('TEACHER 07')
  await expect.poll(() => requests.at(-1)?.searchParams.get('page')).toBe('1')

  await page.getByLabel('Buscar en el historial').fill('')
  await page.getByRole('combobox', { name: 'Período académico' }).click()
  await page.getByRole('option', { name: 'Todos los períodos' }).click()
  await expect(page.getByText('Página 1 de 3')).toBeVisible()
  await expect.poll(() => requests.at(-1)?.searchParams.has('academic_period')).toBe(false)
})

test('arriving with a teacher in the address searches the whole ledger for that teacher', async ({ page }) => {
  const requests = await mockContracts(page)
  await page.goto('/contracts?q=T-43')

  await expect(page.getByText('TEACHER 43', { exact: true })).toBeVisible()
  await expect(page.getByLabel('Buscar en el historial')).toHaveValue('T-43')
  await expect.poll(() => requests.some((url) => url.searchParams.get('search') === 'T-43' && !url.searchParams.has('academic_period'))).toBe(true)
})
