// Payloads of each step and state of the enrollment order (document → choice → payment → request) for the mocked API.
import type { ToPay, ToPayLine } from '../../src/lib/studentReenrollmentTypes'
import { CEDULA, MIGRATORY } from './document-flow'

const group = (id: number, code: string, shift: string, taken: number) => ({
  id, code, shift, semester: 4, capacity: 40, taken, free: 40 - taken, is_full: false,
  blocks: [{ subject_code: 'FUN 0400', subject_name: 'Fisiología II', weekday: 'monday', start_time: '08:00', end_time: '10:00' }],
})
const subject = (code: string, name: string, semester: number) => ({ code, name, semester, is_elective: false })

export const profile = {
  id: 7, document_number: '9876543', document_type: 'CI', first_names: 'Valeria', last_names: 'Mamani', full_name: 'Valeria Mamani',
  is_foreign: false, must_change_password: false, curriculum_plan: '2021',
}

export const plans = {
  semester: { category: 'sin_beca', label: 'Sin beca', cuota: 1650, cuotas: 5, total: 8250, counted_subjects: 3, total_subjects: 3 },
  reprobadas: { subjects: 1, charged: 1, cuota: 240, cuotas: 5, total: 1200 },
}
export const charges = [{ code: 'carnet_universitario', label: 'Carnet universitario', amount: 250, cuotas: 1, total: 250 }]
export const firstPayment = {
  amount: 2140, source: 'computed',
  lines: [
    { label: 'Cuota 1 del plan Sin beca', amount: 1650 },
    { label: 'Cuota 1 de materias reprobadas', amount: 240 },
    { label: 'Carnet universitario', amount: 250 },
  ],
}

/** `to_pay` as the server sends it: `amount` sums the pending lines. */
export const toPay = (lines: ToPayLine[], over: Partial<ToPay> = {}): ToPay => ({
  amount: lines.filter((line) => line.state === 'pending').reduce((sum, line) => sum + line.amount, 0),
  lines, complete: lines.every((line) => line.state === 'paid'), ...over,
})
export const choiceLines = (state: ToPayLine['state']): ToPayLine[] => firstPayment.lines.map((line) => ({ ...line, state, source: 'choice' }))
export const partlyPaid: ToPayLine[] = [...choiceLines('paid'), { label: 'Cuota 1 de MEDICINAROT', amount: 400, state: 'pending', source: 'report' }]

const eligibility = {
  last_term: 'II/2026', graded_term: 'II/2026', primary_semester: 3, target_semester: 4,
  regular: [subject('FUN 0400', 'Fisiología II', 4), subject('INF 0410', 'Informática II', 4)],
  recursado: [subject('LIN 0130', 'Lingüística', 2)], pending: [], blocked: [],
  scholarship: { category: 'sin_beca', label: 'Sin beca', average: 72, cuota: 1650, cuotas: 5, total: 8250, never_failed: false },
  recursado_fee: { per_subject: 1200, subjects: 1, charged_subjects: 1, total: 1200 },
}

export const window = {
  id: 1, term_code: 'I/2027', starts_on: '2027-01-10', ends_on: '2027-01-25', is_open: true, seat_days: 3, payment_days: 5,
  payment_deadline: '2027-01-30',
}

const payment = {
  status: 'sin_configurar', reasons: [], manual_review: [], last_import_at: null, due: { amount: 0, source: 'computed', lines: [] },
  paid: { plantillas: [], totals: { monto_total: 0, monto_pagado: 0, monto_pendiente: 0 } },
}

export const gates = (step: string, over: Record<string, unknown> = {}) => ({
  is_foreign: false, migration_regularizado: null, document_status: 'aprobado', step, can_edit: true, can_cancel: false, payment_registered: false,
  ...over,
})

export const view = (over: Record<string, unknown> = {}) => ({
  window, eligibility, plans, charges, first_payment: firstPayment, main_groups: [group(11, 'M-01', 'M', 12), group(21, 'T-01', 'T', 30)],
  groups_by_semester: {}, request: null, payment, to_pay: null, financial_status: 'en_orden', financial_message: null, gates: gates('eleccion'), ...over,
})

export const request = (status: string, over: Record<string, unknown> = {}) => ({
  id: 41, window_id: 1, term_code: 'I/2027', target_semester: 4, status, locked: status === 'pendiente' || status === 'observada',
  main_group: { id: 11, code: 'M-01', shift: 'M' },
  items: [{ id: 1, kind: 'recursado', subject_code: 'LIN 0130', subject_name: 'Lingüística', semester: 2, group: null }],
  unscheduled_count: 1, observation_reason: null, observation_label: null, observation_message: null,
  snapshot: { ...eligibility, plans, charges, first_payment: firstPayment },
  seat: status === 'por_pagar'
    ? { term_ends_on: '2027-01-15', paused: false, term_over: false, payment_deadline: '2027-01-30', first_payment: firstPayment }
    : null,
  submitted_at: '2027-01-12T10:00:00', handled_at: null, receipt_available: false, ...over,
})

const paused = { term_ends_on: null, paused: true, term_over: false, payment_deadline: '2027-01-30', first_payment: firstPayment }

export const annulledNotice = 'Registro anuló tu solicitud de rematrícula. Si tienes dudas, acércate a Registro.'
export const blockedNotice = 'Registro tiene a cargo el pago de tu solicitud anulada: no puedes volver a elegir. Acércate a Registro.'

export const documentInReview = 'No pagues todavía: Registro está revisando tu documento. Te avisaremos.'

/** One view per step and state the student can be in. */
export const releasedNotification = {
  id: 90, notification_type: 'reenrollment_seat_released', title: 'Se liberó tu lugar',
  message: 'Se liberó tu lugar en el grupo M-01 porque no registramos tu pago hasta el 15/01/2027. Puedes volver a elegir mientras la rematrícula esté abierta.',
  url: '/estudiante/rematricula', is_read: false, created_at: '2027-01-16T08:00:00',
}

export const states = {
  documento: view({ gates: gates('documento', { document_status: 'sin_documento', can_edit: false }) }),
  eleccion: view(),
  porPagar: view({ request: request('por_pagar'), to_pay: toPay(choiceLines('pending')), gates: gates('pago', { can_cancel: true }) }),
  parcial: view({
    request: request('por_pagar'), to_pay: toPay(partlyPaid), gates: gates('pago', { can_edit: false, can_cancel: false, payment_registered: true }),
    payment: { ...payment, status: 'no_al_dia', reasons: ['Cuota 1 de MEDICINAROT sin pagar'] },
  }),
  // A foreign student who still owes while the document is in review: nothing to pay is sent.
  enPausa: view({
    request: request('por_pagar', { seat: paused }), to_pay: null, financial_status: 'en_revision', financial_message: documentInReview,
    gates: gates('documento', { is_foreign: true, document_status: 'en_revision', can_cancel: true }),
  }),
  revision: view({
    request: request('por_pagar', { seat: paused }), gates: gates('revision_pago', { can_cancel: false, payment_registered: true }), financial_status: 'en_revision',
    to_pay: null, payment: { ...payment, status: 'no_al_dia' },
    financial_message: 'Registro está revisando tu situación de pagos con Finanzas. No pagues todavía; te avisaremos.',
  }),
  cerradaPorPagar: view({
    window: { ...window, is_open: false }, request: request('por_pagar'), gates: gates('pago', { can_edit: false, can_cancel: false }),
    to_pay: toPay(choiceLines('pending')),
  }),
  pagoRegistrado: view({ request: request('por_pagar'), to_pay: toPay(choiceLines('paid')), gates: gates('pago', { can_edit: false, can_cancel: false, payment_registered: true }) }),
  liberado: view({ request: request('anulada', { seat_released: releasedNotification.message }) }),
  enviada: view({ request: request('pendiente'), gates: gates('enviada', { can_edit: false }) }),
  cambioMaterias: view({
    request: request('observada', {
      locked: false, observation_reason: 'cambio_materias', observation_label: 'Cambio de materias',
      observation_message: 'Te falta incluir Lingüística.',
    }),
    gates: gates('observada'),
  }),
  cerrada: view({ window: { ...window, is_open: false }, gates: gates('cerrada', { can_edit: false }) }),
  anulada: view({ request: request('anulada', { annulled_at: '2027-01-13T10:00:00', annulled_notice: annulledNotice }) }),
  bloqueada: view({
    request: request('anulada', { annulled_at: '2027-01-13T10:00:00', annulled_notice: blockedNotice }),
    gates: gates('anulada', { can_edit: false }), financial_status: 'en_revision',
    financial_message: 'Registro está revisando tu situación de pagos con Finanzas. Te avisaremos.',
  }),
  cancelada: view({ request: request('anulada') }),
}

export const listing = (kind: 'cedula' | 'migratorio', items: unknown[] = []) => ({
  alternatives: kind === 'cedula' ? CEDULA : MIGRATORY, max_bytes: 10485760, consent_version: kind === 'cedula' ? 'cedula-2099' : '2099-07', document_kind: kind,
  document_status: { status: 'sin_documento', expires_on: null }, items,
})

const course = (id: number, code: string, name: string, over: Record<string, unknown> = {}) => ({
  id, term_code: 'VER/2027', subject: { id, code, name, category: 'complementaria' }, price: 1650, required_enrolled: 4,
  paid_enrolled: 1, missing_enrolled: 3, is_covered: false, enrollment_starts_on: '2026-01-04', enrollment_ends_on: '2099-01-10',
  payment_ends_on: '2099-01-13', is_enrollment_open: true, theory_hours: 51, practice_hours: 34, status: 'open',
  classes_start_on: '2027-01-18', classes_end_on: '2027-02-12', blocks: [], cancel_reason: null, teacher_name: 'Dra. Rojas',
  limit_blocked: false, limit_reason: null, ...over,
})

export const intensive = (documentStatus = 'aprobado') => ({
  document_status: documentStatus,
  courses: [course(1, 'LIN 0130', 'Lingüística'), course(2, 'PSI 0135', 'Salud Mental I', { paid_enrolled: 5, missing_enrolled: 0, is_covered: true })],
  holdings: [],
  enrollments: [{
    ...course(3, 'MRF 0100', 'Anatomía Humana I', { paid_enrolled: 3, missing_enrolled: 1 }), enrolled_at: '2027-01-05T12:00:00Z',
    enrollment: {
      id: 70, status: 'por_pagar', observation: null, enrolled_at: '2027-01-05T12:00:00Z', can_cancel: true,
      payment: { status: 'pendiente', amount: 1650, label: 'x', url: 'https://pagos.upds.edu.bo/' },
    },
  }],
})

/** Every endpoint the portal reads, with `overrides` on top; keyed by the path after /api/student-portal. */
export function mocks(reenrollment: unknown, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    '/me': profile,
    '/reenrollment': reenrollment,
    '/schedule': { status: { code: 'ok', message: null }, effective_from: null, entries: [], unscheduled: [] },
    '/history': { history: [] },
    '/migration-documents': { applies: false },
    '/migration-submissions': listing('cedula'),
    '/intensive-courses': intensive(),
    '/notifications': [],
    '/notifications/unread-count': { count: 0 },
    ...overrides,
  }
}
