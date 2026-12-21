/**
 * Shared period context (UX wave 2, S4): the month of the monthly close and the academic period are chosen once,
 * kept in the URL and in sessionStorage, and every screen of the group starts from them. Pure: no React, no DOM.
 */

export interface MonthPeriod {
  month: number
  year: number
}

export const MONTH_PARAM = 'mes'
export const YEAR_PARAM = 'anio'
export const ACADEMIC_PERIOD_PARAM = 'period'
export const MONTH_STORAGE_KEY = 'upds:period:month'
export const ACADEMIC_STORAGE_KEY = 'upds:period:academic'

const MIN_YEAR = 2000
const MAX_YEAR = 2100
const ACADEMIC_PERIOD = /^(I|II)\/\d{4}$/

/** A real month of a plausible year; a year typed halfway («20») is not a period to remember. */
export function isMonthPeriod(month: number, year: number): boolean {
  return Number.isInteger(month) && month >= 1 && month <= 12 && Number.isInteger(year) && year >= MIN_YEAR && year <= MAX_YEAR
}

export function parseMonthPeriod(monthText: string | null | undefined, yearText: string | null | undefined): MonthPeriod | null {
  if (!monthText || !yearText || !/^\d{1,2}$/.test(monthText) || !/^\d{4}$/.test(yearText)) return null
  const period = { month: Number(monthText), year: Number(yearText) }
  return isMonthPeriod(period.month, period.year) ? period : null
}

export function formatStoredMonthPeriod({ month, year }: MonthPeriod): string {
  return `${year}-${String(month).padStart(2, '0')}`
}

export function parseStoredMonthPeriod(raw: string | null): MonthPeriod | null {
  const match = raw ? /^(\d{4})-(\d{2})$/.exec(raw) : null
  return match ? parseMonthPeriod(String(Number(match[2])), match[1]) : null
}

/** What the staff chose wins (URL, then session); otherwise the billing period the dashboard declares, then today. */
export function resolveMonthPeriod(input: {
  url: MonthPeriod | null
  stored: MonthPeriod | null
  billing: MonthPeriod | null
  today: MonthPeriod
}): MonthPeriod {
  return input.url ?? input.stored ?? input.billing ?? input.today
}

export function withMonthPeriod(params: URLSearchParams, period: MonthPeriod): URLSearchParams {
  const next = new URLSearchParams(params)
  next.set(MONTH_PARAM, String(period.month))
  next.set(YEAR_PARAM, String(period.year))
  return next
}

export function readStored(storage: Pick<Storage, 'getItem'>, key: string): string | null {
  try {
    return storage.getItem(key)
  } catch {
    return null
  }
}

export function writeStored(storage: Pick<Storage, 'setItem'>, key: string, value: string): void {
  try {
    storage.setItem(key, value)
  } catch {
    // Private mode or a full quota: the URL still carries the choice.
  }
}

/** I/AAAA for January–June, II/AAAA after: only a fallback for when the active period cannot be read. */
export function guessAcademicPeriod(today: MonthPeriod): string {
  return `${today.month <= 6 ? 'I' : 'II'}/${today.year}`
}

/** «I/2026» or «II/2026»; anything else typed by hand or left in a stale link is not a period. */
export const isAcademicPeriod = (value: string | null | undefined): value is string => Boolean(value && ACADEMIC_PERIOD.test(value))
const validAcademic = (value: string | null | undefined): string | null => (isAcademicPeriod(value) ? value : null)

export function resolveAcademicPeriod(input: {
  url: string | null
  stored: string | null
  active: string | null | undefined
  today: MonthPeriod
}): string {
  return validAcademic(input.url) ?? validAcademic(input.stored) ?? validAcademic(input.active) ?? guessAcademicPeriod(input.today)
}

export function withAcademicPeriod(params: URLSearchParams, period: string): URLSearchParams {
  const next = new URLSearchParams(params)
  next.set(ACADEMIC_PERIOD_PARAM, period)
  return next
}

/** The periods that exist, plus the one in use when it is not among them (a link to a period without records yet). */
export function academicPeriodOptions(periods: readonly string[] | undefined, current: string): string[] {
  const list = [...(periods ?? [])]
  if (current && !list.includes(current)) list.push(current)
  return list
}

const nextOf = (period: string): string => {
  const [term, year] = period.split('/')
  return term === 'I' ? `II/${year}` : `I/${Number(year) + 1}`
}

/**
 * The periods plus the one that follows the newest regular period (I/2027 after II/2026). Only for screens that
 * prepare a period before any record uses it (loading designations, availability); the list stays closed otherwise.
 */
export function withUpcomingPeriod(periods: readonly string[]): string[] {
  const regular = periods.filter(isAcademicPeriod)
  if (!regular.length) return [...periods]
  const rank = (period: string) => Number(period.split('/')[1]) * 2 + (period.startsWith('II/') ? 1 : 0)
  const newest = regular.reduce((best, period) => (rank(period) > rank(best) ? period : best))
  const upcoming = nextOf(newest)
  return periods.includes(upcoming) ? [...periods] : [upcoming, ...periods]
}
