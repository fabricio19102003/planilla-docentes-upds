import type { Page, Route } from '@playwright/test'

export interface ScheduleResponse {
  teacher_name: string
  designation_count: number
  subject_count: number
  group_count: number
  total_weekly_hours: number
  designations: Array<{
    subject: string
    semester: string
    group_code: string
    weekly_hours: number | null
    monthly_hours: number | null
    schedule: Array<{
      dia: string
      hora_inicio: string
      hora_fin: string
      horas_academicas: number
    }>
  }>
}

export interface DetailRequestResponse {
  id: number
  teacher_ci: string
  month: number
  year: number
  request_type: string
  message?: string
  status: string
  admin_response?: string
  resolution_snapshot?: unknown
  responded_at?: string
  created_at: string
}

export interface BillingEntry {
  month: number
  year: number
  month_name: string
  planilla_type: 'regular' | 'practice'
  published_at: string | null
  start_date: string | null
  end_date: string | null
  excluded_days: Array<{ date: string; reason: string | null }>
  data_status: 'available' | 'legacy_unavailable'
  unavailable_reason: string | null
  total_hours: number | null
  rate_per_hour: number | null
  gross_payment: number | null
  retention_rate: number | null
  retention_amount: number | null
  admin_adjustment: number | null
  net_payment: number | null
  has_admin_override: boolean
  has_retention: boolean
  designations: Array<{
    subject: string
    group: string
    semester: string
    hours: number
    gross_payment: number
    retention_rate: number
    retention_amount: number
    admin_adjustment: number
    net_payment: number
    payment: number
    has_admin_override: boolean
    source_key: string
    period_note?: string | null
  }>
}

export interface AttendanceSectionResponse {
  processed: boolean
  provisional: boolean
  summary: Record<string, number>
  records: Array<Record<string, unknown>>
}

export interface AttendanceMonthResponse {
  month: number
  year: number
  month_name: string
  corte_start: string
  corte_end: string
  provisional: boolean
  processed: boolean
  theory: AttendanceSectionResponse
  practice: AttendanceSectionResponse & { paid_without_attendance_discount: boolean; unregistered_discounted?: boolean }
  months: Array<{ month: number; year: number; month_name: string; provisional: boolean; is_current: boolean }>
}

/** Everything the teacher portal screens read besides the schedule and the requests. */
export interface DocenteMockOptions {
  /** GET /portal/billing/history (newest first). Defaults to no published month. */
  billingHistory?: BillingEntry[]
  /** GET /portal/billing/current: a body answers 200, null answers the 404 "not published yet". */
  billingCurrent?: { regular: BillingEntry | null; practice: BillingEntry | null } | null
  /** GET /portal/billing/history answers this status instead of the list. */
  billingHistoryStatus?: number
  /** GET /portal/attendance, by requested month/year ("YYYY-M"); the first entry also answers a request without a month. */
  attendance?: Record<string, AttendanceMonthResponse>
  attendanceStatus?: number
  /** POST /integrations/exams/handoff. Defaults to a URL that never leaves the test. */
  examsHandoff?: { status: number; body?: unknown }
  hasRetention?: boolean
  unreadMessages?: number
  unreadNotifications?: number
  /** GET /portal/notifications. Defaults to none. */
  notifications?: unknown[]
  /** GET /portal/push/public-key: the VAPID public key, or null when the server has none. Defaults to a valid key. */
  pushPublicKey?: string | null
}

/** Requests the mocked API received, for assertions. */
export interface DocenteMockLog {
  handoffCalls: number
  attendanceQueries: string[]
  /** Push and notification calls the portal made: `METHOD /api/path`, its JSON body and its Authorization header. */
  pushCalls: { call: string; body: unknown; authorization: string | null }[]
}

/** A well-formed (65 bytes, base64url) public key the fake PushManager accepts. */
export const E2E_VAPID_PUBLIC_KEY = 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSfFvLHXmlHj6hR6UJHNGb5bFZeSBlnPhM'

const docenteUser = {
  id: 42,
  ci: '12345678',
  full_name: 'E2E Teacher',
  email: 'teacher@example.test',
  role: 'docente',
  teacher_ci: '12345678',
  is_active: true,
  last_login: null,
  must_change_password: false,
  avatar_url: null,
}

async function json(route: Route, body: unknown, status = 200) {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
}

export async function mockInvalidCredentials(page: Page) {
  await page.route('**/api/auth/login', async (route) => {
    if (route.request().method() !== 'POST') {
      await json(route, { detail: 'Method not allowed' }, 405)
      return
    }

    await json(route, { detail: 'Invalid credentials' }, 401)
  })
}

export async function mockAuthenticatedDocente(
  page: Page,
  schedule: ScheduleResponse,
  requests: DetailRequestResponse[] = [],
  options: DocenteMockOptions = {},
): Promise<DocenteMockLog> {
  const log: DocenteMockLog = { handoffCalls: 0, attendanceQueries: [], pushCalls: [] }
  await page.addInitScript(() => {
    window.localStorage.setItem('auth_token', 'e2e-docente-token')
  })

  await page.route((url) => url.pathname.startsWith('/api/'), async (route) => {
    const request = route.request()
    const pathname = new URL(request.url()).pathname

    if (request.method() === 'GET' && pathname === '/api/auth/me') {
      await json(route, docenteUser)
      return
    }
    if (request.method() === 'GET' && pathname === '/api/portal/notifications/unread-count') {
      await json(route, { count: options.unreadNotifications ?? 0 })
      return
    }
    if (request.method() === 'GET' && pathname === '/api/chat/me/unread-count') {
      await json(route, { unread_count: options.unreadMessages ?? 0 })
      return
    }
    if (request.method() === 'GET' && pathname === '/api/portal/profile') {
      await json(route, { ci: docenteUser.ci, full_name: docenteUser.full_name, has_retention: options.hasRetention ?? true })
      return
    }
    if (request.method() === 'GET' && pathname === '/api/portal/billing/history') {
      if (options.billingHistoryStatus) {
        await json(route, { detail: 'Billing history failed' }, options.billingHistoryStatus)
        return
      }
      await json(route, options.billingHistory ?? [])
      return
    }
    if (request.method() === 'GET' && pathname === '/api/portal/billing/current') {
      if (!options.billingCurrent) {
        await json(route, { detail: 'La facturación de este mes aún no ha sido publicada' }, 404)
        return
      }
      await json(route, options.billingCurrent)
      return
    }
    if (request.method() === 'GET' && pathname === '/api/portal/attendance') {
      const params = new URL(request.url()).searchParams
      log.attendanceQueries.push(params.toString())
      if (options.attendanceStatus) {
        await json(route, { detail: 'Attendance failed' }, options.attendanceStatus)
        return
      }
      const all = options.attendance ?? {}
      const key = params.get('month') && params.get('year') ? `${params.get('year')}-${Number(params.get('month'))}` : Object.keys(all)[0]
      const body = key ? all[key] : undefined
      await json(route, body ?? { detail: 'Sin datos' }, body ? 200 : 404)
      return
    }
    if (request.method() === 'POST' && pathname === '/api/integrations/exams/handoff') {
      log.handoffCalls += 1
      const handoff = options.examsHandoff ?? { status: 200, body: { url: `${new URL(request.url()).origin}/__exam-system#ticket=e2e` } }
      await json(route, handoff.body ?? { detail: 'Handoff failed' }, handoff.status)
      return
    }
    if (request.method() === 'GET' && pathname === '/api/portal/notifications') {
      await json(route, options.notifications ?? [])
      return
    }
    if (request.method() === 'GET' && pathname === '/api/portal/push/public-key') {
      await json(route, { public_key: options.pushPublicKey === undefined ? E2E_VAPID_PUBLIC_KEY : options.pushPublicKey })
      return
    }
    if (request.method() !== 'GET' && (pathname.startsWith('/api/portal/push/') || pathname.startsWith('/api/portal/notifications/'))) {
      log.pushCalls.push({ call: `${request.method()} ${pathname}`, body: request.postDataJSON(), authorization: request.headers().authorization ?? null })
      await route.fulfill({ status: 204 })
      return
    }
    if (request.method() === 'GET' && pathname === '/api/portal/schedule') {
      await json(route, schedule)
      return
    }
    if (request.method() === 'GET' && pathname === '/api/detail-requests/my') {
      await json(route, requests)
      return
    }

    await json(route, { detail: `Unexpected E2E request: ${request.method()} ${pathname}` }, 501)
  })
  return log
}
