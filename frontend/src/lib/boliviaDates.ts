const BOLIVIA_TIME_ZONE = 'America/La_Paz'
const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
const NAIVE_TIMESTAMP = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/

/** The API sends UTC times without a zone suffix: read as such, never as the browser's local time. */
export function parseServerTime(value: string): Date {
  return new Date(NAIVE_TIMESTAMP.test(value) ? `${value.replace(' ', 'T')}Z` : value)
}

const boliviaDateFormatter = new Intl.DateTimeFormat('es-BO', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  timeZone: BOLIVIA_TIME_ZONE,
})

const boliviaDateTimeFormatter = new Intl.DateTimeFormat('es-BO', {
  day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  timeZone: BOLIVIA_TIME_ZONE,
})

const boliviaShortDateFormatter = new Intl.DateTimeFormat('es-BO', {
  day: '2-digit',
  month: '2-digit',
  timeZone: BOLIVIA_TIME_ZONE,
})

const boliviaDatePartsFormatter = new Intl.DateTimeFormat('en-CA', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  timeZone: BOLIVIA_TIME_ZONE,
})

export function formatDateInBolivia(dateStr: string): string {
  const dateOnly = DATE_ONLY_PATTERN.exec(dateStr)
  if (dateOnly) {
    const [, year, month, day] = dateOnly
    return `${day}/${month}/${year}`
  }

  return boliviaDateFormatter.format(parseServerTime(dateStr))
}

export function formatShortDateInBolivia(dateStr: string | null): string {
  if (!dateStr) return '—'

  const dateOnly = DATE_ONLY_PATTERN.exec(dateStr)
  if (dateOnly) {
    const [, , month, day] = dateOnly
    return `${day}/${month}`
  }

  return boliviaShortDateFormatter.format(parseServerTime(dateStr))
}

/** «24/12/2026 20:30» in Bolivia time. */
export function formatDateTimeInBolivia(value: string): string {
  return boliviaDateTimeFormatter.format(parseServerTime(value)).replace(',', '')
}

export function getTodayInBolivia(now = new Date()): string {
  const parts = boliviaDatePartsFormatter.formatToParts(now)
  const getPart = (type: string) => parts.find(part => part.type === type)?.value ?? ''

  return `${getPart('year')}-${getPart('month')}-${getPart('day')}`
}
