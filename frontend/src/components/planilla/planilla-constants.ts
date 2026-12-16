export const MONTH_NAMES: Record<number, string> = {
  1: 'Enero', 2: 'Febrero', 3: 'Marzo', 4: 'Abril',
  5: 'Mayo', 6: 'Junio', 7: 'Julio', 8: 'Agosto',
  9: 'Septiembre', 10: 'Octubre', 11: 'Noviembre', 12: 'Diciembre',
}

export const MONTH_ITEMS = Object.entries(MONTH_NAMES).map(([value, label]) => ({ value, label }))

/** Card header action: below the title on mobile, on the right from `sm`. */
export const HEADER_ACTION = 'col-start-1 row-start-3 mt-2 flex-wrap items-center justify-self-start gap-2 sm:col-start-2 sm:row-span-2 sm:row-start-1 sm:mt-0 sm:justify-self-end'

export const SCOPE_ITEMS = [
  { value: 'global', label: 'Global' },
  { value: 'semester', label: 'Por semestre' },
  { value: 'subject', label: 'Por materia' },
]
