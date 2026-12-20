import type { BiometricUpload } from '@/api/types'

export const MONTHLY_CLOSE_STEP_KEYS = ['biometrico', 'asistencia', 'planilla', 'aprobacion', 'publicacion'] as const

export type MonthlyCloseStepKey = (typeof MONTHLY_CLOSE_STEP_KEYS)[number]
/** `nodata`: a later step is done but this one has no data of its own, so it cannot be shown as completed. */
export type MonthlyCloseState = 'done' | 'current' | 'pending' | 'nodata'

export interface MonthlyCloseStep {
  key: MonthlyCloseStepKey
  label: string
  href: string
  state: MonthlyCloseState
  /** One-line status shown under the label. */
  detail: string
}

export interface MonthlyCloseInput {
  month: number | null
  year: number | null
  /** Recent biometric uploads, as the dashboard receives them. */
  uploads: Array<Pick<BiometricUpload, 'month' | 'year' | 'status'> & Partial<Pick<BiometricUpload, 'upload_date'>>>
  /** `total_slots` of the latest attendance summary, null when there is none. */
  attendanceSlots: number | null
  planilla: { status: string } | null | undefined
  publication: { status: string } | null | undefined
}

const MONTH_NAMES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
]

const STEP_LABELS: Record<MonthlyCloseStepKey, string> = {
  biometrico: 'Biométrico',
  asistencia: 'Asistencia',
  planilla: 'Planilla',
  aprobacion: 'Aprobación',
  publicacion: 'Publicación',
}

const STEP_HREFS: Record<MonthlyCloseStepKey, string> = {
  biometrico: '/upload',
  asistencia: '/attendance',
  planilla: '/planilla',
  aprobacion: '/planilla',
  publicacion: '/planilla',
}

/**
 * Derives the five monthly-close steps for the billing period.
 * A step is done when it has its own evidence, and each done step shows the data that backs it.
 * When a later step is done the earlier ones count as reached, but without data of their own they show
 * «Sin datos» instead of a green check (attendance with 0 slots; biométrico with no recent uploads at all).
 * A biométrico missing from a non-empty recent-uploads list stays done: that list is short.
 * The first step that is not reached is the current one; the rest are pending.
 */
export function deriveMonthlyClose(input: MonthlyCloseInput): MonthlyCloseStep[] {
  const { month, year, planilla, publication } = input
  const hasPeriod = month != null && year != null
  const period = hasPeriod ? `${MONTH_NAMES[month - 1]} ${year}` : null

  const hasUpload = hasPeriod && input.uploads.some(
    (upload) => upload.month === month && upload.year === year && upload.status === 'PROCESSED',
  )
  const periodUploads = hasPeriod
    ? input.uploads.filter((upload) => upload.month === month && upload.year === year && upload.status === 'PROCESSED')
    : []
  const slots = input.attendanceSlots ?? 0
  const rejected = planilla?.status === 'rejected'
  const approved = planilla?.status === 'approved'
  const published = publication?.status === 'published'

  const evidence: Record<MonthlyCloseStepKey, boolean> = {
    biometrico: hasUpload,
    asistencia: slots > 0,
    planilla: planilla != null && !rejected,
    aprobacion: approved,
    publicacion: published,
  }

  const details: Record<MonthlyCloseStepKey, { done: string; todo: string }> = {
    biometrico: {
      done: describeUploads(periodUploads),
      todo: period ? `Sin archivo de ${period}` : 'Sin datos cargados',
    },
    asistencia: { done: `${slots} horarios procesados`, todo: 'Sin procesar' },
    planilla: { done: 'Generada', todo: rejected ? 'Rechazada · regenerar' : 'Sin generar' },
    aprobacion: {
      done: 'Aprobada',
      todo: rejected ? 'Rechazada' : planilla ? 'Pendiente de aprobación' : 'Esperando planilla',
    },
    publicacion: { done: 'Publicada', todo: 'Sin publicar' },
  }

  const lastDone = MONTHLY_CLOSE_STEP_KEYS.reduce((last, key, index) => (evidence[key] ? index : last), -1)
  // Reached only through a later step: the biométrico of a month with recent uploads is trusted, the rest is not.
  const inferredHasNoData = (key: MonthlyCloseStepKey) =>
    key === 'asistencia' || (key === 'biometrico' && input.uploads.length === 0)

  return MONTHLY_CLOSE_STEP_KEYS.map((key, index) => {
    const reached = index <= lastDone
    const state: MonthlyCloseState = reached
      ? (evidence[key] || !inferredHasNoData(key) ? 'done' : 'nodata')
      : index === lastDone + 1 ? 'current' : 'pending'
    const detail = state === 'nodata'
      ? 'Sin datos'
      : state === 'done'
        ? (evidence[key] ? details[key].done : INFERRED_DONE[key] ?? details[key].done)
        : details[key].todo
    return { key, label: STEP_LABELS[key], href: STEP_HREFS[key], state, detail }
  })
}

/** What a done step says when it is only reached through a later one (the recent-uploads list is short). */
const INFERRED_DONE: Partial<Record<MonthlyCloseStepKey, string>> = {
  biometrico: 'Carga anterior a las últimas registradas',
}

/** «2 cargas, última 05/12»: the uploads that back the biométrico step, with the date of the latest. */
function describeUploads(uploads: Array<{ upload_date?: string }>): string {
  const count = uploads.length
  const label = `${count} ${count === 1 ? 'carga' : 'cargas'}`
  const latest = uploads
    .map((upload) => /^(\d{4})-(\d{2})-(\d{2})/.exec(upload.upload_date ?? ''))
    .filter((match): match is RegExpExecArray => match !== null)
    .map((match) => `${match[1]}-${match[2]}-${match[3]}`)
    .sort()
    .at(-1)
  return latest ? `${label}, última ${latest.slice(8, 10)}/${latest.slice(5, 7)}` : label
}
