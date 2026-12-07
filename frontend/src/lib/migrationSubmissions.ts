// Pure helpers for the migration documents foreign students upload and Registro reviews.
import { formatExpiry } from './migrationDocumentsState.ts'

export type SubmissionAlternative = 'visto_fronterizo' | 'documento_mercosur' | 'constancia_tramite'
export type SubmissionStatus = 'en_revision' | 'aprobado' | 'rechazado'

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

export const ALTERNATIVE_LABELS: Record<SubmissionAlternative, string> = {
  visto_fronterizo: 'Tarjeta vecinal fronteriza (visto fronterizo)',
  documento_mercosur: 'Residencia MERCOSUR (documento MERCOSUR)',
  constancia_tramite:
    'Hoja de entrada a trámite (constancia de inicio del trámite de visto fronterizo o residencia MERCOSUR)',
}

export const ALTERNATIVES = Object.keys(ALTERNATIVE_LABELS) as SubmissionAlternative[]

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.0', '')} MB`
}

/** First problem with the chosen file in Spanish (student voseo), or null when it can be uploaded. */
export function fileProblem(file: { size: number; type: string } | null): string | null {
  if (!file) return 'Elegí un archivo para subir.'
  if (file.size === 0) return 'El archivo está vacío.'
  if (file.size > MAX_FILE_BYTES) return `El archivo pesa ${formatSize(file.size)}; el máximo es ${formatSize(MAX_FILE_BYTES)}.`
  if (!(ALLOWED_TYPES as readonly string[]).includes(file.type)) return 'Subí un PDF o una foto JPG, PNG o WebP.'
  return null
}

const STATUS_BADGES = {
  en_revision: { label: 'En revisión', variant: 'warning' },
  aprobado: { label: 'Aprobado', variant: 'success' },
  rechazado: { label: 'Rechazado', variant: 'error' },
} as const

export function submissionBadge(status: SubmissionStatus) {
  return STATUS_BADGES[status]
}

/** What the student reads under the status: expiry of an approval, the reason of a rejection. */
export function studentStatusText(item: Pick<MigrationSubmission, 'status' | 'expires_on' | 'rejection_reason'>): string {
  if (item.status === 'en_revision') return 'En revisión: Registro lo revisa y te avisamos acá.'
  if (item.status === 'aprobado') {
    return item.expires_on ? `Aprobado (vence ${formatExpiry(item.expires_on)})` : 'Aprobado'
  }
  return `Rechazado: ${item.rejection_reason ?? 'sin motivo'}. Volvé a subir el documento.`
}

/** Staff-side summary of the approval. */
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

/** The student can upload when no document is waiting for review and none is approved. */
export function canUpload(items: Pick<MigrationSubmission, 'status'>[]): boolean {
  return !items.some((item) => item.status === 'en_revision')
}

export function hasApproved(items: Pick<MigrationSubmission, 'status' | 'expires_on'>[], today: string): boolean {
  return items.some((item) => item.status === 'aprobado' && (item.expires_on === null || item.expires_on >= today))
}
