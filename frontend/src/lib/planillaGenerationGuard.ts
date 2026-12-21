export type DiscountMode = 'attendance' | 'full'
export type PlanillaKind = 'teoricas' | 'practicas'
export type PlanillaConfirmAction = 'generate' | 'approve' | 'reject' | 'publish' | 'unpublish'

export const DISCOUNT_MODE_LABELS: Record<DiscountMode, string> = {
  attendance: 'Con descuentos por asistencia',
  full: 'Sin descuentos (pago completo)',
}

export const PLANILLA_KIND_LABELS: Record<PlanillaKind, string> = {
  teoricas: 'Teóricas',
  practicas: 'Prácticas',
}

const MONTH_NAMES: Record<number, string> = {
  1: 'Enero', 2: 'Febrero', 3: 'Marzo', 4: 'Abril',
  5: 'Mayo', 6: 'Junio', 7: 'Julio', 8: 'Agosto',
  9: 'Septiembre', 10: 'Octubre', 11: 'Noviembre', 12: 'Diciembre',
}

export const DATES_REASON = 'Completa las fechas de corte'
export const DATE_ORDER_REASON = 'La fecha de inicio no puede ser posterior a la fecha de fin'
export const MODE_REASON = 'Elige el modo de cálculo'
export const STATUS_LOADING_REASON = 'Cargando el estado de la planilla…'
export const PREVIEW_PENDING_REASON = 'Actualizando la vista previa…'

function isDiscountMode(value: unknown): value is DiscountMode {
  return value === 'attendance' || value === 'full'
}

/** Blank date inputs become undefined; only for read-only queries, never for generation. */
export function optionalDate(value: string): string | undefined {
  return value || undefined
}

/** ISO yyyy-mm-dd → dd/mm/yyyy without going through Date (no timezone shifts). */
export function formatDisplayDate(iso: string | null | undefined): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '')
  return match ? `${match[3]}/${match[2]}/${match[1]}` : '—'
}

export function formatPeriod(month: number, year: number): string {
  return `${MONTH_NAMES[month] ?? month} ${year}`
}

function formatCutoff(startDate: string | null | undefined, endDate: string | null | undefined): string {
  return `${formatDisplayDate(startDate)}–${formatDisplayDate(endDate)}`
}

function formatMode(mode: DiscountMode | null | undefined): string {
  return mode ? DISCOUNT_MODE_LABELS[mode] : '—'
}

/**
 * The mode shown/used by the form: the admin's explicit choice for this period,
 * else the stored planilla's mode, else none. Never carries over from another period.
 */
export function resolveDiscountMode(input: {
  manualMode: DiscountMode | null
  storedMode: string | null | undefined
}): DiscountMode | null {
  if (input.manualMode) return input.manualMode
  return isDiscountMode(input.storedMode) ? input.storedMode : null
}

export function getGenerationGuard(input: {
  startDate: string
  endDate: string
  mode: DiscountMode | null
  statusLoading?: boolean
  /** The preview no longer matches the form (debouncing or fetching): its totals would be stale. */
  previewPending?: boolean
  /** Manual adjustments with no reason yet: the server refuses them, so the generation waits. */
  adjustmentsWithoutReason?: number
}): { canGenerate: boolean; reasons: string[] } {
  const reasons: string[] = []
  if (input.statusLoading) reasons.push(STATUS_LOADING_REASON)
  if (input.previewPending) reasons.push(PREVIEW_PENDING_REASON)
  if (!input.startDate || !input.endDate) {
    reasons.push(DATES_REASON)
  } else if (input.startDate > input.endDate) {
    reasons.push(DATE_ORDER_REASON)
  }
  if (!input.mode) reasons.push(MODE_REASON)
  if (input.adjustmentsWithoutReason) {
    reasons.push(`Falta el motivo de ${input.adjustmentsWithoutReason} ajuste(s) de monto`)
  }
  return { canGenerate: reasons.length === 0, reasons }
}

export function formatGenerationSummary(input: {
  kind: PlanillaKind
  month: number
  year: number
  startDate: string
  endDate: string
  mode: DiscountMode
}): string {
  return [
    `Se generará: ${PLANILLA_KIND_LABELS[input.kind]}`,
    formatPeriod(input.month, input.year),
    formatCutoff(input.startDate, input.endDate),
    DISCOUNT_MODE_LABELS[input.mode],
  ].join(' · ')
}

export interface ConfirmSummary {
  title: string
  confirmLabel: string
  tone: 'default' | 'destructive'
  rows: Array<{ label: string; value: string }>
  /** One line per manual adjustment; only the generate confirmation carries them. */
  items?: string[]
  consequence: string | null
  warning: string | null
}

function formatBs(value: number): string {
  return value.toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

export function buildConfirmSummary(input: {
  action: PlanillaConfirmAction
  kind: PlanillaKind
  month: number
  year: number
  startDate: string | null | undefined
  endDate: string | null | undefined
  mode: DiscountMode | null | undefined
  docentes?: number | null
  totalPayment?: number | null
  hasStoredPlanilla?: boolean
  /** Totals come from the preview of the planilla about to be generated, not from a stored one. */
  totalsAreEstimate?: boolean
  /** Manual amount adjustments sent with the generation: how many, their net difference and one line each. */
  adjustments?: { count: number; delta: number; items: string[] }
}): ConfirmSummary {
  const kindLabel = PLANILLA_KIND_LABELS[input.kind]
  const period = formatPeriod(input.month, input.year)

  const rows = [
    { label: 'Planilla', value: kindLabel },
    { label: 'Período', value: period },
    { label: 'Corte', value: formatCutoff(input.startDate, input.endDate) },
    { label: 'Modo', value: formatMode(input.mode) },
  ]
  if (typeof input.docentes === 'number' && Number.isFinite(input.docentes)) {
    rows.push({ label: input.totalsAreEstimate ? 'Docentes (vista previa)' : 'Docentes', value: String(input.docentes) })
  }
  if (typeof input.totalPayment === 'number' && Number.isFinite(input.totalPayment)) {
    rows.push({ label: input.totalsAreEstimate ? 'Total estimado (Bs)' : 'Total (Bs)', value: formatBs(input.totalPayment) })
  }

  const adjustments = input.action === 'generate' && input.adjustments && input.adjustments.count > 0 ? input.adjustments : null
  if (adjustments) {
    const sign = adjustments.delta < 0 ? '−' : adjustments.delta > 0 ? '+' : ''
    rows.push({ label: 'Ajustes manuales', value: `${adjustments.count} (Δ ${sign}Bs ${formatBs(Math.abs(adjustments.delta))})` })
  }

  const base = {
    rows,
    ...(adjustments ? { items: adjustments.items } : {}),
    consequence: null,
    warning: null,
    tone: 'default' as const,
  }
  switch (input.action) {
    case 'generate':
      return {
        ...base,
        title: `Generar planilla de ${kindLabel}`,
        confirmLabel: 'Generar',
        warning: input.hasStoredPlanilla
          ? `Ya existe una planilla para ${period}. Al generar se va a reemplazar la planilla generada.`
          : null,
      }
    case 'approve':
      return {
        ...base,
        title: `Aprobar planilla de ${kindLabel}`,
        confirmLabel: 'Aprobar',
        consequence: 'La planilla quedará aprobada y lista para publicar.',
      }
    case 'reject':
      return {
        ...base,
        title: `Rechazar planilla de ${kindLabel}`,
        confirmLabel: 'Rechazar',
        tone: 'destructive',
        consequence: 'La planilla quedará rechazada y vas a tener que regenerarla.',
      }
    case 'publish':
      return {
        ...base,
        title: `Publicar planilla de ${kindLabel}`,
        confirmLabel: 'Publicar',
        consequence: `Los docentes verán sus montos a facturar de ${period}.`,
      }
    case 'unpublish':
      return {
        ...base,
        title: `Despublicar planilla de ${kindLabel}`,
        confirmLabel: 'Despublicar',
        tone: 'destructive',
        consequence: `Los docentes dejarán de ver sus montos a facturar de ${period}.`,
      }
  }
}
