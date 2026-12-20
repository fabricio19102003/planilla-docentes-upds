import { expect, test } from '@playwright/test'

import { mockAuthenticatedDocente } from './support/api'
import type { ScheduleResponse } from './support/api'

const designation = (patch: Record<string, unknown>) => ({
  subject: 'Anatomía Humana', semester: '4', group_code: 'M-02', weekly_hours: 3, monthly_hours: 12,
  source_kind: 'published', source_id: 1, source_key: 'published:1', designation_id: null, publication_id: 1,
  published_block_id: 1, published_assignment_id: 1, activity_kind: 'theory', effective_from: null, effective_to: null,
  classroom_code: 'COB-ANTIGUO-P1-A1', classroom_name: 'Antiguo / Piso 1 / Aula 1',
  schedule: [{ dia: 'Lunes', hora_inicio: '06:30', hora_fin: '08:55', horas_academicas: 3 }], ...patch,
})

const schedule = {
  teacher_name: 'E2E Teacher', designation_count: 2, subject_count: 2, group_count: 2, total_weekly_hours: 6,
  designations: [
    designation({}),
    designation({
      subject: 'Histología', source_kind: 'legacy', source_id: 2, source_key: 'legacy:2', group_code: 'T-01', semester: 'PRIMERO',
      classroom_code: null, classroom_name: null, activity_kind: 'practice',
      schedule: [{ dia: 'Martes', hora_inicio: '14:00', hora_fin: '15:30', horas_academicas: 2 }],
    }),
  ],
} as unknown as ScheduleResponse

test('each class names its room, labels the semester and counts academic hours, with no internal jargon', async ({ page }) => {
  await mockAuthenticatedDocente(page, schedule)
  await page.goto('/portal/schedule')

  await expect(page.getByText('Aula: Antiguo / Piso 1 / Aula 1')).toBeVisible()
  await expect(page.getByText('Sem. 4', { exact: true })).toBeVisible()
  await expect(page.getByText('Sem. 1', { exact: true })).toBeVisible()
  await expect(page.getByText('3 h académicas', { exact: true })).toBeVisible()
  await expect(page.getByText('2 h académicas', { exact: true })).toBeVisible()
  await expect(page.getByText(/Publicado|Legado/)).toHaveCount(0)
  // A class without a registered room says nothing about one.
  await expect(page.getByText(/^Aula:/)).toHaveCount(1)
})

test('the room, semester and hours also read right by subject and in the weekly grid', async ({ page }) => {
  await mockAuthenticatedDocente(page, schedule)
  await page.goto('/portal/schedule')

  await page.getByRole('button', { name: 'Por Materia' }).click()
  await expect(page.getByText('Aula: Antiguo / Piso 1 / Aula 1')).toBeVisible()
  await expect(page.getByText('Sem. 4', { exact: true })).toBeVisible()
  await expect(page.getByText('3 h académicas', { exact: true })).toBeVisible()
  await expect(page.getByText(/Publicado|Legado/)).toHaveCount(0)

  await page.getByRole('button', { name: 'Grilla Semanal' }).click()
  const grid = page.getByRole('table', { name: 'Horario semanal agrupado por día y hora de inicio' })
  await expect(grid).toContainText('Antiguo / Piso 1 / Aula 1')
  await expect(grid).toContainText('Sem. 4')
  await expect(grid).toContainText('3 h académicas')
  await expect(grid).not.toContainText('Publicado')
})

test('on a phone the room is in view next to the class, not off to the side', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile-chromium', 'Phone width')
  await mockAuthenticatedDocente(page, schedule)
  await page.goto('/portal/schedule')

  const room = page.getByText('Aula: Antiguo / Piso 1 / Aula 1')
  await expect(room).toBeVisible()
  const box = await room.boundingBox()
  expect(box && box.x >= 0 && box.x + box.width <= 390).toBe(true)
  await page.screenshot({ path: testInfo.outputPath('my-schedule-390.png'), fullPage: true })
})

test('classes that carry no room, no semester wording and the old fields still render as before', async ({ page }) => {
  await mockAuthenticatedDocente(page, {
    teacher_name: 'E2E Teacher', designation_count: 1, subject_count: 1, group_count: 1, total_weekly_hours: 2,
    designations: [{
      subject: 'Anatomy I', semester: 'First semester', group_code: 'M1', weekly_hours: 2, monthly_hours: 8,
      schedule: [{ dia: 'Lunes', hora_inicio: '08:00', hora_fin: '09:30', horas_academicas: 2 }],
    }],
  })
  await page.goto('/portal/schedule')

  await expect(page.getByText('Anatomy I', { exact: true })).toBeVisible()
  await expect(page.getByText('M1', { exact: true })).toBeVisible()
  await expect(page.getByText('08:00', { exact: true })).toBeVisible()
  await expect(page.getByText(/^Aula:/)).toHaveCount(0)
})
