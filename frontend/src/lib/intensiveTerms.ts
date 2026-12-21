/** Period of the intensive courses (S4): chosen from the periods that exist or built from season and year. */

export type TermSeason = 'verano' | 'invierno'

const CODE = { verano: 'VER', invierno: 'INV' } as const
const SEASON_LABEL = { verano: 'Verano', invierno: 'Invierno' } as const
const TERM = /^(VER|INV)\/(\d{4})$/
// Within a year the winter course comes after the summer one.
const SEASON_ORDER = { VER: 0, INV: 1 } as const

export const TERM_SEASON_ITEMS = [
  { value: 'verano', label: SEASON_LABEL.verano },
  { value: 'invierno', label: SEASON_LABEL.invierno },
]

export function parseTermCode(code: string): { season: TermSeason | ''; year: number | null } {
  const match = TERM.exec(code)
  if (!match) return { season: '', year: null }
  return { season: match[1] === 'VER' ? 'verano' : 'invierno', year: Number(match[2]) }
}

export function buildTermCode(season: TermSeason | '', year: number | null): string {
  return season && year ? `${CODE[season]}/${year}` : ''
}

function termText(code: string): string {
  const { season, year } = parseTermCode(code)
  return season ? `${SEASON_LABEL[season]} ${year}` : code
}

function newestFirst(a: string, b: string): number {
  const left = TERM.exec(a)
  const right = TERM.exec(b)
  if (!left || !right) return a.localeCompare(b)
  return Number(right[2]) - Number(left[2]) || SEASON_ORDER[right[1] as 'VER' | 'INV'] - SEASON_ORDER[left[1] as 'VER' | 'INV']
}

/** «Todos» and the periods that have courses (newest first), plus the one being filtered when it has none yet. */
export function intensiveTermFilterItems(
  courses: ReadonlyArray<{ term_code: string }> | undefined,
  current: string,
): { value: string; label: string }[] {
  const codes = new Set((courses ?? []).map((course) => course.term_code))
  if (current) codes.add(current)
  return [
    { value: 'all', label: 'Todos' },
    ...[...codes].sort(newestFirst).map((code) => ({ value: code, label: termText(code) })),
  ]
}

/** Last year to two years ahead, plus the year of the course being edited. */
export function termYearOptions(thisYear: number, selected: number | null): number[] {
  const years = [thisYear - 1, thisYear, thisYear + 1, thisYear + 2]
  if (selected && !years.includes(selected)) years.push(selected)
  return years
}

export function suggestPaymentPlantilla(termCode: string): string {
  const { season, year } = parseTermCode(termCode)
  return season ? `CURSO DE ${SEASON_LABEL[season].toUpperCase()} ${year}` : ''
}

/** New period for the form; the payment template follows it unless the staff wrote their own. */
export function withTermAndPlantilla<T extends { term_code: string; payment_plantilla: string }>(form: T, termCode: string): T {
  const followsPeriod = form.payment_plantilla === '' || form.payment_plantilla === suggestPaymentPlantilla(form.term_code)
  return { ...form, term_code: termCode, payment_plantilla: followsPeriod ? suggestPaymentPlantilla(termCode) : form.payment_plantilla }
}
