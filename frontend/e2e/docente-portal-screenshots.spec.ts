import { test } from '@playwright/test'

import { mockAuthenticatedDocente } from './support/api'
import {
  PORTAL_NOW,
  novemberAttendance,
  octoberAttendance,
  octoberPractice,
  octoberRetention,
  septemberRetention,
} from './support/docente-portal'
import { collidingMondaySchedule } from './support/fixtures'

// Visual review aid, not a regression test: runs only with E2E_SCREENSHOTS_DIR=<absolute directory>.
const outDir = process.env.E2E_SCREENSHOTS_DIR

const SCREENS = [
  ['inicio', '/portal'],
  ['planilla', '/portal/planilla'],
  ['asistencia', '/portal/asistencia'],
  ['examenes', '/portal/examenes'],
] as const

for (const theme of ['light', 'dark'] as const) {
  test(`portal screens, ${theme}`, async ({ page }, testInfo) => {
    test.skip(!outDir, 'Set E2E_SCREENSHOTS_DIR to capture the portal screens')
    test.setTimeout(90_000)
    await page.clock.setFixedTime(PORTAL_NOW)
    await page.addInitScript((value) => window.localStorage.setItem('sipad-theme', value), theme)
    await mockAuthenticatedDocente(page, collidingMondaySchedule, [], {
      billingHistory: [octoberPractice, octoberRetention, septemberRetention],
      attendance: { '2026-11': novemberAttendance, '2026-10': octoberAttendance },
      unreadMessages: 1,
      unreadNotifications: 3,
    })
    const device = testInfo.project.name === 'mobile-chromium' ? 'mobile' : 'desktop'
    for (const [name, path] of SCREENS) {
      await page.goto(path)
      await page.waitForLoadState('networkidle')
      await page.waitForTimeout(400)
      await page.screenshot({ path: `${outDir}/${name}-${device}-${theme}.png`, fullPage: true })
    }
  })
}
