import type { Tone } from '../components/shared/tones.ts'

export const PRACTICE_STATUS_CONFIG: Record<string, { label: string; tone: Tone; rowTint: string }> = {
  attended:  { label: 'ASISTIÓ',     tone: 'success',     rowTint: '' },
  absent:    { label: 'AUSENTE',     tone: 'destructive', rowTint: 'bg-destructive/4' },
  late:      { label: 'TARDANZA',    tone: 'warning',     rowTint: 'bg-warning/4' },
  justified: { label: 'JUSTIFICADO', tone: 'info',        rowTint: 'bg-info/4' },
  // Generated but not taken yet: neutral, so it never reads as an absence.
  pending:   { label: 'PENDIENTE',   tone: 'neutral',     rowTint: '' },
}

export interface PracticeSummaryLike {
  total_scheduled: number
  total_attended: number
  total_absent: number
  total_late: number
  total_justified: number
  /** Missing in payloads from before the «Pendiente» state. */
  total_pending?: number
  attendance_rate: number
}

/** Month totals for the cards; the rate counts only the classes whose attendance was taken. */
export function practiceTotals(summaries: PracticeSummaryLike[] | undefined) {
  const rows = summaries ?? []
  const scheduled = rows.reduce((sum, row) => sum + row.total_scheduled, 0)
  const attended = rows.reduce((sum, row) => sum + row.total_attended + row.total_late + row.total_justified, 0)
  const absent = rows.reduce((sum, row) => sum + row.total_absent, 0)
  const pending = rows.reduce((sum, row) => sum + (row.total_pending ?? 0), 0)
  const recorded = scheduled - pending
  const rate = recorded > 0 ? Math.round(attended / recorded * 1000) / 10 : 0
  return { scheduled, attended, absent, pending, recorded, rate }
}

/** The rate chip of one teacher: neutral «Sin registrar» while nothing was taken, never a red 0 %. */
export function practiceRateBadge(summary: PracticeSummaryLike): { label: string; tone: Tone } {
  const pending = summary.total_pending ?? 0
  if (pending > 0 && pending >= summary.total_scheduled) return { label: 'Sin registrar', tone: 'neutral' }
  const rate = summary.attendance_rate
  return { label: `${rate}%`, tone: rate >= 80 ? 'success' : rate >= 50 ? 'warning' : 'destructive' }
}

/** Last day with classes up to today (the day being taken); the first one when all are still ahead. */
export function defaultPracticeDay(dates: string[], today: string): string {
  const days = [...new Set(dates)].sort()
  if (!days.length) return ''
  const upToToday = days.filter((day) => day <= today)
  return upToToday.length ? upToToday[upToToday.length - 1] : days[0]
}

export interface PracticeRange {
  start: string | undefined
  end: string | undefined
  /** Both ends are given: the range replaces the month. */
  active: boolean
  /** Only one end is given: the server refuses half a range, so it is not sent. */
  incomplete: boolean
}

export function practiceRange(startDate: string, endDate: string): PracticeRange {
  if (startDate && endDate) return { start: startDate, end: endDate, active: true, incomplete: false }
  return { start: undefined, end: undefined, active: false, incomplete: Boolean(startDate || endDate) }
}

/** Which of «Mes/Año» and «Desde/Hasta» counts; null when only the month is in play. */
export function rangeHint(range: PracticeRange): string | null {
  if (range.active) return 'Se usa el rango Desde–Hasta; Mes y Año no se aplican.'
  if (range.incomplete) return 'Complete Desde y Hasta: el rango reemplaza a Mes y Año y solo se aplica con las dos fechas.'
  return null
}
