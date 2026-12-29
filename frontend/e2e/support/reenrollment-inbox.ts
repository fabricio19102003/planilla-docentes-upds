import type { Page } from '@playwright/test'

import { authenticateAdmin } from './admin'

// Shared mock of the staff re-enrollment screens for the UX wave 2 specs (inbox table, board, sheet).

const windowRow = {
  id: 1, term_code: 'I/2026', starts_on: '2026-01-05', ends_on: '2026-01-30', is_open: true,
  requests: { pendiente: 30, observada: 0, realizada: 0, anulada: 0 }, payment_config: { year: 2026, period: 1 },
}
export const staff = [{ id: 1, full_name: 'E2E Admin' }, { id: 2, full_name: 'Colega Registro' }]
const unpaid = { status: 'no_al_dia', reasons: ['Cuota 2 de PLANTILLA I/2026 sin pagar'], manual_review: [], last_import_at: null }
const paid = { status: 'al_dia', reasons: [], manual_review: [], last_import_at: null }

export function inboxRow(index: number, over: Record<string, unknown> = {}) {
  const id = 41 + index
  return {
    id, student_id: 100 + index, document_number: String(7000000 + index), full_name: `Estudiante ${String(index + 1).padStart(2, '0')} Mamani`,
    is_foreign: false, migration_regularizado: null, target_semester: 2 + (index % 4), main_group_code: 'M-01', main_group_shift: 'M',
    status: 'pendiente', recursado_count: 0, pending_count: 0, unscheduled_count: 0, scholarship_label: 'Sin beca', review_required: false,
    review_reason: null, submitted_at: `2026-01-${String(10 + (index % 15)).padStart(2, '0')}T14:00:00`, payment: index % 2 === 0 ? paid : unpaid,
    assignee: null, ...over,
  }
}

const metrics = {
  window_id: 1, term_code: 'I/2026', total: 30, by_status: { pendiente: 30, observada: 0, realizada: 0, anulada: 0 },
  pending_by_payment: { al_dia: 15, no_al_dia: 15, sin_configurar: 0 }, pending_unassigned: 30, open_by_assignee: [],
  completed_per_day: [], median_hours_to_handle: null, by_semester: [],
}

const mainGroup = { id: 21, code: 'T-02', shift: 'T' }
export interface DetailOptions { unscheduled?: boolean; regularizado?: boolean; payment?: typeof paid; status?: string }
export function requestDetail(id: number, { unscheduled = false, regularizado = false, payment = unpaid, status = 'pendiente' }: DetailOptions = {}) {
  return {
    id, window_id: 1, term_code: 'I/2026', target_semester: 4, status, main_group: mainGroup, unscheduled_count: unscheduled ? 1 : 0,
    items: [{ id: 5, kind: 'recursado', subject_code: 'MAT 101', subject_name: 'Matemática I', semester: 3, group: unscheduled ? null : { id: 11, code: 'M-01', shift: 'M', blocks: [] } }],
    observation_reason: null, observation_label: null, observation_message: null,
    snapshot: {
      scholarship: { category: 'sin_beca', label: 'Sin beca', average: 72, never_failed: false, cuota: 1150, cuotas: 5, total: 5750 },
      recursado_fee: { per_subject: 300, subjects: 1, charged_subjects: 1, total: 300 }, regular: [], recursado: [], pending: [],
      plans: { semester: { category: 'sin_beca', label: 'Sin beca', cuota: 1150, cuotas: 5, total: 5750, counted_subjects: 6 }, reprobadas: null },
    },
    submitted_at: '2026-01-10T14:00:00', handled_at: null,
    student: { id: 9, document_number: '7654321', document_type: 'CI', first_names: 'Valeria', last_names: 'Mamani Quispe', full_name: 'Valeria Mamani Quispe',
      phone: '70012345', personal_email: 'valeria@example.com', academic_email: null, is_foreign: true },
    history: [],
    migration: {
      applies: true, regularizado, missing: regularizado ? [] : ['Carnet de extranjero'], expired: [],
      documents: [{ type_id: 1, name: 'Carnet de extranjero', requires_expiry: true, state: regularizado ? 'present' : 'missing', expires_on: null, notes: null }],
    },
    payment, assignee: null,
    document: { kind: 'migratorio', status: regularizado ? 'aprobado' : 'sin_documento', expires_on: null as string | null, submission_id: null as number | null },
    open_financial_ticket: null as { id: number; kind: string } | null,
  }
}

const requestGroups = {
  target_semester: 4, main_group_id: 21,
  groups: [
    { id: 20, code: 'M-02', shift: 'M', semester: 4, capacity: 40, taken: 12, free: 28, is_full: false },
    { id: 21, code: 'T-02', shift: 'T', semester: 4, capacity: 40, taken: 36, free: 4, is_full: false },
  ],
}
const candidates = [{ id: 11, code: 'M-01', shift: 'M', semester: 3, capacity: 40, taken: 10, free: 30, is_full: false, blocks: [], clash: null, selected: false }]

export interface InboxMockOptions {
  rows?: number
  detail?: DetailOptions
  /** Ids the bulk endpoint answers «not_found» for. */
  bulkFails?: number[]
}

export interface InboxMock {
  urls: URL[]
  bulk: { request_ids: number[]; user_id: number | null }[]
  singles: { id: number; user_id: number | null }[]
}

/** Mocks every /api/admin/reenrollment call the inbox and the sheet make; returns what was asked. */
export async function mockInbox(page: Page, { rows = 30, detail = {}, bulkFails = [] }: InboxMockOptions = {}): Promise<InboxMock> {
  const mock: InboxMock = { urls: [], bulk: [], singles: [] }
  const all = Array.from({ length: rows }, (_, index) => inboxRow(index))
  await authenticateAdmin(page)
  await page.route((url) => url.pathname.startsWith('/api/admin/reenrollment') || url.pathname.startsWith('/api/migration-documents'), async (route) => {
    const url = new URL(route.request().url())
    const method = route.request().method()
    mock.urls.push(url)
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (method === 'POST' && url.pathname.endsWith('/requests/bulk-assignee')) {
      const body = route.request().postDataJSON() as { request_ids: number[]; user_id: number | null }
      mock.bulk.push(body)
      const target = staff.find((member) => member.id === body.user_id) ?? null
      const results = body.request_ids.map((id) => bulkFails.includes(id)
        ? { id, status: 'not_found', detail: 'Solicitud de rematrícula no encontrada' } : { id, status: 'assigned', detail: null })
      const assigned = results.filter((row) => row.status === 'assigned').length
      return json({ assignee: target, assigned, unchanged: 0, failed: results.length - assigned, results })
    }
    const single = url.pathname.match(/\/requests\/(\d+)\/assignee$/)
    if (method === 'PUT' && single) {
      const body = route.request().postDataJSON() as { user_id: number | null }
      mock.singles.push({ id: Number(single[1]), user_id: body.user_id })
      return json({ id: Number(single[1]), assignee: staff.find((member) => member.id === body.user_id) ?? null })
    }
    const asked = url.searchParams.get('status') ?? ''
    const matching = asked === '' || asked === 'pendiente' ? all : []
    const pageSize = Number(url.searchParams.get('page_size') ?? 25)
    const pageNumber = Number(url.searchParams.get('page') ?? 1)
    const detailId = url.pathname.match(/\/requests\/(\d+)$/)
    const mocks: Record<string, unknown> = {
      '/api/admin/reenrollment/windows': [windowRow],
      '/api/admin/reenrollment/windows/1/groups': [{ id: 11, code: 'M-01', semester: 3, shift: 'M' }],
      '/api/admin/reenrollment/windows/1/metrics': metrics,
      '/api/admin/reenrollment/staff': staff,
      '/api/admin/reenrollment/leaderboard': { period: 'week', window_id: null, rows: [] },
      '/api/admin/reenrollment/requests': {
        window: windowRow, items: matching.slice((pageNumber - 1) * pageSize, pageNumber * pageSize), total: matching.length, page: pageNumber, page_size: pageSize,
      },
      '/api/migration-documents/submissions': [],
    }
    if (detailId) {
      const id = Number(detailId[1])
      Object.assign(mocks, {
        [url.pathname]: requestDetail(id, detail),
        [`/api/admin/reenrollment/requests/${id}/groups`]: requestGroups,
        [`/api/admin/reenrollment/requests/${id}/events`]: [],
      })
    }
    mocks[`/api/admin/reenrollment/requests/${url.pathname.split('/')[5]}/groups`] ??= requestGroups
    mocks[`/api/admin/reenrollment/requests/${url.pathname.split('/')[5]}/events`] ??= []
    mocks[`/api/admin/reenrollment/requests/${url.pathname.split('/')[5]}/items/5/groups`] ??= candidates
    const found = url.pathname in mocks
    return json(found ? mocks[url.pathname] : { detail: `Unmocked E2E request: ${url.pathname}` }, found ? 200 : 404)
  })
  return mock
}
