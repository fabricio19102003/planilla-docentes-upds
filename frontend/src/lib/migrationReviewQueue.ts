// Types and pure helpers of the staff review queue for the migration documents students upload (S9).
// The API shape lives here, in one place: when the backend renames a field, this module is the only one to change.
import { formatExpiry, type IdentityDocument } from './migrationDocumentsState.ts'
import type { DecisionSource, SubmissionAlternative, SubmissionStatus } from './migrationSubmissions.ts'
import { MIN_REASON_LENGTH, reasonProblem } from './migrationSubmissions.ts'
import type { BadgeVariant, PaymentStatusValue, RequestStatusValue } from './reenrollmentState.ts'

// ── API contract: GET /api/admin/migration-documents/review-queue ───────────────────────────────────────────────────────

export const QUEUE_ENDPOINT = '/admin/migration-documents/review-queue'
export const DEFAULT_PAGE_SIZE = 50

/** The three stored statuses plus «por vencer» and «vencido» of approved documents. */
/** The national «cédula de identidad» is reviewed in the same queue as the migratory alternatives (enrollment-order S1). */
export type ReviewAlternative = SubmissionAlternative | 'cedula_identidad'
export type DocumentKind = 'migratorio' | 'cedula'
export type KindFilter = 'all' | DocumentKind
export type DocumentSide = 'front' | 'back'

export type EffectiveStatus = 'en_revision' | 'rechazado' | 'aprobado' | 'por_vencer' | 'vencido'

/** Status filter and counter keys: «con ticket» is the part of «en revisión» with an open ticket. */
export type QueueStatus = EffectiveStatus | 'con_ticket'

export interface ReasonLabel {
  code: string
  label: string
}

export interface QueueTicket {
  id: number
  origin: 'verificacion' | 'reapertura'
  reasons: ReasonLabel[]
  note: string | null
  opened_at: string
}

/** What was read from the file: untrusted text, only ever shown as plain text. */
export interface ExtractedData {
  document_type?: SubmissionAlternative | 'otro' | null
  holder_name?: string | null
  issued_on?: string | null
  expires_on?: string | null
  uncertain?: ('document_type' | 'holder_name' | 'issued_on' | 'expires_on')[]
}

export interface QueueVerification {
  outcome: string
  reasons: ReasonLabel[]
  extracted: ExtractedData
  created_at: string
}

export interface QueueStudent {
  id: number
  full_name: string
  document_number: string
  nationality: string | null
  career: string | null
  semester: number | null
}

export interface QueueReenrollment {
  request_status: RequestStatusValue | null
  blocked_by_migration: boolean
}

export interface QueuePreviousSubmission {
  id: number
  status: SubmissionStatus
  created_at: string
  rejection_reason: string | null
}

export interface ReviewQueueItem {
  id: number
  status: SubmissionStatus
  /** The status to show: an approved document past its expiry date is «vencido», one expiring within 30 days «por_vencer». */
  effective_status: EffectiveStatus
  alternative: ReviewAlternative
  alternative_label: string
  document_kind: DocumentKind
  original_name: string
  content_type: string
  size_bytes: number
  /** Sides of this kind of document; one sent before the back was asked for has one file all the same. */
  sides: number
  /** The back side came as a second file. */
  has_back: boolean
  back_original_name: string | null
  back_content_type: string | null
  back_size_bytes: number | null
  rejection_reason: string | null
  expires_on: string | null
  issued_on: string | null
  decision_source: DecisionSource | null
  /** The open ticket, if a person has to look. */
  ticket: QueueTicket | null
  /** The latest active automatic verification, if there is one. */
  verification: QueueVerification | null
  created_at: string
  reviewed_at: string | null
  reviewed_by_name: string | null
  waiting_since: string
  student: QueueStudent
  reenrollment: QueueReenrollment
  payment: { status: PaymentStatusValue }
  previous_submissions: QueuePreviousSubmission[]
}

export type QueueCounts = Record<QueueStatus, number>

export interface ReviewQueueResponse {
  items: ReviewQueueItem[]
  total: number
  page: number
  page_size: number
  counts: QueueCounts
  /** Days a proof of procedure stays valid when it prints no expiry. */
  proof_validity_days: number
}

export interface QueueQuery {
  status: QueueStatus
  search: string
  page: number
  pageSize?: number
  kind?: KindFilter
}

/** The query string of the review queue: an empty search is not sent. */
export function queueParams({ status, search, page, pageSize = DEFAULT_PAGE_SIZE, kind = 'all' }: QueueQuery) {
  const term = search.trim()
  return { status, ...(term ? { search: term } : {}), ...(kind !== 'all' ? { kind } : {}), page, page_size: pageSize }
}

export const KIND_FILTERS: { value: KindFilter; label: string }[] = [
  { value: 'all', label: 'Todos' },
  { value: 'migratorio', label: 'Migratorios' },
  { value: 'cedula', label: 'Cédulas' },
]

export const QUEUE_FILTERS: { value: QueueStatus; label: string; hint?: string }[] = [
  { value: 'en_revision', label: 'En revisión' },
  { value: 'con_ticket', label: 'Con ticket', hint: 'En revisión con un ticket abierto' },
  { value: 'rechazado', label: 'Rechazados' },
  { value: 'aprobado', label: 'Aprobados' },
  { value: 'por_vencer', label: 'Por vencer', hint: 'Aprobados que vencen en los próximos 30 días' },
  { value: 'vencido', label: 'Vencidos', hint: 'Aprobados con la fecha de vencimiento pasada' },
]

export function filterLabel(status: QueueStatus): string {
  return QUEUE_FILTERS.find((filter) => filter.value === status)?.label ?? status
}

// ── Links into the queue ─────────────────────────────────────────────────────

/** Days before the expiry from which an approved document is «por vencer», as the API filters it. */
const EXPIRING_DAYS = 30

export interface QueueLink { status: QueueStatus; search: string; selectedId: number | null }

/** The review queue opened on the upload that decides a student's status; null when no upload does. */
export function reviewQueuePath(document: IdentityDocument, documentNumber: string, today: string): string | null {
  const { status, submission_id: id, expires_on: expiresOn } = document
  if (id === null || status === 'sin_documento') return null
  const soon = status === 'aprobado' && expiresOn !== null && daysBetween(today, expiresOn) <= EXPIRING_DAYS
  const query = new URLSearchParams({ status: soon ? 'por_vencer' : status, search: documentNumber, submission: String(id) })
  return `/migration-documents?${query}`
}

/** What a link asks the queue to show; anything unknown keeps the usual start. */
export function queueLinkFromParams(params: URLSearchParams): QueueLink {
  const status = QUEUE_FILTERS.find((filter) => filter.value === params.get('status'))?.value ?? 'en_revision'
  const id = Number(params.get('submission'))
  return { status, search: params.get('search')?.trim() ?? '', selectedId: Number.isInteger(id) && id > 0 ? id : null }
}

// ── Status, waiting time and expiry text ────────────────────────────────────────────────────────────────────────────────

export type BadgeIcon = 'clock' | 'x' | 'check' | 'alert'

const BADGES: Record<EffectiveStatus, { label: string; variant: BadgeVariant; icon: BadgeIcon }> = {
  en_revision: { label: 'En revisión', variant: 'warning', icon: 'clock' },
  rechazado: { label: 'Rechazado', variant: 'error', icon: 'x' },
  aprobado: { label: 'Aprobado', variant: 'success', icon: 'check' },
  por_vencer: { label: 'Por vencer', variant: 'warning', icon: 'clock' },
  vencido: { label: 'Vencido', variant: 'error', icon: 'alert' },
}

export function effectiveBadge(status: EffectiveStatus) {
  return BADGES[status]
}

/** A document waiting more than two days for a decision is flagged. */
export const LATE_AFTER_MINUTES = 2880

const HAS_OFFSET = /(?:Z|[+-]\d{2}:?\d{2})$/i

/** Milliseconds of an API timestamp. The API sends naive UTC («2026-12-14T10:30:00»): without an offset it is read as UTC, never as the browser's time zone. */
export function parseApiDate(value: string): number {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return Date.parse(`${value}T00:00:00Z`)
  return Date.parse(HAS_OFFSET.test(value) ? value : `${value}Z`)
}

const boliviaClock = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/La_Paz', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

function boliviaPart(value: string, type: string): string {
  return boliviaClock.formatToParts(parseApiDate(value)).find((part) => part.type === type)?.value ?? ''
}

/** yyyy-mm-dd of an API timestamp in Bolivia. */
export function boliviaDay(value: string): string {
  return `${boliviaPart(value, 'year')}-${boliviaPart(value, 'month')}-${boliviaPart(value, 'day')}`
}

/** HH:mm of an API timestamp in Bolivia. */
export function boliviaTime(value: string): string {
  return `${boliviaPart(value, 'hour')}:${boliviaPart(value, 'minute')}`
}

/** dd/mm/yyyy of an API timestamp in Bolivia. */
export function boliviaDate(value: string): string {
  return formatExpiry(boliviaDay(value))
}

export function waitingMinutes(since: string, now: number): number {
  return Math.max(0, Math.floor((now - parseApiDate(since)) / 60_000))
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`
}

export function waitingText(since: string, now: number): string {
  const minutes = waitingMinutes(since, now)
  if (minutes < 1) return 'hace un momento'
  if (minutes < 60) return `hace ${minutes} min`
  if (minutes < 1440) return `hace ${Math.floor(minutes / 60)} h`
  return `hace ${plural(Math.floor(minutes / 1440), 'día', 'días')}`
}

export function isLate(item: Pick<ReviewQueueItem, 'effective_status' | 'waiting_since'>, now: number): boolean {
  return item.effective_status === 'en_revision' && waitingMinutes(item.waiting_since, now) > LATE_AFTER_MINUTES
}

function toUtcDay(iso: string): number {
  const [year, month, day] = iso.split('-').map(Number)
  return Date.UTC(year, month - 1, day)
}

/** Calendar days from `from` to `to` (both yyyy-mm-dd). */
function daysBetween(from: string, to: string): number {
  return Math.round((toUtcDay(to) - toUtcDay(from)) / 86_400_000)
}

export function expiryText(expiresOn: string | null, today: string): string {
  if (!expiresOn) return 'sin vencimiento'
  const days = daysBetween(today, expiresOn)
  if (days < 0) return `Vencido hace ${plural(-days, 'día', 'días')}`
  if (days === 0) return 'Vence hoy'
  if (days <= EXPIRING_DAYS) return `Vence en ${plural(days, 'día', 'días')}`
  return `Vence ${formatExpiry(expiresOn)}`
}

type RowAgeItem = Pick<ReviewQueueItem, 'effective_status' | 'waiting_since' | 'reviewed_at' | 'expires_on'>

/** The muted text under the name of a row, and whether the wait is late. */
export function rowAge(item: RowAgeItem, today: string, now: number): { text: string; late: boolean } {
  if (item.effective_status === 'en_revision') {
    const late = isLate(item, now)
    const text = waitingText(item.waiting_since, now)
    return { text: late ? `Espera ${text.replace('hace ', '')}` : text, late }
  }
  if (item.effective_status === 'rechazado') {
    return { text: item.reviewed_at ? `rechazado ${boliviaDate(item.reviewed_at)}` : 'rechazado', late: false }
  }
  return { text: expiryText(item.expires_on, today), late: false }
}

/** The document that takes the place of the one just decided: the next in the list, else the first left. */
export function nextItemId(items: { id: number }[], currentId: number): number | null {
  const index = items.findIndex((item) => item.id === currentId)
  if (index === -1) return items[0]?.id ?? null
  if (index + 1 < items.length) return items[index + 1].id
  const first = items.find((item) => item.id !== currentId)
  return first?.id ?? null
}

export function pageRange(page: number, pageSize: number, total: number) {
  if (total === 0) return { from: 0, to: 0, pages: 1 }
  return { from: (page - 1) * pageSize + 1, to: Math.min(total, page * pageSize), pages: Math.ceil(total / pageSize) }
}

// ── Empty states ────────────────────────────────────────────────────────────────────────────────────────────────────────

export const NO_SUBMISSIONS = {
  title: 'Todavía no hay documentos subidos',
  text: 'Los estudiantes suben su documento migratorio o su cédula desde el portal; aparecerán aquí en cuanto lo hagan.',
}

export function emptyQueueMessage(status: QueueStatus, { search, reviewedCount }: { search: string; reviewedCount: number }) {
  if (search.trim()) return { title: 'Sin resultados', text: `Ningún documento de «${filterLabel(status)}» coincide con «${search.trim()}».` }
  switch (status) {
    case 'con_ticket':
      return { title: 'Sin tickets', text: 'Ningún documento en revisión tiene un ticket abierto.' }
    case 'en_revision':
      return { title: 'Bandeja al día', text: `No quedan documentos en revisión.${reviewedCount > 0 ? ` Revisaste ${reviewedCount} en esta sesión.` : ''}` }
    case 'rechazado':
      return { title: 'Sin rechazados', text: 'No hay documentos rechazados.' }
    case 'aprobado':
      return { title: 'Sin aprobados', text: 'Todavía no se aprobó ningún documento.' }
    case 'por_vencer':
      return { title: 'Sin documentos por vencer', text: 'Ningún documento aprobado vence en los próximos 30 días.' }
    case 'vencido':
      return { title: 'Sin documentos vencidos', text: 'Ningún documento aprobado está vencido.' }
  }
}

// ── Student context and the effect of a decision ────────────────────────────────────────────────────────────────────────

/** `studied`: there is no request, so it is the last semester studied and not the one being enrolled. */
export function semesterLabel(semester: number | null, studied = false): string {
  return semester === null ? 'Semestre sin definir' : `${semester}.º semestre${studied ? ' cursado' : ''}`
}

const REQUEST_BADGES: Record<RequestStatusValue, { label: string; variant: BadgeVariant }> = {
  pendiente: { label: 'Solicitud pendiente', variant: 'warning' },
  observada: { label: 'Solicitud observada', variant: 'error' },
  realizada: { label: 'Rematrícula realizada', variant: 'success' },
  anulada: { label: 'Solicitud anulada', variant: 'outline' },
}

/** The re-enrollment request of the student and whether the missing document is what blocks it. */
export function requestBadge(reenrollment: QueueReenrollment): { label: string; variant: BadgeVariant } {
  const { request_status: status, blocked_by_migration: blocked } = reenrollment
  if (status === null) return blocked ? { label: 'Rematrícula bloqueada', variant: 'error' } : { label: 'Sin solicitud', variant: 'outline' }
  const badge = REQUEST_BADGES[status]
  return blocked && status !== 'realizada' && status !== 'anulada'
    ? { label: `${badge.label} · bloqueada por migración`, variant: 'error' }
    : badge
}

export type DecisionMode = 'approve' | 'reject'

/** What the decision causes for this student: shown next to the warning that it cannot be undone. */
export function approvalEffect(item: Pick<ReviewQueueItem, 'student' | 'reenrollment' | 'alternative'>, mode: DecisionMode): string {
  if (mode === 'reject') return 'El estudiante verá este motivo en su portal y podrá volver a subir el documento.'
  if (item.alternative === 'cedula_identidad') return 'La cédula queda aprobada para su rematrícula y sus cursos intensivos.'
  const { request_status: status, blocked_by_migration: blocked } = item.reenrollment
  if (status === 'realizada') return 'Sin efecto en la rematrícula: ya fue realizada.'
  if (status === 'pendiente' || status === 'observada') return 'Quita el aviso «Migración pendiente»: Registro podrá marcar su solicitud como realizada.'
  if (blocked) return `Habilita la rematrícula de ${item.student.full_name.split(' ')[0]}: se envía sola a Registro cuando su pago esté validado.`
  return 'El estudiante queda regularizado con este documento mientras esté vigente.'
}

export const ALTERNATIVE_SHORT: Record<ReviewAlternative, string> = {
  visto_fronterizo: 'Tarjeta vecinal fronteriza',
  documento_mercosur: 'Residencia MERCOSUR',
  constancia_tramite: 'Hoja de entrada a trámite',
  cedula_identidad: 'Cédula de identidad',
}

export const SIDE_LABELS: Record<DocumentSide, string> = { front: 'Anverso', back: 'Reverso' }

export function documentSides(item: Pick<ReviewQueueItem, 'has_back'>): DocumentSide[] {
  return item.has_back ? ['front', 'back'] : ['front']
}

type SideItem = Pick<ReviewQueueItem, 'original_name' | 'content_type' | 'size_bytes' | 'back_original_name' | 'back_content_type' | 'back_size_bytes'>

export function sideFile(item: SideItem, side: DocumentSide) {
  return side === 'front'
    ? { original_name: item.original_name, content_type: item.content_type, size_bytes: item.size_bytes }
    : { original_name: item.back_original_name ?? '', content_type: item.back_content_type ?? '', size_bytes: item.back_size_bytes ?? 0 }
}

export function initials(name: string): string {
  const parts = name.split(/\s+/).filter(Boolean).slice(0, 3)
  return parts.filter((_, index) => index !== 1 || parts.length === 2).map((part) => part[0]).join('').toUpperCase()
}

// ── Tickets and who decided ─────────────────────────────────────────────────────────────────────────────────────────────

const TICKET_TITLES: Record<QueueTicket['origin'], string> = {
  verificacion: 'Necesita que lo revise una persona',
  reapertura: 'Registro reabrió la revisión',
}

export function ticketTitle(origin: QueueTicket['origin']): string {
  return TICKET_TITLES[origin]
}

export interface ReadField {
  label: string
  /** null: it could not be read. */
  read: string | null
  /** null: nothing is registered to compare with. */
  registered: string | null
  uncertain: boolean
}

/** The data read from the file next to what is registered about the student and the upload. */
export function readFields(item: Pick<ReviewQueueItem, 'alternative' | 'student'>, extracted: ExtractedData): ReadField[] {
  const { document_type: type, holder_name: holder, issued_on: issued, expires_on: expires, uncertain = [] } = extracted
  const date = (value: string | null | undefined) => (value ? formatExpiry(value) : null)
  return [
    { label: 'Tipo', read: type ? (type === 'otro' ? 'Otro documento' : ALTERNATIVE_SHORT[type]) : null, registered: ALTERNATIVE_SHORT[item.alternative], uncertain: uncertain.includes('document_type') },
    { label: 'Titular', read: holder || null, registered: item.student.full_name, uncertain: uncertain.includes('holder_name') },
    { label: 'Emisión', read: date(issued), registered: null, uncertain: uncertain.includes('issued_on') },
    { label: 'Vencimiento', read: date(expires), registered: null, uncertain: uncertain.includes('expires_on') },
  ]
}

export function decidedBy(item: Pick<ReviewQueueItem, 'decision_source' | 'reviewed_by_name'>): string {
  if (item.decision_source === 'automatica') return 'la verificación automática'
  return item.reviewed_by_name ? `Registro (${item.reviewed_by_name})` : 'Registro'
}

// ── Review settings ─────────────────────────────────────────────────────────────────────────────────────────────────────

export interface ReviewSettings {
  proof_validity_days: number
  daily_upload_limit: number
}

export const SETTINGS_LIMITS: Record<keyof ReviewSettings, [number, number]> = {
  proof_validity_days: [1, 365],
  daily_upload_limit: [1, 20],
}

export function settingProblem(key: keyof ReviewSettings, value: string): string | null {
  const [low, high] = SETTINGS_LIMITS[key]
  const number = Number(value)
  return /^\d+$/.test(value) && number >= low && number <= high ? null : `Escribe un número entero entre ${low} y ${high}.`
}

// ── Expiry choice and the decision form ─────────────────────────────────────────────────────────────────────────────────

export type ExpiryChoice = { kind: 'none' } | { kind: 'months'; months: 6 | 12 } | { kind: 'date'; date: string }

function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export function addMonths(iso: string, months: number): string {
  const [year, month, day] = iso.split('-').map(Number)
  const index = year * 12 + (month - 1) + months
  const targetYear = Math.floor(index / 12)
  const targetMonth = index % 12
  const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate()
  return `${String(targetYear).padStart(4, '0')}-${String(targetMonth + 1).padStart(2, '0')}-${String(Math.min(day, lastDay)).padStart(2, '0')}`
}

export function addDays(iso: string, days: number): string {
  return new Date(toUtcDay(iso) + days * 86_400_000).toISOString().slice(0, 10)
}

/** The one alternative whose expiry the server computes when staff give none. */
export function isProof(alternative: ReviewAlternative): boolean {
  return alternative === 'constancia_tramite'
}

export interface ProofDates {
  /** Empty when staff did not enter it. */
  issuedOn: string
  /** Bolivia date of the upload. */
  uploadedOn: string
  validityDays: number
}

/** The expiry of a proof of procedure approved without an explicit date. */
export function proofExpiry({ issuedOn, uploadedOn, validityDays }: ProofDates) {
  const fromUpload = !issuedOn
  return { expiresOn: addDays(fromUpload ? uploadedOn : issuedOn, validityDays), fromUpload }
}

export function issueProblem(issuedOn: string, today: string): string | null {
  if (!issuedOn) return null
  if (!isIsoDate(issuedOn)) return 'La fecha de emisión no es válida.'
  return issuedOn > today ? 'La fecha de emisión no puede ser futura.' : null
}

/** The dates a proof of procedure is computed from; undefined for the other alternatives. */
/** A cédula may be approved without saying when it expires. */
export function hasOptionalExpiry(alternative: ReviewAlternative): boolean {
  return alternative === 'cedula_identidad'
}

export function proofDates(item: Pick<ReviewQueueItem, 'alternative' | 'created_at'>, issuedOn: string, validityDays: number): ProofDates | undefined {
  return isProof(item.alternative) ? { issuedOn, uploadedOn: boliviaDay(item.created_at), validityDays } : undefined
}

export const PROOF_EXPIRED = 'La constancia ya venció según la vigencia configurada; indica la fecha de vencimiento.'

/** The dates an approval sends: the explicit expiry and, for a proof of procedure, its issue date. */
export function approvalDates({ alternative, expiry, issuedOn, today }: {
  alternative: ReviewAlternative; expiry: ExpiryChoice | null; issuedOn: string; today: string
}) {
  return { expiresOn: expiry ? resolveExpiry(expiry, today) : null, issuedOn: isProof(alternative) && issuedOn ? issuedOn : null }
}

/** The expiry date sent to the API: null for a document that does not expire. */
export function resolveExpiry(choice: ExpiryChoice, today: string): string | null {
  if (choice.kind === 'none') return null
  return choice.kind === 'months' ? addMonths(today, choice.months) : choice.date
}

export function expiryProblem(choice: ExpiryChoice | null, today: string): string | null {
  if (choice === null) return 'Elige cómo vence el documento.'
  if (choice.kind !== 'date') return null
  if (!choice.date) return 'Elige una fecha de vencimiento.'
  if (!isIsoDate(choice.date)) return 'La fecha de vencimiento no es válida.'
  if (choice.date < today) return `La fecha de vencimiento no puede ser anterior a hoy (${formatExpiry(today)}).`
  return null
}

export const APPROVAL_FIRST_STEP = 'Aprobar requiere ver el documento. Reintenta la vista previa o rechaza indicando el motivo.'

export const EXTERNAL_PDF_STEP = 'Este navegador no muestra el PDF aquí. Ábrelo en una pestaña nueva o descárgalo para revisarlo; después podrás aprobarlo.'

export interface DecisionState {
  mode: DecisionMode | null
  expiry: ExpiryChoice | null
  reason: string
  today: string
  /** The preview did not load: approving needs a document staff have seen, rejecting does not. */
  previewBlocked: boolean
  /** Set for a proof of procedure, whose expiry is optional. */
  proof?: ProofDates
  /** A cédula: no expiry chosen means it does not expire. */
  optionalExpiry?: boolean
}

/** Why the decision cannot be confirmed yet; null when it can. */
export function decisionProblem({ mode, expiry, reason, today, previewBlocked, proof, optionalExpiry }: DecisionState): string | null {
  if (mode === null) return 'Elige aprobar o rechazar.'
  if (mode === 'reject') return reasonProblem(reason)
  if (previewBlocked) return APPROVAL_FIRST_STEP
  if (!proof) return optionalExpiry && expiry === null ? null : expiryProblem(expiry, today)
  const issue = issueProblem(proof.issuedOn, today)
  if (issue) return issue
  if (expiry) return expiryProblem(expiry, today)
  return proofExpiry(proof).expiresOn < today ? PROOF_EXPIRED : null
}

export { MIN_REASON_LENGTH }

export const REJECTION_TEMPLATES: { id: string; label: string; text: string }[] = [
  { id: 'blur', label: 'Imagen borrosa', text: 'Imagen borrosa, no se leen los datos del documento. Vuelve a tomarla con buena luz y sin reflejos.' },
  { id: 'incomplete', label: 'Documento incompleto', text: 'El documento está incompleto o cortado. Sube la foto completa.' },
  { id: 'name', label: 'Nombre no coincide', text: 'El nombre del documento no coincide con el de tu registro de estudiante. Verifica que sea tu documento.' },
  { id: 'expired', label: 'Vencido', text: 'El documento está vencido. Sube un documento vigente o la hoja de entrada a trámite.' },
  { id: 'wrong', label: 'Archivo equivocado', text: 'El archivo no es un documento migratorio. Elige una de las tres alternativas y sube el documento correspondiente.' },
  { id: 'unreadable', label: 'No se abre', text: 'El archivo no se pudo abrir. Súbelo de nuevo como PDF, JPG o PNG.' },
]

const CEDULA_REJECTION_TEMPLATES: typeof REJECTION_TEMPLATES = [
  { id: 'blur', label: 'Imagen borrosa', text: 'Imagen borrosa, no se leen los datos de tu cédula. Vuelve a tomarla con buena luz y sin reflejos.' },
  { id: 'incomplete', label: 'Falta un lado', text: 'Falta una cara de la cédula o está cortada. Sube el anverso y el reverso completos.' },
  { id: 'name', label: 'Nombre no coincide', text: 'El nombre de la cédula no coincide con el de tu registro de estudiante. Verifica que sea tu cédula.' },
  { id: 'expired', label: 'Vencida', text: 'La cédula está vencida. Sube una cédula vigente.' },
  { id: 'wrong', label: 'Archivo equivocado', text: 'El archivo no es tu cédula de identidad. Sube el anverso y el reverso.' },
  { id: 'unreadable', label: 'No se abre', text: 'El archivo no se pudo abrir. Súbelo de nuevo como PDF, JPG o PNG.' },
]

const MISSING_SIDE = { id: 'incomplete', label: 'Falta un lado', text: 'Falta una cara del documento o está cortada. Sube el anverso y el reverso completos.' }
const TWO_SIDED_REJECTION_TEMPLATES = REJECTION_TEMPLATES.map((template) => (template.id === MISSING_SIDE.id ? MISSING_SIDE : template))

export function rejectionTemplates(alternative: ReviewAlternative, sides: number) {
  if (alternative === 'cedula_identidad') return CEDULA_REJECTION_TEMPLATES
  return sides === 2 ? TWO_SIDED_REJECTION_TEMPLATES : REJECTION_TEMPLATES
}

export const CHECKLIST = [
  'El nombre y el número coinciden con el registro',
  'Se lee completo, sin cortes ni reflejos',
  'Está vigente y es del tipo elegido',
]

/** The message after a decision: who, what, and the document that comes next. */
export function approvedToast(name: string, expiresOn: string | null, next: string | null) {
  return {
    title: `${name} aprobado, ${expiresOn ? `vence ${formatExpiry(expiresOn)}` : 'sin vencimiento'}`,
    description: next ? `Siguiente: ${next}.` : 'Bandeja al día.',
  }
}

export function rejectedToast(name: string, next: string | null) {
  return {
    title: `${name} rechazado`,
    description: `El estudiante verá el motivo y podrá volver a subir. ${next ? `Siguiente: ${next}.` : 'Bandeja al día.'}`,
  }
}

// ── Keyboard shortcuts ──────────────────────────────────────────────────────────────────────────────────────────────────

export type ShortcutAction =
  | 'next' | 'prev' | 'approve' | 'reject' | 'submit' | 'cancel'
  | 'zoomIn' | 'zoomOut' | 'zoomFit' | 'rotateLeft' | 'rotateRight' | 'search'

export interface ShortcutEvent {
  key: string
  ctrlKey?: boolean
  metaKey?: boolean
  altKey?: boolean
  target?: { tagName?: string; type?: string; isContentEditable?: boolean } | null
}

const NOT_TYPING_INPUTS = ['checkbox', 'radio', 'button', 'submit', 'reset', 'range']

function isTyping(target: ShortcutEvent['target']): boolean {
  if (!target) return false
  if (target.isContentEditable) return true
  const tag = (target.tagName ?? '').toUpperCase()
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true
  return tag === 'INPUT' && !NOT_TYPING_INPUTS.includes((target.type ?? 'text').toLowerCase())
}

const KEYS: Record<string, ShortcutAction> = {
  j: 'next', k: 'prev', a: 'approve', r: 'reject', '+': 'zoomIn', '=': 'zoomIn', '-': 'zoomOut', _: 'zoomOut', '0': 'zoomFit',
  '[': 'rotateLeft', ']': 'rotateRight', '/': 'search',
}

/** The action of a key press. Esc and Ctrl+Enter work inside fields; every other key is ignored while typing or with a modifier. */
export function shortcutFor(event: ShortcutEvent): ShortcutAction | null {
  if (event.key === 'Enter') return event.ctrlKey || event.metaKey ? 'submit' : null
  if (event.key === 'Escape') return 'cancel'
  if (isTyping(event.target) || event.ctrlKey || event.metaKey || event.altKey) return null
  return KEYS[event.key.toLowerCase()] ?? null
}

export const SHORTCUT_LEGEND: { keys: string[]; label: string }[] = [
  { keys: ['J', 'K'], label: 'siguiente / anterior' },
  { keys: ['A'], label: 'aprobar' },
  { keys: ['R'], label: 'rechazar' },
  { keys: ['Ctrl', 'Enter'], label: 'confirmar' },
  { keys: ['Esc'], label: 'cancelar' },
  { keys: ['+', '−', '0'], label: 'zoom' },
  { keys: ['[', ']'], label: 'girar' },
  { keys: ['/'], label: 'buscar' },
]

// ── Viewer geometry ─────────────────────────────────────────────────────────────────────────────────────────────────────

export const ZOOM_STEPS = [50, 75, 100, 125, 150, 200, 300]

/** The next zoom step up (+1) or down (-1); an off-step zoom first snaps to the nearest step. */
export function stepZoom(zoom: number, direction: 1 | -1): number {
  let index = ZOOM_STEPS.indexOf(zoom)
  if (index === -1) {
    index = ZOOM_STEPS.reduce((best, step, i) => (Math.abs(step - zoom) < Math.abs(ZOOM_STEPS[best] - zoom) ? i : best), 0)
    if (direction === 1 && ZOOM_STEPS[index] > zoom) return ZOOM_STEPS[index]
    if (direction === -1 && ZOOM_STEPS[index] < zoom) return ZOOM_STEPS[index]
  }
  return ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, Math.max(0, index + direction))]
}

export function turn(rotation: number, direction: 1 | -1): number {
  return (((rotation + 90 * direction) % 360) + 360) % 360
}

const VIEWPORT_PADDING = 40
const MIN_VIEWPORT = 160

/** Size of the box that holds the rotated image and the scale of the image itself: 100% fits the view and never enlarges. */
export function fitLayout({ natural, rotation, zoom, viewport }: {
  natural: { w: number; h: number }; rotation: number; zoom: number; viewport: { w: number; h: number }
}) {
  const swapped = rotation % 180 !== 0
  const width = swapped ? natural.h : natural.w
  const height = swapped ? natural.w : natural.h
  const fit = Math.min(1, Math.max(MIN_VIEWPORT, viewport.w - VIEWPORT_PADDING) / width, Math.max(MIN_VIEWPORT, viewport.h - VIEWPORT_PADDING) / height)
  const scale = (fit * zoom) / 100
  return { scale, boxW: width * scale, boxH: height * scale }
}
