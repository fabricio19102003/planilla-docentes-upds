import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

import { mockAuthenticatedDocente, type AttendanceMonthResponse } from './support/api'
import { PORTAL_NOW, paidInFullPracticeAttendance, unregisteredPracticeAttendance } from './support/docente-portal'
import { collidingMondaySchedule } from './support/fixtures'

// A month published with attendance discount: the classes nobody marked were discounted in that payment.
const discountedPracticeAttendance: AttendanceMonthResponse = {
  ...paidInFullPracticeAttendance,
  practice: {
    ...paidInFullPracticeAttendance.practice,
    paid_without_attendance_discount: false,
    unregistered_discounted: true,
    summary: { scheduled: 3, attended: 1, late: 0, justified: 0, absent: 0, unregistered: 2, paid_hours: 3 },
  },
}

async function openAttendance(page: Page, attendance: AttendanceMonthResponse) {
  await page.clock.setFixedTime(PORTAL_NOW)
  await mockAuthenticatedDocente(page, collidingMondaySchedule, [], { attendance: { '2026-11': attendance } })
  await page.goto('/portal/asistencia')
  return page.getByRole('region', { name: 'Clases prácticas' })
}

test('a pending class discounted in a published month says it was not registered and was discounted in that payment', async ({ page }) => {
  const practice = await openAttendance(page, discountedPracticeAttendance)

  await expect(practice.getByText('Sin registrar · descontada', { exact: true }).filter({ visible: true }).first()).toBeVisible()
  await expect(practice.getByText('Sin registrar (descontadas)', { exact: true })).toBeVisible()
  await expect(practice.getByText('«Sin registrar» significa que administración no marcó esa clase. Se descontó de tu pago de este mes.')).toBeVisible()
  await expect(practice.getByText(/todavía no marcó/)).toHaveCount(0)
  await expect(practice.getByText('Falta', { exact: true })).toHaveCount(0)
  await expect(practice.getByText('Este mes se pagó completo, sin descontar asistencia')).toHaveCount(0)
})

test('a month paid in full and an open month keep the previous wording of a class nobody marked', async ({ page }) => {
  const paidInFull = await openAttendance(page, paidInFullPracticeAttendance)
  await expect(paidInFull.getByText('Sin registrar', { exact: true }).filter({ visible: true }).first()).toBeVisible()
  await expect(paidInFull.getByText(/descontada/)).toHaveCount(0)
  await expect(paidInFull.getByText('Este mes se pagó completo, sin descontar asistencia')).toBeVisible()
  await expect(paidInFull.getByText('«Sin registrar» significa que administración todavía no marcó esa clase; no cuenta como falta.')).toBeVisible()

  const open = await openAttendance(page, unregisteredPracticeAttendance)
  await expect(open.getByText('Sin registrar', { exact: true }).filter({ visible: true }).first()).toBeVisible()
  await expect(open.getByText(/descontada/)).toHaveCount(0)
  await expect(open.getByText('«Sin registrar» significa que administración todavía no marcó esa clase; no cuenta como falta.')).toBeVisible()
})
