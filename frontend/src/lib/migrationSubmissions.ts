// Pure helpers for the migration documents foreign students upload and Registro reviews.
import { tEs, type MessageKey, type Translate } from '../i18n/student/core.ts'
import { formatExpiry } from './migrationDocumentsState.ts'

export type SubmissionAlternative = 'visto_fronterizo' | 'documento_mercosur' | 'constancia_tramite'
export type SubmissionStatus = 'en_revision' | 'aprobado' | 'rechazado'

export type DecisionSource = 'registro' | 'automatica'

export interface MigrationSubmission {
  id: number
  student_id: number
  alternative: SubmissionAlternative
  alternative_label: string
  original_name: string
  content_type: string
  size_bytes: number
  status: SubmissionStatus
  rejection_reason: string | null
  expires_on: string | null
  issued_on: string | null
  /** Null while in review; «automatica» when the rules decided without Registro. */
  decision_source: DecisionSource | null
  reviewed_at: string | null
  created_at: string
}

/** A submission as the staff list shows it. */
export interface StaffSubmission extends MigrationSubmission {
  student_name: string
  student_document_number: string
}

export const MAX_FILE_BYTES = 10 * 1024 * 1024
export const ALLOWED_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'] as const
export const ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp'
export const MIN_REASON_LENGTH = 5
export const MAX_REASON_LENGTH = 500
const REVIEW_REFETCH_MS = 30_000

// i18n-staff-start: the staff screens keep these Spanish labels; the student portal uses the dictionary (alternativeLabel).
export const ALTERNATIVE_LABELS: Record<SubmissionAlternative, string> = {
  visto_fronterizo: 'Tarjeta vecinal fronteriza (visto fronterizo)',
  documento_mercosur: 'Residencia MERCOSUR (documento MERCOSUR)',
  constancia_tramite:
    'Hoja de entrada a trámite (constancia de inicio del trámite de visto fronterizo o residencia MERCOSUR)',
}

// i18n-staff-end

export const ALTERNATIVES = Object.keys(ALTERNATIVE_LABELS) as SubmissionAlternative[]

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  // es-BO decimal comma, and no trailing ,0: «10,5 MB», «10 MB».
  return `${String(Number((bytes / (1024 * 1024)).toFixed(1))).replace('.', ',')} MB`
}

/** First problem with the chosen file, in the student's language, or null when it can be uploaded. */
export function fileProblem(file: { size: number; type: string } | null, t: Translate = tEs): string | null {
  if (!file) return t('mig.file.pick')
  if (file.size === 0) return t('mig.file.empty')
  if (file.size > MAX_FILE_BYTES) return t('mig.file.tooBig', { size: formatSize(file.size), max: formatSize(MAX_FILE_BYTES) })
  if (!(ALLOWED_TYPES as readonly string[]).includes(file.type)) return t('mig.file.type')
  return null
}

interface UploadDraft {
  alternative: SubmissionAlternative | null
  file: unknown
  problem: string | null
  consent: boolean
  declaration: boolean
}

/**
 * The hint under the upload button, or null. One message at a time: while the file has a problem (shown by the drop
 * zone) the form does not also ask for anything else.
 */
export function uploadHint({ alternative, file, problem, consent, declaration }: UploadDraft, t: Translate = tEs): string | null {
  if (problem) return null
  if (alternative === null) return t('msc.pickFirst')
  if (file === null) return t('msc.pickFile')
  if (!consent) return t('msc.acceptConsent')
  return declaration ? null : t('msc.acceptDeclaration')
}

/** Student label of an alternative («Tarjeta vecinal fronteriza (visto fronterizo)»). */
export function alternativeLabel(alternative: SubmissionAlternative, t: Translate = tEs): string {
  return t(`mig.alt.${alternative}.label`)
}

// i18n-staff-start: staff-facing status copy (submissionBadge and staffStatusText stay in Spanish).

const STATUS_BADGES = {
  en_revision: { label: 'En revisión', variant: 'warning' },
  aprobado: { label: 'Aprobado', variant: 'success' },
  rechazado: { label: 'Rechazado', variant: 'error' },
} as const

export function submissionBadge(status: SubmissionStatus) {
  return STATUS_BADGES[status]
}

// i18n-staff-end

/** An approval whose last valid day is before `today` no longer counts. */
function isExpired(item: Pick<MigrationSubmission, 'status' | 'expires_on'>, today: string): boolean {
  return item.status === 'aprobado' && !hasApproved([item], today)
}

/** The newest document: the one that says where the student stands when they are not cleared. */
export function latestSubmission<T extends { id?: number }>(items: T[]): T | undefined {
  return [...items].sort((a, b) => (b.id ?? 0) - (a.id ?? 0))[0]
}

/** The reason inside a sentence that already ends it; automatic reasons come one per line, each with its period. */
export function rejectionReason(item: { rejection_reason?: string | null }, t: Translate = tEs): string {
  return item.rejection_reason?.trim().replace(/\.$/, '') ?? t('enab.mig.noReason')
}

/** What the student reads under the status: expiry of an approval, the reason of a rejection. */
export function studentStatusText(item: Pick<MigrationSubmission, 'status' | 'expires_on' | 'rejection_reason'>, today: string, t: Translate = tEs): string {
  if (item.status === 'en_revision') return t('mig.status.review')
  if (item.status === 'aprobado') {
    if (!item.expires_on) return t('mig.status.approved')
    return t(isExpired(item, today) ? 'mig.status.expired' : 'mig.status.approvedExp', { date: formatExpiry(item.expires_on) })
  }
  return t('mig.status.rejected', { reason: rejectionReason(item, t) })
}

// i18n-staff-start: staff-side summary of the approval.
export function staffStatusText(item: Pick<MigrationSubmission, 'status' | 'expires_on' | 'rejection_reason'>): string {
  if (item.status === 'aprobado') return item.expires_on ? `Aprobado, vence ${formatExpiry(item.expires_on)}` : 'Aprobado, sin vencimiento'
  if (item.status === 'rechazado') return `Rechazado: ${item.rejection_reason ?? 'sin motivo'}`
  return 'En revisión'
}

export function reasonProblem(reason: string): string | null {
  const length = reason.trim().length
  if (length < MIN_REASON_LENGTH) return `El motivo debe tener al menos ${MIN_REASON_LENGTH} caracteres.`
  if (length > MAX_REASON_LENGTH) return `El motivo no puede superar los ${MAX_REASON_LENGTH} caracteres.`
  return null
}

// i18n-staff-end

/** The student can upload when no document is waiting for review and none is approved. */
export function canUpload(items: Pick<MigrationSubmission, 'status'>[]): boolean {
  return !items.some((item) => item.status === 'en_revision')
}

export function hasApproved(items: Pick<MigrationSubmission, 'status' | 'expires_on'>[], today: string): boolean {
  return items.some((item) => item.status === 'aprobado' && (item.expires_on === null || item.expires_on >= today))
}

export type AlternativeIcon = 'id-card' | 'passport' | 'file-clock'

/** The selectable card of each alternative: dictionary keys of its title and description, and its icon (mapped to a lucide icon by the UI). */
export const ALTERNATIVE_CARDS: Record<SubmissionAlternative, { title: MessageKey; description: MessageKey; icon: AlternativeIcon }> = {
  visto_fronterizo: { title: 'mig.alt.visto_fronterizo.title', description: 'mig.alt.visto_fronterizo.description', icon: 'id-card' },
  documento_mercosur: { title: 'mig.alt.documento_mercosur.title', description: 'mig.alt.documento_mercosur.description', icon: 'passport' },
  constancia_tramite: { title: 'mig.alt.constancia_tramite.title', description: 'mig.alt.constancia_tramite.description', icon: 'file-clock' },
}

/** Whole percent (0-100) of an upload; null while the total is unknown. */
export function uploadPercent(loaded: number, total: number | undefined): number | null {
  if (!total || total <= 0) return null
  return Math.min(100, Math.max(0, Math.round((loaded / total) * 100)))
}

export type FileKind = 'pdf' | 'image' | 'other'

export function fileKind(type: string): FileKind {
  if (type === 'application/pdf') return 'pdf'
  return type.startsWith('image/') ? 'image' : 'other'
}

const TYPE_LABELS: Record<string, string> = { 'application/pdf': 'PDF', 'image/jpeg': 'JPG', 'image/png': 'PNG', 'image/webp': 'WebP' }

export function fileTypeLabel(type: string, t: Translate = tEs): string {
  return TYPE_LABELS[type] ?? t('mig.fileKind.other')
}

/** One document per upload: dropping several files asks for one at a time. */
export function dropProblem(count: number, t: Translate = tEs): string | null {
  return count > 1 ? t('mig.drop.one') : null
}

export type TimelineTone = 'ok' | 'warn' | 'bad'

export interface TimelineEntry {
  item: MigrationSubmission
  tone: TimelineTone
  title: string
  text: string
  /** Offer «Volver a subir»: the newest submission was rejected or expired, none is in review and none is valid. */
  retry: boolean
}

const TIMELINE_TONES: Record<SubmissionStatus, TimelineTone> = { en_revision: 'warn', aprobado: 'ok', rechazado: 'bad' }

/** The student's submissions newest first, each with its tone and the text of its status. */
export function submissionTimeline(items: MigrationSubmission[], today: string, t: Translate = tEs): TimelineEntry[] {
  const sorted = [...items].sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id)
  const canRetry = canUpload(items) && !hasApproved(items, today)
  return sorted.map((item, index) => {
    const expired = isExpired(item, today)
    return {
      item,
      tone: expired ? 'bad' : TIMELINE_TONES[item.status],
      title: t(expired ? 'mig.badge.vencido' : `mig.badge.${item.status}`),
      text: studentStatusText(item, today, t),
      retry: canRetry && index === 0 && (expired || item.status === 'rechazado'),
    }
  })
}

/** How often to ask again while a document waits for its decision; false once nothing is in review. */
export function reviewRefetchInterval(items: Pick<MigrationSubmission, 'status'>[] | undefined): number | false {
  return items && !canUpload(items) ? REVIEW_REFETCH_MS : false
}

/** A document that was in review has since been approved or rejected. */
export function decisionArrived(
  previous: Pick<MigrationSubmission, 'id' | 'status'>[] | undefined,
  next: Pick<MigrationSubmission, 'id' | 'status'>[],
): boolean {
  return (previous ?? []).some((before) => before.status === 'en_revision'
    && next.some((item) => item.id === before.id && item.status !== 'en_revision'))
}

export type UploadPhase = 'idle' | 'uploading' | 'success' | 'error'

export interface UploadQueueState {
  status: 'queued' | 'uploading' | 'success' | 'error'
  progress: number
  error?: string
}

/** State of the queue row of the chosen file: the real upload percent while sending, 100 once received, the message on error. */
export function uploadQueueState(phase: UploadPhase, percent: number | null, error?: string | null): UploadQueueState {
  if (phase === 'uploading') return { status: 'uploading', progress: percent ?? 0 }
  if (phase === 'success') return { status: 'success', progress: 100 }
  if (phase === 'error') return { status: 'error', progress: 0, error: error ?? undefined }
  return { status: 'queued', progress: 0 }
}
