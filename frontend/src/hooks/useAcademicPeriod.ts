import { useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'

import { usePeriodContext } from '@/api/hooks/usePeriodContext'
import {
  ACADEMIC_PERIOD_PARAM,
  ACADEMIC_STORAGE_KEY,
  academicPeriodOptions,
  isAcademicPeriod,
  readStored,
  resolveAcademicPeriod,
  withAcademicPeriod,
  writeStored,
} from '@/lib/periodContext'

/**
 * Academic period of the academic-management screens (S4). The URL (`?period=II/2026`) is the source of truth, so every
 * tab of the page shows the same one; without it the session's last choice and then the active period of the settings.
 * `ready` is false only while neither the URL nor the session knows the period and the settings are still loading.
 */
export function useAcademicPeriod() {
  const [searchParams, setSearchParams] = useSearchParams()
  const context = usePeriodContext()
  const stored = readStored(window.sessionStorage, ACADEMIC_STORAGE_KEY)
  const fromUrl = searchParams.get(ACADEMIC_PERIOD_PARAM)
  const now = new Date()
  const period = resolveAcademicPeriod({
    url: fromUrl,
    stored,
    active: context.data?.academic.active,
    today: { month: now.getMonth() + 1, year: now.getFullYear() },
  })
  const known = isAcademicPeriod(fromUrl) || isAcademicPeriod(stored)
  // A period that arrives in a link is the staff's choice too: the next screens start from it.
  useEffect(() => {
    if (isAcademicPeriod(fromUrl) && fromUrl !== stored) writeStored(window.sessionStorage, ACADEMIC_STORAGE_KEY, fromUrl)
  }, [fromUrl, stored])
  const ready = known || !context.isPending

  const setPeriod = (next: string) => {
    writeStored(window.sessionStorage, ACADEMIC_STORAGE_KEY, next)
    setSearchParams((current) => withAcademicPeriod(current, next), { replace: true })
  }

  return {
    period,
    setPeriod,
    ready,
    active: context.data?.academic.active ?? null,
    periods: academicPeriodOptions(context.data?.academic.periods, period),
  }
}
