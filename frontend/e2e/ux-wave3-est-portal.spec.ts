import { expect, test } from '@playwright/test'

import { es } from '../src/i18n/student/es'
import { mockPushBrowser } from './support/push'
import { mockStudent } from './support/student-reenrollment'

// UX wave 3 (S4) · EST B-2 history average with no final grades, B-3 summer and winter courses with no enrollment,
// B-6 touch targets of the portal header and the notifications text.

test.describe.configure({ timeout: 60_000 })
test.beforeEach(({ page }) => { page.on('pageerror', (error) => console.log(`PAGEERROR ${error.message}`)) })

const phoneOnly = (name: string) => name !== 'mobile-chromium'

// ── B-2 · «Promedio del período» with nothing to average ─────────────────────────────────────────

const record = (id: number, status: string, grade: number | null) => ({
  legacy_registration_id: id, subject_code: `MAT ${id}`, subject_name: `Materia ${id}`, group_code: 'M-01', shift: 'M', teacher_name: 'Ana Docente', status, grade, in_curriculum: true,
})
const historyPayload = (periodAverage: unknown) => ({
  history: [{ term: { code: 'I/2027', name: 'I/2027', year: 2027, kind: 'I', is_intensive: false }, studied_semester: 3, records: [record(1, 'pendiente', null), record(2, 'pendiente', null)] }],
  period_average: periodAverage,
})

test('B-2 with no final grade the big average says «Sin notas finales todavía» instead of a bare dash', async ({ page }) => {
  await mockStudent(page, { '/api/student-portal/history': historyPayload(null) })
  await page.goto('/estudiante/historial')
  const average = page.getByRole('region', { name: es['history.summary.label'] })
  await expect(average.getByText(es['history.avg.empty'])).toBeVisible()
  await expect(average.getByText('—', { exact: true })).toHaveCount(0)
  await expect(average.getByText(es['history.avg.label'])).toBeVisible()
})

test('B-2 previous behaviour: with an average the figure and its period label stay', async ({ page }) => {
  await mockStudent(page, { '/api/student-portal/history': historyPayload({ term_code: 'I/2024', average: 49, subjects: 5 }) })
  await page.goto('/estudiante/historial')
  const average = page.getByRole('region', { name: es['history.summary.label'] })
  await expect(average.getByText('Promedio del período I/2024')).toBeVisible()
  await expect(average).toContainText('49')
  await expect(average.getByText(es['history.avg.empty'])).toHaveCount(0)
})

// ── B-3 · courses: the available ones come first when there is no enrollment ─────────────────────

const course = (id: number, code: string, name: string) => ({
  id, term_code: 'VER/2099', subject: { id, code, name, category: 'troncal' }, capacity: 30, enrolled: 12, free: 18, is_full: false,
  enrollment_starts_on: '2099-01-05', enrollment_ends_on: '2099-01-20', is_enrollment_open: true, theory_hours: 40, practice_hours: 20,
  status: 'open', price: { amount: 450, is_final: false }, teacher_name: 'Docente A', limit_blocked: false, limit_reason: null,
})
const held = {
  ...course(9, 'MRF 0100', 'Anatomía Humana I'), limit_blocked: undefined, limit_reason: undefined, enrolled_at: '2099-01-06T12:00:00Z',
  enrollment: { id: 70, status: 'pendiente', observation: null, payment: { status: 'pendiente', amount: 450, label: 'x', url: 'https://pagos.upds.edu.bo/' }, enrolled_at: '2099-01-06T12:00:00Z' },
}
const courses = [course(1, 'MRF 0110', 'Embriología Humana I'), course(2, 'MRF 0120', 'Histología y Biología Celular I')]

test('B-3 with no enrollments the page opens with the available courses and a single line for «Mis inscripciones»', async ({ page }) => {
  await mockStudent(page, { '/api/student-portal/intensive-courses': { courses, enrollments: [], holdings: [] } })
  await page.goto('/estudiante/intensivos')
  const available = page.getByRole('region', { name: es['courses.available'] })
  const mine = page.getByRole('region', { name: es['courses.mine'] })
  await expect(available.getByRole('listitem').filter({ hasText: 'Embriología Humana I' })).toBeVisible()
  await expect(mine).toContainText(es['courses.noneText'])
  // One line, no illustration: it does not push the courses down.
  expect((await mine.boundingBox())!.height).toBeLessThanOrEqual(120)
  expect((await available.boundingBox())!.y).toBeLessThan((await mine.boundingBox())!.y)
})

test('B-3 previous behaviour: with an enrollment «Mis inscripciones» stays first, with its ticket', async ({ page }) => {
  await mockStudent(page, { '/api/student-portal/intensive-courses': { courses, enrollments: [held], holdings: [] } })
  await page.goto('/estudiante/intensivos')
  const available = page.getByRole('region', { name: es['courses.available'] })
  const mine = page.getByRole('region', { name: es['courses.mine'] })
  await expect(mine.getByRole('listitem').filter({ hasText: 'Anatomía Humana I' })).toBeVisible()
  await expect(mine).not.toContainText(es['courses.noneText'])
  expect((await mine.boundingBox())!.y).toBeLessThan((await available.boundingBox())!.y)
})

// ── B-6 · header icons and the notifications text ────────────────────────────────────────────────

test('B-6 on a touch screen the bell and the theme button are at least 44 px', async ({ page }, testInfo) => {
  test.skip(phoneOnly(testInfo.project.name), 'Touch layout')
  await mockStudent(page)
  await page.goto('/estudiante')
  const header = page.getByRole('banner')
  for (const control of [header.getByRole('link', { name: es['notifications.bell'] }), header.getByRole('button', { name: new RegExp(es['theme.title']) })]) {
    const box = (await control.boundingBox())!
    expect(box.width).toBeGreaterThanOrEqual(44)
    expect(box.height).toBeGreaterThanOrEqual(44)
  }
})

test('B-6 previous behaviour: with a mouse the header icons keep their compact size', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Mouse layout')
  await mockStudent(page)
  await page.goto('/estudiante')
  const bell = (await page.getByRole('banner').getByRole('link', { name: es['notifications.bell'] }).boundingBox())!
  expect(bell.width).toBeLessThanOrEqual(36)
  expect(bell.height).toBeLessThanOrEqual(36)
})

test('B-6 when notifications cannot be enabled the text does not mention a development version', async ({ page }) => {
  await mockPushBrowser(page, { registration: false })
  await mockStudent(page)
  await page.goto('/estudiante/notificaciones')
  await expect(page.getByText(es['push.unavailable'])).toBeVisible()
  await expect(page.getByText(/desarrollo/i)).toHaveCount(0)
})
