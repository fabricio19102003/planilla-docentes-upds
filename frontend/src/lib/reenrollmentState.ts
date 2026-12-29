// Shared types and pure helpers for re-enrollment: staff inbox, windows and student portal accounts.

export type BadgeVariant = 'success' | 'error' | 'warning' | 'info' | 'outline'
export type RequestStatusValue = 'pendiente' | 'realizada' | 'observada' | 'anulada'
export type ObservationReason = 'documentos_migracion' | 'pago_pendiente' | 'otro' | 'cambio_materias'

export interface PortalAccount {
  is_active: boolean
  must_change_password: boolean
  /** Only present while the birth date opens the account. */
  birth_date_access?: boolean
  temporary_issued_at: string | null
  last_login: string | null
}

export interface TemporaryCredential {
  student_id: number
  document_number: string
  full_name: string
  temporary_password: string
}

/** The payment-portal period («Año», «Periodo») whose plantillas a window's completion gate looks at. */
export interface PaymentConfig {
  year: number | null
  period: number | null
}

export interface ReenrollmentWindow {
  id: number
  term_code: string
  starts_on: string
  ends_on: string
  is_open: boolean
  requests?: Record<RequestStatusValue, number>
  /** Only in the staff list of windows. */
  payment_config?: PaymentConfig
  /** Days a choice reserves its seat and days to pay after the window closes. */
  seat_days?: number
  payment_days?: number
  payment_deadline?: string
  /** Last day a student may ask for a group change or a withdrawal after completing (inclusive). */
  group_changes_until?: string | null
  withdrawals_until?: string | null
}

export type PaymentStatusValue = 'al_dia' | 'no_al_dia' | 'sin_configurar'

/** A cuota annulled in the report that never paid: neither pays nor blocks, staff reviews it by hand. */
export interface ManualReviewCuota {
  plantilla: string
  codigo_cuota: string
}

/** What the student paid in one live plantilla of the window's period. */
export interface PaidPlantilla {
  plantilla: string
  cuotas: number
  pagadas: number
  monto_total: number
  monto_pagado: number
}

/** Paid amounts of the window's period from the imported reports; no plantillas before a report or without cuotas. */
export interface PaidSummary {
  plantillas: PaidPlantilla[]
  totals: { monto_total: number; monto_pagado: number; monto_pendiente: number }
}

/** What the student still has to pay to be enabled: cuota 1 of each plantilla (report) or the SIPAD computation (no report). */
export interface PaymentDue {
  amount: number
  source: 'report' | 'computed'
  lines: { label: string; amount: number }[]
}

/** The plan of the semester for a subject choice: scholarship, diferenciado or sin beca. */
export interface SemesterPlan {
  /** «fundador», «desafio», «sin_beca», «diferenciado_20», «diferenciado_50»; any other value is shown by its `label`. */
  category: string
  label: string
  cuota: number
  cuotas: number
  total: number
  /** Regular + recursado subjects chosen (pendientes do not count). */
  counted_subjects: number
  /** Subjects of the target semester in the student's plan. Absent in requests stored before the share rule. */
  total_subjects?: number
  /** A diferenciado plan is applied automatically; Registro reviews it before completing the request. */
  review_required?: boolean
  /** «Diferenciado: 3 de 6 materias del semestre (50%)»; null when no review is needed. */
  review_reason?: string | null
}

/** The reprobadas plan: one cuota per charged recursado subject, at most three. */
export interface ReprobadasPlan {
  subjects: number
  charged: number
  cuota: number
  cuotas: number
  total: number
}

export interface ReenrollmentPlans {
  semester: SemesterPlan
  reprobadas: ReprobadasPlan | null
}

/** The answer of the quote endpoint: the plans and the amount missing for a subject choice (S7, S8, S9). */
export interface ReenrollmentQuote {
  plans: ReenrollmentPlans
  due: PaymentDue
}

/** Payment status of a student for a window, from the last payment-portal reports. */
export interface PaymentSummary {
  status: PaymentStatusValue
  /** The amount missing to be enabled (S7); absent from servers before the payment plans. */
  due?: PaymentDue
  /** Paid amounts per plantilla and in total (sent by the API with every status). */
  paid?: PaidSummary
  /** "Cuota 1 de {plantilla} sin pagar", "{n} cuota(s) vencida(s) en {plantilla} ({año}/{periodo})"; when not
   *  controlled yet, what is missing ("Importa el reporte del portal de pagos…"). */
  reasons: string[]
  manual_review: ManualReviewCuota[]
  /** When the last report was imported (UTC, no zone suffix); null before the first import. */
  last_import_at: string | null
}

export interface CurriculumItem {
  code: string | null
  name: string
  semester: number
  is_elective: boolean
}

/** A subject the student cannot take yet because some prerequisites are not approved. */
export interface BlockedSubject {
  code: string
  name: string
  semester: number
  /** Codes of the prerequisites still to approve. */
  missing: string[]
}

/** "Requiere aprobar MRF 0100, LIN 0130" */
export function blockedRequirement(subject: Pick<BlockedSubject, 'missing'>): string {
  return `Requiere aprobar ${subject.missing.join(', ')}`
}

/** An elective slot of the curriculum with the subject the admin fixed for a window (null when none). */
export interface ElectiveSlot {
  slot_id: number
  plan_id: number
  name: string
  semester: number
  subject: { id: number; code: string; name: string } | null
}

export interface UnassignedElective {
  slot_id: number
  name: string
  semester: number
}

/** "Electiva I (semestre 8)" */
export function electiveSlotLabel(slot: Pick<UnassignedElective, 'name' | 'semester'>): string {
  return `${slot.name} (semestre ${slot.semester})`
}

/** The headline of the elective section: how many slots still have no subject. */
export function electivesSummary(slots: Pick<ElectiveSlot, 'subject'>[]): string {
  if (slots.length === 0) return 'La malla no tiene electivas.'
  const missing = slots.filter((slot) => slot.subject === null).length
  return missing === 0
    ? `Las ${slots.length} electiva(s) tienen materia asignada.`
    : `${missing} de ${slots.length} electiva(s) sin materia asignada.`
}

export interface Scholarship {
  category: 'fundador' | 'desafio' | 'sin_beca'
  label: string
  average: number | null
  never_failed: boolean
  cuota: number
  cuotas: number
  total: number
}

export interface RecursadoFee {
  per_subject: number
  subjects: number
  charged_subjects: number
  total: number
}

export interface Eligibility {
  last_term: string | null
  graded_term: string | null
  primary_semester: number | null
  target_semester: number | null
  regular: CurriculumItem[]
  recursado: CurriculumItem[]
  pending: CurriculumItem[]
  /** Subjects held back by unapproved prerequisites; empty when none are loaded. */
  blocked?: BlockedSubject[]
  scholarship: Scholarship
  recursado_fee: RecursadoFee
}

/** One published class block a student would take in a group (weekday in English, times as "HH:MM"). */
export interface GroupBlock {
  subject_code: string
  subject_name: string
  weekday: string
  start_time: string
  end_time: string
}

export interface GroupOption {
  id: number
  code: string
  shift: string
  semester: number
  capacity: number | null
  taken: number
  free: number | null
  is_full: boolean
  blocks: GroupBlock[]
}

export interface GroupRef { id: number; code: string; shift: string }

/** The group Registro assigned to a recursado/pendiente subject, with the published blocks of that subject in it. */
export interface ItemGroup extends GroupRef { blocks: GroupBlock[] }

/** A recursado or pendiente subject of a request; the group is null until Registro assigns one. */
export interface RequestItem {
  id: number
  kind: 'recursado' | 'pendiente'
  subject_code: string
  subject_name: string
  semester: number
  group: ItemGroup | null
}

/** A group Registro can give an item: places, the item's blocks and the clash it would cause, if any. */
export interface CandidateGroup extends GroupOption {
  clash: string | null
  selected: boolean
}

export interface ReenrollmentRequest {
  id: number
  window_id: number
  term_code: string
  target_semester: number
  status: RequestStatusValue
  /** The group and the subjects cannot change while Registro reviews the request (pendiente, observada). */
  locked?: boolean
  main_group: GroupRef
  items: RequestItem[]
  /** Items still without a group; completing the request needs none. */
  unscheduled_count: number
  observation_reason: ObservationReason | null
  observation_label: string | null
  observation_message: string | null
  snapshot: Pick<Eligibility, 'scholarship' | 'recursado_fee' | 'regular' | 'recursado' | 'pending'> & { plans?: ReenrollmentPlans }
  submitted_at: string
  handled_at: string | null
  /** Sent only while Registro has it annulled. */
  annulled_at?: string | null
  /** When the system released the seat for lack of payment. */
  released_at?: string | null
}

/** The staff badge of a request whose plan Registro must review; null for any other plan. */
export function planReviewBadge(row: Pick<InboxRow, 'review_required' | 'review_reason'> | undefined): { label: string; variant: 'warning'; title: string | undefined } | null {
  if (!row?.review_required) return null
  return { label: 'Plan diferenciado: revisar', variant: 'warning', title: row.review_reason ?? undefined }
}

/** What the staff detail says about the semester plan of a request: the plan, why it needs a review and how many subjects it covers. */
export function planReviewNotice(plan: Pick<SemesterPlan, 'label' | 'review_required' | 'review_reason'> | undefined): { title: string; reason: string | null } | null {
  if (!plan?.review_required) return null
  return { title: `${plan.label}: revisar el plan antes de marcar la solicitud como realizada`, reason: plan.review_reason ?? null }
}

export interface InboxRow {
  released_at?: string | null
  id: number
  student_id: number
  document_number: string
  full_name: string
  is_foreign: boolean
  /** Null for students who are not foreign. */
  migration_regularizado: boolean | null
  target_semester: number
  main_group_code: string
  main_group_shift: string
  status: RequestStatusValue
  recursado_count: number
  pending_count: number
  /** Subjects of the request still without a group (Registro assigns them). */
  unscheduled_count: number
  scholarship_label: string | null
  /** The semester plan is a diferenciado one: Registro reviews it before completing the request. */
  review_required: boolean
  review_reason: string | null
  submitted_at: string
  payment: PaymentSummary
  /** The staff member responsible for the ticket; null while nobody took it. */
  assignee: Assignee | null
}

export interface Assignee {
  id: number
  full_name: string
}

export type RequestEventKind =
  | 'submitted' | 'resubmitted' | 'cancelled' | 'completed' | 'observed' | 'reopened' | 'assigned' | 'unassigned' | 'note' | 'scheduled'
  | 'chosen' | 'expired' | 'payment_validated' | 'plan_ticket_opened' | 'plan_ticket_resolved' | 'annulled' | 'term_extended'

/** One entry of a request's history; notes are internal and never reach the student. */
export interface RequestEvent {
  id: number
  kind: RequestEventKind
  actor_user_id: number | null
  actor_name: string
  message: string | null
  details: Record<string, unknown> | null
  /** UTC, no zone suffix. */
  created_at: string
}

export interface WindowMetrics {
  window_id: number
  term_code: string
  total: number
  by_status: Record<RequestStatusValue, number>
  pending_by_payment: Record<PaymentStatusValue, number>
  pending_unassigned: number
  open_by_assignee: { user_id: number | null; full_name: string | null; pendiente: number; observada: number }[]
  completed_per_day: { date: string; count: number }[]
  /** Chosen requests that have not reached the inbox yet. */
  waiting_payment?: number
  /** Hours from submitting to the first staff answer (median); null before any request was handled. */
  median_hours_to_handle: number | null
  by_semester: ({ semester: number } & Record<RequestStatusValue, number>)[]
}

export interface Inbox {
  window: ReenrollmentWindow | null
  items: InboxRow[]
  total: number
  page: number
  page_size: number
}

export const INBOX_PAGE_SIZE = 25

export const OBSERVATION_REASONS: { value: ObservationReason; label: string }[] = [
  { value: 'documentos_migracion', label: 'Documento de identidad' },
  { value: 'pago_pendiente', label: 'Pago pendiente' },
  { value: 'otro', label: 'Otro' },
  { value: 'cambio_materias', label: 'Cambio de materias' },
]

/** The observe form sends only with a reason chosen by Registro (none is preselected) and a message of 5+ characters. */
export function observationReady(reason: ObservationReason | '', message: string): boolean {
  return reason !== '' && message.trim().length >= 5
}

/** Why «Enviar observación» is off, or null when it is allowed (same rule as `observationReady`). */
export function observationBlockReason(reason: ObservationReason | '', message: string): string | null {
  if (reason === '') return 'Elige el motivo para enviar la observación.'
  if (message.trim().length < 5) return 'Escribe el mensaje para el estudiante (al menos 5 caracteres).'
  return null
}

const REQUEST_STATUSES: Record<RequestStatusValue, { label: string; variant: BadgeVariant }> = {
  pendiente: { label: 'Pendiente', variant: 'warning' },
  realizada: { label: 'Realizada', variant: 'success' },
  observada: { label: 'Observada', variant: 'error' },
  anulada: { label: 'Anulada', variant: 'outline' },
}

export function requestStatus(status: RequestStatusValue) {
  return REQUEST_STATUSES[status]
}

export function accountStatus(account: PortalAccount | null): { label: string; variant: BadgeVariant } {
  if (!account) return { label: 'Sin cuenta', variant: 'outline' }
  if (!account.is_active) return { label: 'Deshabilitada', variant: 'error' }
  if (account.birth_date_access) return { label: 'Por elegir contraseña', variant: 'warning' }
  if (account.must_change_password) return { label: 'Con clave temporal', variant: 'warning' }
  return { label: 'Activa', variant: 'success' }
}

/** What Registro reads in the record: whether the student ever entered, when, and what is pending. */
export function accountSummaryText(
  account: PortalAccount | null, birthDateAvailable: boolean, formatDateTime: (value: string) => string,
): string {
  if (birthDateAvailable && (!account || (account.birth_date_access && !account.last_login))) {
    return 'Todavía no entró: su primera contraseña es su fecha de nacimiento'
  }
  if (!account) return 'Nunca ingresó. Genera una clave temporal para que el estudiante entre con su número de documento.'
  const parts = [account.last_login ? `Último ingreso: ${formatDateTime(account.last_login)}` : 'Nunca ingresó']
  if (account.birth_date_access) {
    parts.push(birthDateAvailable
      ? 'pendiente de elegir su contraseña: entra con su fecha de nacimiento'
      : 'pendiente de elegir su contraseña: el acceso con fecha de nacimiento no está disponible')
  } else if (account.must_change_password) {
    parts.push('pendiente de elegir su contraseña')
  }
  if (account.temporary_issued_at) parts.push(`clave temporal generada: ${formatDateTime(account.temporary_issued_at)}`)
  return parts.join(' · ')
}

export const EARLIEST_BIRTH_DATE = '1900-01-01'

/** Dates are `YYYY-MM-DD`, so they compare as text. The server checks the same again. */
export function canSaveBirthDate(current: string | null, next: string, reason: string, today: string): boolean {
  return next !== current && next >= EARLIEST_BIRTH_DATE && next <= today && reason.trim() !== ''
}

function csvCell(value: string): string {
  // A leading = + - @ (or a tab or CR before one) makes spreadsheets evaluate the cell as a formula.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe
}

export function credentialsCsv(credentials: TemporaryCredential[]): string {
  const rows = [['Documento', 'Nombre', 'Clave temporal'],
    ...credentials.map((c) => [c.document_number, c.full_name, c.temporary_password])]
  return '\uFEFF' + rows.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n'
}

export function formatBs(amount: number): string {
  return `${amount.toLocaleString('es-BO').replaceAll(',', '.')} Bs`
}

export interface InboxFilters {
  status: RequestStatusValue | ''
  semester: string
  search: string
  foreign: 'all' | 'national' | 'foreign'
  page: number
  /** «me», «none» or a user id as text; empty for everyone. */
  assignee?: string
  /** A group id of the window as text: a request matches by its main group or any group of its items; empty for all. */
  group?: string
  /** Table column the server sorts by (empty: oldest submission first) and its direction. */
  sort?: 'submitted' | 'semester' | 'student' | 'payment' | ''
  dir?: 'asc' | 'desc'
}

export function inboxQueryParams(filters: InboxFilters): Record<string, string | number | boolean> {
  const params: Record<string, string | number | boolean> = {}
  if (filters.status) params.status = filters.status
  if (filters.semester) params.semester = Number(filters.semester)
  if (filters.search.trim()) params.search = filters.search.trim()
  if (filters.foreign !== 'all') params.foreign = filters.foreign === 'foreign'
  if (filters.assignee) params.assignee = filters.assignee
  if (filters.group) params.group_id = Number(filters.group)
  if (filters.sort) { params.sort = filters.sort; params.dir = filters.dir ?? 'asc' }
  return { ...params, page: filters.page, page_size: INBOX_PAGE_SIZE }
}

/** Endpoint of the Excel export for a window with the inbox filters (all rows, so no paging). */
export function exportPath(windowId: number, filters: InboxFilters): string {
  const query = new URLSearchParams({ window_id: String(windowId) })
  for (const [name, value] of Object.entries(inboxQueryParams(filters))) {
    if (!['page', 'page_size', 'sort', 'dir'].includes(name)) query.set(name, String(value))
  }
  return `/admin/reenrollment/requests/export.xlsx?${query}`
}

/** A group of the window, as the group filter lists it. */
export interface WindowGroup {
  id: number
  code: string
  semester: number
  shift: string
}

export const ALL_GROUPS = 'all'

/** «Sem. 3 · M-01 · Mañana» */
export function windowGroupLabel(group: Pick<WindowGroup, 'code' | 'semester' | 'shift'>): string {
  return `Sem. ${group.semester} · ${group.code} · ${SHIFT_NAMES[group.shift] ?? group.shift}`
}

/** Options of the «Grupo» filter: the groups of the window, after «Todos los grupos». With a semester chosen, only that semester's groups. */
export function groupFilterItems(groups: WindowGroup[] | undefined, semester = ''): { value: string; label: string }[] {
  return [
    { value: ALL_GROUPS, label: 'Todos los grupos' },
    ...(groups ?? [])
      .filter((group) => !semester || String(group.semester) === semester)
      .map((group) => ({ value: String(group.id), label: windowGroupLabel(group) })),
  ]
}

/**
 * The filters after a change: back to the first page, and a chosen group that does not belong to the semester now
 * chosen is cleared (the group list only offers that semester's groups). An unknown group list never clears it.
 */
export function withInboxFilter(filters: InboxFilters, patch: Partial<InboxFilters>, groups: WindowGroup[] | undefined): InboxFilters {
  const next = { ...filters, page: 1, ...patch }
  if (next.semester && next.group && groups) {
    const chosen = groups.find((group) => String(group.id) === next.group)
    if (chosen && String(chosen.semester) !== next.semester) next.group = ''
  }
  return next
}

export function windowState(window: ReenrollmentWindow, today: string): { label: string; variant: BadgeVariant } {
  if (window.is_open) return { label: 'Abierta', variant: 'success' }
  return today < window.starts_on ? { label: 'Programada', variant: 'info' } : { label: 'Cerrada', variant: 'outline' }
}

// ── Payment control (payment-portal report) ──────────────────────────────────

const PAYMENT_BADGES: Record<PaymentStatusValue, { label: string; variant: BadgeVariant }> = {
  al_dia: { label: 'Al día', variant: 'success' },
  no_al_dia: { label: 'Con pagos pendientes', variant: 'error' },
  sin_configurar: { label: 'Pagos sin controlar', variant: 'outline' },
}

export function paymentBadge(status: PaymentStatusValue) {
  return PAYMENT_BADGES[status]
}

/** Why staff cannot mark the request as done yet, as the API says it; null when payment allows it. */
export function paymentBlockReason(payment: Pick<PaymentSummary, 'status' | 'reasons'> | undefined): string | null {
  if (!payment || payment.status === 'al_dia') return null
  if (payment.status === 'sin_configurar') return payment.reasons[0] ?? 'Configura el período de pago de la ventana antes de completar rematrículas'
  return `No se puede completar: ${payment.reasons.join('; ')}`
}

export interface StudentPaymentCopy {
  tone: 'ok' | 'bad' | 'neutral'
  title: string
  /** What is still missing, as the report shows it. */
  reasons: string[]
  updated: string
}

/** What the student reads about their own payment: the state, what is missing and when the report was imported. */
export function studentPaymentCopy(payment: PaymentSummary): StudentPaymentCopy {
  const updated = lastImportLabel(payment.last_import_at)
  if (payment.status === 'al_dia') return { tone: 'ok', title: 'Tus pagos están al día', reasons: [], updated }
  if (payment.status === 'no_al_dia') return { tone: 'bad', title: 'Tienes pagos pendientes', reasons: payment.reasons, updated }
  return { tone: 'neutral', title: 'Registro todavía no controla tus pagos en esta rematrícula', reasons: [], updated }
}

/** "Revisión manual: C-1 (PLANTILLA II/2026), C-2 (PLANTILLA II/2026)" */
export function manualReviewText(cuotas: ManualReviewCuota[]): string {
  return `Revisión manual: ${cuotas.map((c) => `${c.codigo_cuota} (${c.plantilla})`).join(', ')}`
}

/** The payment period typed by staff: both a 4-digit year and a period 1-9, or both empty; null when invalid. */
export function paymentPeriodPayload(yearText: string, periodText: string): PaymentConfig | null {
  const year = yearText.trim()
  const period = periodText.trim()
  if (!year && !period) return { year: null, period: null }
  if (!/^\d{4}$/.test(year) || !/^[1-9]$/.test(period)) return null
  return { year: Number(year), period: Number(period) }
}

/** "Año 2026 · Periodo 2", as the payment portal names its columns. */
export function paymentPeriodLabel(config: PaymentConfig | undefined): string {
  if (!config || config.year === null || config.period === null) return 'Sin período de pago'
  return `Año ${config.year} · Período ${config.period}`
}

const importTimeFormatter = new Intl.DateTimeFormat('es-BO', {
  day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  timeZone: 'America/La_Paz',
})

/** The API sends UTC times without a zone suffix; show them in Bolivia time. */
export function formatImportTime(value: string): string {
  const utc = /(Z|[+-]\d{2}:\d{2})$/.test(value) ? value : `${value}Z`
  return importTimeFormatter.format(new Date(utc)).replace(',', '')
}

export function lastImportLabel(lastImportAt: string | null): string {
  return lastImportAt ? `Último reporte importado el ${formatImportTime(lastImportAt)}` : 'Todavía no se importó ningún reporte de pagos'
}

export interface PaymentImportReceipt {
  id: number
  file_name: string | null
  user: string | null
  counts: Record<'filas_leidas' | 'nuevas' | 'actualizadas' | 'pagadas_nuevas' | 'alertas' | 'documentos_no_reconocidos', number>
  imported_at: string
}

// ── Recursado and pendiente subjects scheduled by Registro ───────────────────

const SHIFT_NAMES: Record<string, string> = { M: 'Mañana', T: 'Tarde', N: 'Noche' }
const WEEKDAY_NAMES: Record<string, string> = {
  monday: 'lunes', tuesday: 'martes', wednesday: 'miércoles', thursday: 'jueves', friday: 'viernes', saturday: 'sábado', sunday: 'domingo',
}
export const UNSCHEDULED_LABEL = 'Por asignar'
export const UNSCHEDULED_HINT = 'Horario por asignar'

/** «lunes 08:00–10:00». */
export function blockLine(block: Pick<GroupBlock, 'weekday' | 'start_time' | 'end_time'>): string {
  return `${WEEKDAY_NAMES[block.weekday] ?? block.weekday} ${block.start_time}–${block.end_time}`
}

/** «M-01 · Mañana», or «Por asignar» while Registro has not given the subject a group. */
export function itemGroupLabel(item: Pick<RequestItem, 'group'>): string {
  if (!item.group) return UNSCHEDULED_LABEL
  return `${item.group.code} · ${SHIFT_NAMES[item.group.shift] ?? item.group.shift}`
}

/** The schedule lines of an item's group: its blocks, or «Horario por asignar» when nothing is assigned yet. */
export const UNPUBLISHED_HINT = 'Grupo asignado; el horario se publica pronto'

export function itemScheduleLines(item: Pick<RequestItem, 'group'>): string[] {
  if (!item.group) return [UNSCHEDULED_HINT]
  // A group without published blocks for this subject: assigned, but its timetable is not out yet.
  if (item.group.blocks.length === 0) return [UNPUBLISHED_HINT]
  return item.group.blocks.map(blockLine)
}

/** One option of the group select: «M-01 · Mañana · 3 cupos libres», plus «· choca con …» when it clashes. */
export function candidateLabel(group: Pick<CandidateGroup, 'code' | 'shift' | 'free' | 'is_full' | 'clash'>): string {
  const base = `${group.code} · ${SHIFT_NAMES[group.shift] ?? group.shift}`
  const seats = group.free === null ? '' : group.is_full ? ' · sin cupos' : ` · ${group.free} ${group.free === 1 ? 'cupo libre' : 'cupos libres'}`
  return `${base}${seats}${group.clash ? ' · con choque de horario' : ''}`
}

/** A candidate Registro cannot pick: full (unless it is already the selected one) or clashing. */
export function candidateDisabled(group: Pick<CandidateGroup, 'is_full' | 'clash' | 'selected'>): boolean {
  return !group.selected && (group.is_full || group.clash !== null)
}

/** «2 de 3 materias con grupo», or null when the request has no recursado or pendiente subject. */
export function schedulingProgress(items: Pick<RequestItem, 'group'>[]): string | null {
  if (items.length === 0) return null
  return `${items.filter((item) => item.group).length} de ${items.length} materias con grupo`
}

// ── Groups of the semester with their capacity ───────────────────────────────

/** A group of the request's target semester with its places. */
export interface RequestGroup {
  id: number
  code: string
  shift: string
  semester: number
  capacity: number | null
  taken: number
  free: number | null
  is_full: boolean
}

export interface RequestGroups {
  target_semester: number
  main_group_id: number | null
  groups: RequestGroup[]
}

export type CapacityTone = 'success' | 'warning' | 'destructive' | 'neutral'

export interface CapacityView {
  /** Bar fill, 0-100 (a full or over-booked group fills the bar). */
  percent: number
  tone: CapacityTone
  full: boolean
  /** False while the group has no capacity set. */
  defined: boolean
  /** «10 / 40» */
  numbers: string
  /** «30 cupos libres», «1 cupo libre», «Lleno» or «Sin cupo definido». */
  status: string
}

/** Share of free places at which a group starts to warn. */
const LOW_CAPACITY_SHARE = 0.2

/** What the capacity bar and badge of a group show: fill, tone, «taken / capacity» and the free-places text. */
export function capacityView(group: Pick<RequestGroup, 'capacity' | 'taken' | 'free' | 'is_full'>): CapacityView {
  const { capacity, taken } = group
  if (capacity === null || capacity <= 0) {
    return { percent: 0, tone: 'neutral', full: false, defined: false, numbers: `${taken} / —`, status: 'Sin cupo definido' }
  }
  const free = Math.max(0, group.free ?? capacity - taken)
  const full = group.is_full || free === 0
  const numbers = `${taken} / ${capacity}`
  if (full) return { percent: 100, tone: 'destructive', full: true, defined: true, numbers, status: 'Lleno' }
  return {
    percent: Math.min(100, Math.round((taken / capacity) * 100)),
    tone: free / capacity <= LOW_CAPACITY_SHARE ? 'warning' : 'success',
    full: false,
    defined: true,
    numbers,
    status: `${free} ${free === 1 ? 'cupo libre' : 'cupos libres'}`,
  }
}

/** «M-01 · Mañana» */
export function groupCodeShift(group: Pick<RequestGroup, 'code' | 'shift'>): string {
  return `${group.code} · ${SHIFT_NAMES[group.shift] ?? group.shift}`
}

/** The groups of the semester with the request's main group first, then by code. */
export function orderRequestGroups(groups: RequestGroup[], mainGroupId: number | null): { group: RequestGroup; isMain: boolean }[] {
  return groups
    .map((group) => ({ group, isMain: group.id === mainGroupId }))
    .sort((a, b) => Number(b.isMain) - Number(a.isMain) || a.group.code.localeCompare(b.group.code))
}

/** «3 grupos · 2 con cupos libres · 1 lleno» */
export function requestGroupsSummary(groups: RequestGroup[]): string {
  if (groups.length === 0) return 'Sin grupos listos en este semestre'
  const full = groups.filter((group) => capacityView(group).full).length
  const open = groups.filter((group) => { const view = capacityView(group); return !view.full && view.defined }).length
  return `${groups.length} ${groups.length === 1 ? 'grupo' : 'grupos'} · ${open} con cupos libres · ${full} ${full === 1 ? 'lleno' : 'llenos'}`
}

// ── Change of the main group ─────────────────────────────────────────────────

/** Only a request that is not anulada can have its main group changed by Registro. */
export function canChangeMainGroup(status: RequestStatusValue): boolean {
  // A completed request changes through its own ticket (enrollment-changes C12).
  return status === 'pendiente' || status === 'observada'
}

/** Whether a group tile of the semester panel can be picked as the new main group, and why not. */
export function groupPickState(group: RequestGroup, mainGroupId: number | null): { selectable: boolean; reason: string | null } {
  if (group.id === mainGroupId) return { selectable: false, reason: 'Grupo actual' }
  const view = capacityView(group)
  if (view.full) return { selectable: false, reason: 'Lleno' }
  if (!view.defined) return { selectable: false, reason: 'Sin cupo definido' }
  return { selectable: true, reason: null }
}

export const MAIN_GROUP_REASON_MIN = 5
export const MAIN_GROUP_REASON_MAX = 500

/** What is missing before the change can be reviewed (same wording as the server), or null when it is ready. */
export function mainGroupChangeProblem({ groupId, currentGroupId, reason }: {
  groupId: number | null; currentGroupId: number | null; reason: string
}): string | null {
  if (groupId === null) return 'Elige el grupo nuevo'
  if (groupId === currentGroupId) return 'La solicitud ya está en ese grupo'
  const text = reason.trim()
  if (text.length === 0) return 'Escribe el motivo del cambio'
  if (text.length < MAIN_GROUP_REASON_MIN) return `El motivo debe tener al menos ${MAIN_GROUP_REASON_MIN} caracteres`
  if (text.length > MAIN_GROUP_REASON_MAX) return `El motivo no puede superar los ${MAIN_GROUP_REASON_MAX} caracteres`
  return null
}

/** A subject that went back to «Por asignar» when the main group changed. */
export interface UnassignedItem { subject_code: string; subject_name: string }

const itemsLabel = (items: UnassignedItem[]) => items.map((item) => `${item.subject_name} (${item.subject_code})`).join(', ')

/**
 * Body of the confirmation dialog: from → to, the reason, and the subjects with a group that go back to «Por asignar»
 * if their schedule clashes with the new group (the server decides which ones and lists them afterwards).
 */
export function mainGroupChangeSummary({ studentName, from, to, reason, items }: {
  studentName: string
  from: Pick<RequestGroup, 'code' | 'shift'>
  to: Pick<RequestGroup, 'code' | 'shift'>
  reason: string
  items: Pick<RequestItem, 'subject_code' | 'subject_name' | 'group'>[]
}): { title: string; confirmLabel: string; rows: { label: string; value: string }[]; warning: string | null; consequence: string } {
  const assigned = items.filter((item) => item.group)
  return {
    title: 'Cambiar el grupo principal',
    confirmLabel: 'Cambiar grupo',
    rows: [
      { label: 'Estudiante', value: studentName },
      { label: 'Grupo actual', value: groupCodeShift(from) },
      { label: 'Grupo nuevo', value: groupCodeShift(to) },
      { label: 'Motivo', value: reason.trim() },
    ],
    warning: assigned.length > 0 ? `Si el horario de estas materias choca con el nuevo grupo, vuelven a «Por asignar»: ${itemsLabel(assigned)}.` : null,
    consequence: 'El estudiante verá el aviso y el motivo en su rematrícula; el comprobante y el horario siguen al grupo nuevo.',
  }
}

/** One line after the change: the new group and the subjects the server sent back to «Por asignar». */
export function mainGroupChangeNotice(toCode: string, unassigned: UnassignedItem[]): string {
  const base = `El grupo principal ahora es ${toCode}.`
  return unassigned.length > 0 ? `${base} Volvieron a «Por asignar»: ${itemsLabel(unassigned)}.` : base
}

/** The change a history event records (a note with `details.type` main_group_changed), or null for any other event. */
export function mainGroupChangeOf(event: Pick<RequestEvent, 'details'>): { fromCode: string; toCode: string; reason: string; unassigned: UnassignedItem[] } | null {
  const details = event.details
  if (!details || details.type !== 'main_group_changed') return null
  const text = (value: unknown) => (typeof value === 'string' ? value : '')
  return {
    fromCode: text(details.from_code),
    toCode: text(details.to_code),
    reason: text(details.reason),
    unassigned: Array.isArray(details.unassigned_items) ? (details.unassigned_items as UnassignedItem[]) : [],
  }
}

// ── Tones of the staff sheet ─────────────────────────────────────────────────

export type SheetTone = 'success' | 'warning' | 'destructive' | 'info' | 'violet' | 'cyan' | 'primary' | 'neutral'

/** Colour family of the sheet header band by request status. */
export function statusTone(status: RequestStatusValue): SheetTone {
  return { pendiente: 'warning', observada: 'destructive', realizada: 'success', anulada: 'neutral' }[status] as SheetTone
}

/** Payment reads green when it is up to date and amber when it is pending; not controlled stays neutral. */
export function paymentTone(status: PaymentStatusValue): SheetTone {
  return { al_dia: 'success', no_al_dia: 'warning', sin_configurar: 'neutral' }[status] as SheetTone
}

// ── What the student already paid ────────────────────────────────────────────

export interface PaidLine { plantilla: string; detail: string; amount: string }
export interface PaidView {
  lines: PaidLine[]
  paid: string
  pending: string
  total: string
}

/** The paid amounts as the student's summary shows them; null when the reports have no cuota of the period yet. */
export function paidView(paid: PaidSummary | undefined): PaidView | null {
  if (!paid || paid.plantillas.length === 0) return null
  return {
    lines: paid.plantillas.map((item) => ({
      plantilla: item.plantilla,
      detail: `${item.pagadas} de ${item.cuotas} ${item.cuotas === 1 ? 'cuota pagada' : 'cuotas pagadas'}`,
      amount: formatBs(item.monto_pagado),
    })),
    paid: formatBs(paid.totals.monto_pagado),
    pending: formatBs(paid.totals.monto_pendiente),
    total: formatBs(paid.totals.monto_total),
  }
}
