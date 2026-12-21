import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'

import { usePeriodContext } from '@/api/hooks/usePeriodContext'
import {
  MONTH_PARAM,
  MONTH_STORAGE_KEY,
  YEAR_PARAM,
  formatStoredMonthPeriod,
  isMonthPeriod,
  parseMonthPeriod,
  parseStoredMonthPeriod,
  readStored,
  resolveMonthPeriod,
  withMonthPeriod,
  writeStored,
  type MonthPeriod,
} from '@/lib/periodContext'

/**
 * Month and year of the monthly-close screens (S4). It starts from the month in the URL (`?mes=11&anio=2026`), then
 * from the one this session already chose, then from the billing period of the dashboard, and only then from the
 * calendar. A change is written back to both, so the next screen of the group opens on the same month.
 * `MonthPeriodGate` makes sure the billing period is known before a screen mounts.
 */
export function useMonthPeriod() {
  const [searchParams, setSearchParams] = useSearchParams()
  const { data } = usePeriodContext()
  const [period, setPeriodState] = useState<MonthPeriod>(() => {
    const now = new Date()
    return resolveMonthPeriod({
      url: parseMonthPeriod(searchParams.get(MONTH_PARAM), searchParams.get(YEAR_PARAM)),
      stored: parseStoredMonthPeriod(readStored(window.sessionStorage, MONTH_STORAGE_KEY)),
      billing: data?.billing ?? null,
      today: { month: now.getMonth() + 1, year: now.getFullYear() },
    })
  })
  // Two setters in the same handler (month, then year) must build on each other, not on the render's value.
  const latest = useRef(period)
  // A month that arrives in a link is the staff's choice too: the next screens start from it.
  useEffect(() => {
    if (parseMonthPeriod(searchParams.get(MONTH_PARAM), searchParams.get(YEAR_PARAM))) {
      writeStored(window.sessionStorage, MONTH_STORAGE_KEY, formatStoredMonthPeriod(period))
    }
    // Only on arrival: later changes go through setPeriod.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const setPeriod = (next: MonthPeriod) => {
    latest.current = next
    setPeriodState(next)
    // A year typed halfway stays on screen but is not remembered.
    if (!isMonthPeriod(next.month, next.year)) return
    writeStored(window.sessionStorage, MONTH_STORAGE_KEY, formatStoredMonthPeriod(next))
    setSearchParams((current) => withMonthPeriod(current, next), { replace: true })
  }

  return {
    month: period.month,
    year: period.year,
    setMonth: (month: number) => setPeriod({ ...latest.current, month }),
    setYear: (year: number) => setPeriod({ ...latest.current, year }),
    setPeriod,
  }
}
