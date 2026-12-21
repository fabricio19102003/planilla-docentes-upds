import { useQuery } from '@tanstack/react-query'

import { api } from '@/api/client'
import type { MonthPeriod } from '@/lib/periodContext'

export interface PeriodContext {
  /** Month the dashboard declares as «Período facturación», null while nothing was loaded. */
  billing: MonthPeriod | null
  academic: { active: string; periods: string[] }
}

export const PERIOD_CONTEXT_KEY = ['period-context'] as const

async function fetchPeriodContext(): Promise<PeriodContext> {
  const response = await api.get<PeriodContext>('/periods')
  return response.data
}

/** One cheap request shared by every screen that starts from the billing month or the academic period. */
export function usePeriodContext() {
  return useQuery({
    queryKey: PERIOD_CONTEXT_KEY,
    queryFn: fetchPeriodContext,
    staleTime: 60_000,
    // The screens fall back to the calendar when this is unavailable; waiting for retries would only delay them.
    retry: false,
    // A failed answer is final for the visit: asking again on every mount or focus would put a screen that already
    // opened back on its loading state (an errored query without data turns pending again while it refetches).
    retryOnMount: false,
    refetchOnWindowFocus: false,
  })
}
