import { CalendarDays } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { MONTH_NAMES } from '@/components/planilla/planilla-constants'

/** Fixed label of the month a monthly-close screen works on, for the `meta` slot of `PageHeader` (S4). */
export function MonthPeriodLabel({ month, year }: { month: number; year: number }) {
  return (
    <Badge variant="info" size="lg" data-testid="month-period-label" className="gap-1.5">
      <CalendarDays aria-hidden="true" className="size-3.5" />
      Período: {MONTH_NAMES[month] ?? month} {year}
    </Badge>
  )
}
