import { expect, type Page } from '@playwright/test'

import { es } from '../../src/i18n/student/es'

/** The documents of the listing with their sides, as the server sends them. */
export const MIGRATORY = [
  { value: 'visto_fronterizo', label: 'Tarjeta vecinal fronteriza (visto fronterizo)', sides: 2 },
  { value: 'documento_mercosur', label: 'Residencia MERCOSUR (documento MERCOSUR)', sides: 2 },
  { value: 'constancia_tramite', label: 'Hoja de entrada a trámite', sides: 1 },
]
export const CEDULA = [{ value: 'cedula_identidad', label: 'Cédula de identidad', sides: 2 }]

export const flow = (page: Page) => page.getByRole('dialog').filter({ has: page.locator('.df-top') })
export const openFlow = (page: Page) => page.locator('.gt-start-button').click()
export const nextButton = (page: Page, name: string) => flow(page).getByRole('button', { name, exact: true })
export const submitButton = (page: Page) => flow(page).getByRole('button', { name: es['msc.submit'] })
/** «Elegir archivo» of the side on screen; the camera input is the one with `capture`. */
export const fileInput = (page: Page) => flow(page).locator('.df-foot label:not(.df-btn-text) input[type=file]:not([capture])')

export async function chooseDocument(page: Page, title: string = es['mig.alt.visto_fronterizo.title']) {
  await flow(page).getByRole('radio', { name: title }).check()
  await nextButton(page, es['docflow.continue']).click()
}

/** From the accepted files to the review step: read, then each act on its own screen. */
export async function acceptTerms(page: Page, consent: 'msc.consent' | 'ced.consent' = 'msc.consent') {
  await nextButton(page, es['docflow.read.next']).click()
  await flow(page).getByRole('checkbox', { name: es[consent] }).check()
  await nextButton(page, es['docflow.consent.next']).click()
  await flow(page).getByRole('checkbox', { name: es['msc.declare'] }).check()
  await nextButton(page, es['docflow.declaration.next']).click()
}

/** Both sides of the chosen document, leaving the flow on the text to read. */
export async function addSides(page: Page, front: Parameters<ReturnType<typeof fileInput>['setInputFiles']>[0], back?: typeof front) {
  await fileInput(page).setInputFiles(front)
  if (back) {
    await nextButton(page, es['docflow.next.back']).click()
    await fileInput(page).setInputFiles(back)
  }
  await nextButton(page, es['docflow.continue']).click()
  await expect(flow(page).getByRole('heading', { name: es['docflow.read.title'] })).toBeVisible()
}
