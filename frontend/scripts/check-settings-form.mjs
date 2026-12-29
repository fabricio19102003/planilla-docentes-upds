import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import {
  buildSettingsChangeSummary,
  buildSettingsPayload,
  MONEY_INPUT_MIN,
  MONEY_INPUT_STEP,
  PERIOD_FORMAT_MESSAGE,
  rateChangeWarnings,
  toSettingsFormState,
  validatePeriod,
} from '../src/lib/settingsForm.ts'

const root = resolve(import.meta.dirname, '..')
const page = readFileSync(resolve(root, 'src/pages/SettingsPage.tsx'), 'utf8')

const seededSettings = {
  active_academic_period: 'I/2026',
  company_name: 'UNIPANDO S.R.L.',
  company_nit: '456850023',
  hourly_rate: 70,
  practice_hourly_rate: 50,
  academic_hour_minutes: 45,
  docente_can_edit_profile: false,
  docente_can_edit_photo: false,
  student_birth_date_access_enabled: true,
  whatsapp_billing_delivery: {
    requested_enabled: false,
    effective_enabled: false,
    can_enable: false,
    blocking_reasons: ['worker_unavailable'],
    readiness: { ready: false },
    worker_heartbeat_at: null,
  },
}

function isStepAligned(value, min, step) {
  const distance = (value - min) / step
  return Math.abs(distance - Math.round(distance)) < 1e-9
}

test('allows period-only save with unchanged seeded rates 70 and 50', () => {
  const form = {
    ...toSettingsFormState(seededSettings),
    active_academic_period: 'II/2026',
  }

  assert.deepEqual(buildSettingsPayload(form, seededSettings), {
    active_academic_period: 'II/2026',
  })
})

test('accepts centavo-aligned theory and practice rates, including integers and two decimals', () => {
  assert.equal(MONEY_INPUT_MIN, 0.01)
  assert.equal(MONEY_INPUT_STEP, 0.01)
  for (const rate of [70, 50, 70.25, 50.99]) {
    assert.equal(isStepAligned(rate, MONEY_INPUT_MIN, MONEY_INPUT_STEP), true)
  }

  assert.equal((page.match(/min=\{MONEY_INPUT_MIN\}/g) ?? []).length, 2)
  assert.equal((page.match(/step=\{MONEY_INPUT_STEP\}/g) ?? []).length, 2)
  assert.doesNotMatch(page, /step=\{0\.5\}/)
})

test('maps WhatsApp intent and renders an accessible non-optimistic switch', () => {
  const form = {
    ...toSettingsFormState(seededSettings),
    whatsapp_billing_requested_enabled: true,
  }

  assert.deepEqual(buildSettingsPayload(form, seededSettings), {
    whatsapp_billing_requested_enabled: true,
  })
  assert.match(page, /role="switch"/)
  assert.match(page, /aria-checked=/)
  assert.match(page, /whatsapp_billing_delivery\.effective_enabled/)
  assert.match(page, /whatsapp_billing_delivery\.blocking_reasons/)
})

test('edits the academic hour length and only sends it when it changes', () => {
  const form = toSettingsFormState(seededSettings)
  assert.equal(form.academic_hour_minutes, '45')
  assert.deepEqual(buildSettingsPayload(form, seededSettings), {})
  assert.deepEqual(buildSettingsPayload({ ...form, academic_hour_minutes: '40' }, seededSettings), { academic_hour_minutes: 40 })
  assert.deepEqual(buildSettingsPayload({ ...form, academic_hour_minutes: '3' }, seededSettings), {})
  assert.match(page, /academic_hour_minutes/)
  assert.match(page, /Duración de la hora académica/)
})

test('the academic period must be I/AAAA or II/AAAA, the same rule the server applies', () => {
  assert.equal(PERIOD_FORMAT_MESSAGE, 'El período debe tener el formato I/AAAA o II/AAAA, por ejemplo II/2026.')
  for (const valid of ['I/2026', 'II/2026', ' II/2027 ']) assert.equal(validatePeriod(valid), null)
  for (const invalid of ['xx', '', '   ', 'III/2026', 'I/26', 'I-2026', 'i/2026', '1/2026', 'II/20266']) {
    assert.equal(validatePeriod(invalid), PERIOD_FORMAT_MESSAGE)
  }
})

test('a rate that changes by more than 20 % raises a warning with before and after', () => {
  const base = toSettingsFormState(seededSettings)
  assert.deepEqual(rateChangeWarnings(base, seededSettings), [])
  assert.deepEqual(rateChangeWarnings({ ...base, hourly_rate: '84' }, seededSettings), [])
  assert.deepEqual(rateChangeWarnings({ ...base, hourly_rate: '56' }, seededSettings), [])
  assert.deepEqual(rateChangeWarnings({ ...base, hourly_rate: '7000' }, seededSettings), [
    'La tarifa por hora (teoría) pasa de Bs 70,00 a Bs 7.000,00 (+9.900 %). Revisa que no sea un error de tipeo.',
  ])
  assert.deepEqual(rateChangeWarnings({ ...base, practice_hourly_rate: '30' }, seededSettings), [
    'La tarifa por hora (prácticas) pasa de Bs 50,00 a Bs 30,00 (−40 %). Revisa que no sea un error de tipeo.',
  ])
  assert.equal(rateChangeWarnings({ ...base, hourly_rate: '84.01', practice_hourly_rate: '70' }, seededSettings).length, 2)
  assert.deepEqual(rateChangeWarnings({ ...base, hourly_rate: '' }, seededSettings), [])
})

test('the change summary shows before → after and says when new payrolls and contracts are affected', () => {
  const base = toSettingsFormState(seededSettings)
  const form = { ...base, active_academic_period: 'II/2026', hourly_rate: '80', company_name: 'OTRA S.R.L.' }
  const summary = buildSettingsChangeSummary(buildSettingsPayload(form, seededSettings), seededSettings)
  assert.deepEqual(summary.rows, [
    { label: 'Período académico activo', value: 'I/2026 → II/2026' },
    { label: 'Tarifa por hora — teoría', value: 'Bs 70,00 → Bs 80,00' },
    { label: 'Nombre de empresa', value: 'UNIPANDO S.R.L. → OTRA S.R.L.' },
  ])
  assert.equal(summary.affectsPayroll, true)
  assert.equal(summary.consequence, 'Afecta a todas las planillas y contratos nuevos. Las planillas ya generadas no cambian.')

  const nameOnly = buildSettingsChangeSummary(buildSettingsPayload({ ...base, company_nit: '1' }, seededSettings), seededSettings)
  assert.equal(nameOnly.affectsPayroll, false)
  assert.equal(nameOnly.consequence, null)
  assert.deepEqual(nameOnly.rows, [{ label: 'NIT de empresa', value: '456850023 → 1' }])
})

test('the settings page confirms before saving and shows the reason the server gives', () => {
  assert.match(page, /ConfirmAlertDialog/)
  assert.match(page, /validatePeriod\(/)
  assert.match(page, /rateChangeWarnings\(/)
  assert.match(page, /describeApiError\(/)
})

test('turning off the students first access with the birth date is saved and reviewed', () => {
  const form = { ...toSettingsFormState(seededSettings), student_birth_date_access_enabled: false }
  const payload = buildSettingsPayload(form, seededSettings)
  assert.deepEqual(payload, { student_birth_date_access_enabled: false })
  assert.deepEqual(buildSettingsChangeSummary(payload, seededSettings).rows,
    [{ label: 'Primer ingreso con fecha de nacimiento', value: 'Sí → No' }])
  assert.match(page, /student-birth-date-access/)
})
