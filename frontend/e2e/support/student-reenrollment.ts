import type { Page } from '@playwright/test'

// Mock of the student portal for the re-enrollment page (UX wave 2 specs).

export const studentProfile = {
  id: 7, document_number: '9876543', document_type: 'CI', first_names: 'Valeria', last_names: 'Mamani', full_name: 'Valeria Mamani',
  is_foreign: false, must_change_password: false,
}

const group = (id: number, code: string, semester: number, shift: string, over: Record<string, unknown> = {}) => (
  { id, code, shift, semester, capacity: 80, taken: 32, free: 48, is_full: false, ...over }
)
const subject = (code: string, name: string, semester: number) => ({ code, name, semester, is_elective: false })
const alDia = { status: 'al_dia', reasons: [], manual_review: [], last_import_at: null, due: { amount: 0, source: 'report', lines: [] }, paid: { plantillas: [], totals: { monto_total: 0, monto_pagado: 0, monto_pendiente: 0 } } }
const plans = {
  semester: { category: 'diferenciado_20', label: 'Diferenciado 20%', cuota: 1320, cuotas: 5, total: 6600, counted_subjects: 3 },
  reprobadas: null,
}

/** Eleven groups as in the audit capture: six morning, two afternoon, two night and the special one. */
export const manyGroups = [
  ...[1, 2, 3, 4, 5, 6].map((n) => group(10 + n, `M-0${n}`, 4, 'M')),
  group(21, 'T-01', 4, 'T'), group(22, 'T-02', 4, 'T'), group(31, 'N-01', 4, 'N'), group(32, 'N-02', 4, 'N'),
  group(99, 'EXTRA', 4, 'X'),
]

export const firstPayment = {
  amount: 1570, source: 'computed',
  lines: [{ label: 'Cuota 1 del plan Diferenciado 20%', amount: 1320 }, { label: 'Carnet universitario', amount: 250 }],
}

export const reenrollment = {
  window: { id: 1, term_code: 'I/2027', starts_on: '2027-01-10', ends_on: '2027-01-25', is_open: true, seat_days: 3, payment_days: 5, payment_deadline: '2027-01-30' },
  eligibility: {
    last_term: 'II/2026', graded_term: 'II/2026', primary_semester: 3, target_semester: 4,
    regular: [subject('FUN 0400', 'Fisiología II', 4), subject('INF 0410', 'Informática II', 4)],
    pending: [], recursado: [subject('LIN 0130', 'Lingüística', 2)], blocked: [],
    scholarship: { category: 'sin_beca', label: 'Sin beca', average: 72, cuota: 1600, cuotas: 5, total: 8000, never_failed: false },
    recursado_fee: { per_subject: 1200, subjects: 1, charged_subjects: 1, total: 1200 },
  },
  plans, first_payment: firstPayment, main_groups: manyGroups, groups_by_semester: {}, request: null, payment: alDia,
  to_pay: null, financial_status: 'en_orden', financial_message: null,
  gates: { is_foreign: false, migration_regularizado: null, document_status: 'aprobado', step: 'eleccion', can_edit: true, can_cancel: true, payment_registered: false },
}

export const request = (over: Record<string, unknown> = {}) => ({
  id: 41, window_id: 1, term_code: 'I/2027', target_semester: 4, status: 'pendiente', locked: true,
  main_group: { id: 11, code: 'M-01', shift: 'M' },
  items: [{ id: 1, kind: 'recursado', subject_code: 'LIN 0130', subject_name: 'Lingüística', semester: 2, group: null }],
  unscheduled_count: 1, observation_reason: null, observation_label: null, observation_message: null,
  snapshot: { ...reenrollment.eligibility, plans, regular: reenrollment.eligibility.regular, recursado: reenrollment.eligibility.recursado },
  submitted_at: '2027-01-12T10:00:00', handled_at: null, receipt_available: false, ...over,
})

export async function mockStudent(page: Page, extra: Record<string, unknown> = {}) {
  await page.addInitScript(() => window.localStorage.setItem('student_token', 'e2e-student-token'))
  await page.route((url) => url.pathname.startsWith('/api/'), async (route) => {
    const pathname = new URL(route.request().url()).pathname
    const mocks: Record<string, unknown> = { '/api/student-portal/me': studentProfile, '/api/student-portal/reenrollment': reenrollment, ...extra }
    const found = pathname in mocks
    await route.fulfill({
      status: found ? 200 : 404, contentType: 'application/json',
      body: JSON.stringify(found ? mocks[pathname] : { detail: `Unmocked E2E request: ${pathname}` }),
    })
  })
}
