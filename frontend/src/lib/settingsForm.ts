import type { AppSettings, AppSettingsUpdate } from '@/api/types'

export const MONEY_INPUT_MIN = 0.01
export const MONEY_INPUT_STEP = 0.01

export interface SettingsFormState {
  active_academic_period: string
  company_name: string
  company_nit: string
  hourly_rate: string
  practice_hourly_rate: string
  academic_hour_minutes: string
  docente_can_edit_profile: boolean
  docente_can_edit_photo: boolean
  student_birth_date_access_enabled: boolean
  whatsapp_billing_requested_enabled: boolean
}

export function toSettingsFormState(settings: AppSettings): SettingsFormState {
  return {
    active_academic_period: settings.active_academic_period,
    company_name: settings.company_name,
    company_nit: settings.company_nit,
    hourly_rate: String(settings.hourly_rate),
    practice_hourly_rate: String(settings.practice_hourly_rate),
    academic_hour_minutes: String(settings.academic_hour_minutes),
    docente_can_edit_profile: settings.docente_can_edit_profile,
    docente_can_edit_photo: settings.docente_can_edit_photo,
    student_birth_date_access_enabled: settings.student_birth_date_access_enabled,
    whatsapp_billing_requested_enabled: settings.whatsapp_billing_delivery.requested_enabled,
  }
}

/** Build the minimal update payload containing only fields that changed. */
export function buildSettingsPayload(
  form: SettingsFormState,
  server: AppSettings,
): AppSettingsUpdate {
  const payload: AppSettingsUpdate = {}

  const period = form.active_academic_period.trim()
  if (period && period !== server.active_academic_period) {
    payload.active_academic_period = period
  }

  const name = form.company_name.trim()
  if (name && name !== server.company_name) {
    payload.company_name = name
  }

  const nit = form.company_nit.trim()
  if (nit && nit !== server.company_nit) {
    payload.company_nit = nit
  }

  const rateStr = form.hourly_rate.trim()
  if (rateStr) {
    const rate = Number(rateStr)
    if (!Number.isNaN(rate) && rate !== server.hourly_rate) {
      payload.hourly_rate = rate
    }
  }

  const practiceRateStr = form.practice_hourly_rate.trim()
  if (practiceRateStr) {
    const practiceRate = Number(practiceRateStr)
    if (!Number.isNaN(practiceRate) && practiceRate !== server.practice_hourly_rate) {
      payload.practice_hourly_rate = practiceRate
    }
  }
  const hourLength = Number(form.academic_hour_minutes.trim())
  if (Number.isInteger(hourLength) && hourLength >= 5 && hourLength <= 120 && hourLength !== server.academic_hour_minutes) {
    payload.academic_hour_minutes = hourLength
  }


  if (form.docente_can_edit_profile !== server.docente_can_edit_profile) {
    payload.docente_can_edit_profile = form.docente_can_edit_profile
  }

  if (form.docente_can_edit_photo !== server.docente_can_edit_photo) {
    payload.docente_can_edit_photo = form.docente_can_edit_photo
  }

  if (form.student_birth_date_access_enabled !== server.student_birth_date_access_enabled) {
    payload.student_birth_date_access_enabled = form.student_birth_date_access_enabled
  }

  if (
    form.whatsapp_billing_requested_enabled
    !== server.whatsapp_billing_delivery.requested_enabled
  ) {
    payload.whatsapp_billing_requested_enabled = form.whatsapp_billing_requested_enabled
  }

  return payload
}

// ── UX wave 1 (S2 / FIN H10): the period format, a before → after review and the big-rate warning ──

export const PERIOD_FORMAT_MESSAGE = 'El período debe tener el formato I/AAAA o II/AAAA, por ejemplo II/2026.'
const PERIOD_PATTERN = /^(I|II)\/\d{4}$/
/** A rate that changes by more than this share of its current value needs a second look. */
export const RATE_WARNING_THRESHOLD = 0.2

/** Same rule as the server: `null` when the period is valid. */
export function validatePeriod(value: string): string | null {
  return PERIOD_PATTERN.test(value.trim()) ? null : PERIOD_FORMAT_MESSAGE
}

function formatBs(value: number): string {
  return `Bs ${value.toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

const RATE_FIELDS = [
  { field: 'hourly_rate', label: 'La tarifa por hora (teoría)' },
  { field: 'practice_hourly_rate', label: 'La tarifa por hora (prácticas)' },
] as const

export function rateChangeWarnings(form: SettingsFormState, server: AppSettings): string[] {
  const warnings: string[] = []
  for (const { field, label } of RATE_FIELDS) {
    const raw = form[field].trim()
    const next = Number(raw)
    const current = server[field]
    if (!raw || Number.isNaN(next) || !(current > 0)) continue
    const change = (next - current) / current
    if (Math.abs(change) <= RATE_WARNING_THRESHOLD) continue
    const percent = Math.round(Math.abs(change) * 100).toLocaleString('es-BO')
    const signed = `${change > 0 ? '+' : '−'}${percent} %`
    warnings.push(`${label} pasa de ${formatBs(current)} a ${formatBs(next)} (${signed}). Revisa que no sea un error de tipeo.`)
  }
  return warnings
}

export interface SettingsChangeSummary {
  rows: Array<{ label: string; value: string }>
  /** True when the change reaches payrolls and contracts (period, rates or hour length). */
  affectsPayroll: boolean
  consequence: string | null
}

const PAYROLL_FIELDS = ['active_academic_period', 'hourly_rate', 'practice_hourly_rate', 'academic_hour_minutes'] as const

/** One «before → after» row per changed setting, in the order of the form. */
export function buildSettingsChangeSummary(payload: AppSettingsUpdate, server: AppSettings): SettingsChangeSummary {
  const rows: Array<{ label: string; value: string }> = []
  const row = (label: string, before: string, after: string) => rows.push({ label, value: `${before} → ${after}` })
  if (payload.active_academic_period !== undefined) {
    row('Período académico activo', server.active_academic_period, payload.active_academic_period)
  }
  if (payload.hourly_rate !== undefined) row('Tarifa por hora — teoría', formatBs(server.hourly_rate), formatBs(payload.hourly_rate))
  if (payload.practice_hourly_rate !== undefined) {
    row('Tarifa por hora — prácticas', formatBs(server.practice_hourly_rate), formatBs(payload.practice_hourly_rate))
  }
  if (payload.academic_hour_minutes !== undefined) {
    row('Duración de la hora académica', `${server.academic_hour_minutes} min`, `${payload.academic_hour_minutes} min`)
  }
  if (payload.company_name !== undefined) row('Nombre de empresa', server.company_name, payload.company_name)
  if (payload.company_nit !== undefined) row('NIT de empresa', server.company_nit, payload.company_nit)
  const yesNo = (value: boolean) => (value ? 'Sí' : 'No')
  if (payload.docente_can_edit_profile !== undefined) {
    row('Docentes editan su perfil', yesNo(server.docente_can_edit_profile), yesNo(payload.docente_can_edit_profile))
  }
  if (payload.docente_can_edit_photo !== undefined) {
    row('Docentes editan su foto', yesNo(server.docente_can_edit_photo), yesNo(payload.docente_can_edit_photo))
  }
  if (payload.student_birth_date_access_enabled !== undefined) {
    row('Primer ingreso con fecha de nacimiento', yesNo(server.student_birth_date_access_enabled),
      yesNo(payload.student_birth_date_access_enabled))
  }
  if (payload.whatsapp_billing_requested_enabled !== undefined) {
    row(
      'Envíos por WhatsApp oficial',
      yesNo(server.whatsapp_billing_delivery.requested_enabled),
      yesNo(payload.whatsapp_billing_requested_enabled),
    )
  }
  const affectsPayroll = PAYROLL_FIELDS.some((field) => payload[field] !== undefined)
  return {
    rows,
    affectsPayroll,
    consequence: affectsPayroll ? 'Afecta a todas las planillas y contratos nuevos. Las planillas ya generadas no cambian.' : null,
  }
}
