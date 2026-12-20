// Manual amount adjustments of a planilla (UX wave 1, S2 / FIN H4): never negative, always with a reason and
// listed in the confirmation before anything is generated. The server enforces the same rules.

export const MAX_REASON_LENGTH = 200
const MAX_ADJUSTMENT = 9_999_999_999.99
const EPSILON = 0.005

export interface AdjustmentCheck {
  amount: number | null
  errors: { amount?: string; reason?: string }
}

export interface AdjustmentRow {
  id: string
  name: string
  /** The calculated amount the adjustment replaces. */
  original: number
  amount: number
  reason: string
}

function bs(value: number): string {
  return `Bs ${Math.abs(value).toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export function checkAdjustment(rawAmount: string, rawReason: string): AdjustmentCheck {
  const errors: AdjustmentCheck['errors'] = {}
  const text = rawAmount.trim()
  const amount = Number(text)
  let valid: number | null = null
  if (!text) errors.amount = 'Ingresá el monto del ajuste.'
  else if (!Number.isFinite(amount)) errors.amount = 'El monto del ajuste no es válido.'
  else if (amount < 0) errors.amount = 'El ajuste no puede ser negativo; el mínimo es Bs 0,00.'
  else if (amount > MAX_ADJUSTMENT) errors.amount = 'El monto del ajuste es demasiado grande.'
  else if ((text.split('.')[1] ?? '').length > 2) errors.amount = 'Usá como máximo dos decimales.'
  else valid = amount === 0 ? 0 : amount

  const reason = rawReason.trim()
  if (!reason) errors.reason = 'Escribí el motivo del ajuste.'
  else if (reason.length > MAX_REASON_LENGTH) errors.reason = `El motivo no puede superar ${MAX_REASON_LENGTH} caracteres.`

  return { amount: errors.amount || errors.reason ? null : valid, errors }
}

/** «−Bs 120,00», «+Bs 30,00» or «Sin cambio». */
export function formatDifference(original: number, amount: number): string {
  const delta = amount - original
  if (Math.abs(delta) < EPSILON) return 'Sin cambio'
  return `${delta < 0 ? '−' : '+'}${bs(delta)}`
}

export function summarizeAdjustments(rows: AdjustmentRow[]): { count: number; delta: number; items: string[] } {
  return {
    count: rows.length,
    delta: rows.reduce((sum, row) => sum + (row.amount - row.original), 0),
    items: rows.map((row) =>
      `${row.name}: ${bs(row.original)} → ${bs(row.amount)} (${formatDifference(row.original, row.amount)}) · ${row.reason}`,
    ),
  }
}

/** Keys of the adjustments with no reason: stored adjustments come back from the server without one. */
export function adjustmentsWithoutReason(overrides: Record<string, number>, reasons: Record<string, string>): string[] {
  return Object.keys(overrides).filter((key) => !reasons[key]?.trim())
}
