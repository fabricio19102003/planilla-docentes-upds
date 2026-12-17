import process from 'node:process'

import { defineConfig, devices } from '@playwright/test'

// Only for frontend/e2e/csp*.spec.ts, served by csp-run.sh (production build behind the real nginx config). The default
// playwright.config.ts uses the dev server, which cannot send the CSP, so those specs skip themselves there.
const baseURL = process.env.CSP_BASE_URL

export default defineConfig({
  testDir: '..',
  testMatch: 'csp*.spec.ts',
  outputDir: process.env.CSP_E2E_OUTPUT ?? '../../test-results-csp',
  fullyParallel: true,
  workers: process.env.CSP_E2E_WORKERS ? Number(process.env.CSP_E2E_WORKERS) : 2,
  reporter: [['list']],
  use: { baseURL, trace: 'off' },
  projects: [
    // The "chromium" channel is the full browser (new headless): it has the built-in PDF viewer the <object> preview needs.
    { name: 'desktop-chromium', use: { ...devices['Desktop Chrome'], channel: 'chromium' } },
    { name: 'mobile-chromium', use: { ...devices['Pixel 5'], channel: 'chromium' } },
  ],
})
