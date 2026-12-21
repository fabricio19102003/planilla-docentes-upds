import type { ReactNode } from 'react'
import { Outlet, useSearchParams } from 'react-router-dom'

import { usePeriodContext } from '@/api/hooks/usePeriodContext'
import { RouteFallback } from '@/components/layout/RouteFallback'
import {
  MONTH_PARAM,
  MONTH_STORAGE_KEY,
  YEAR_PARAM,
  parseMonthPeriod,
  parseStoredMonthPeriod,
  readStored,
} from '@/lib/periodContext'

/**
 * Holds a monthly-close screen back until its starting month is known (S4): the one in the link or the session, or
 * else the billing period, which needs one short request. Without the wait the screen would load the calendar month
 * first and then jump. If that request fails the screen opens on the calendar month, as it always did.
 */
export function MonthPeriodGate({ children }: { children: ReactNode }) {
  const [searchParams] = useSearchParams()
  const context = usePeriodContext()
  const chosen = parseMonthPeriod(searchParams.get(MONTH_PARAM), searchParams.get(YEAR_PARAM))
    ?? parseStoredMonthPeriod(readStored(window.sessionStorage, MONTH_STORAGE_KEY))
  if (!chosen && context.isPending) return <RouteFallback />
  return <>{children}</>
}

/** Layout route that wraps the monthly-close screens in the gate. */
export function MonthPeriodGateRoute() {
  return <MonthPeriodGate><Outlet /></MonthPeriodGate>
}
