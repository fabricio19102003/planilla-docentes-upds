import { keepPreviousData, useQuery } from '@tanstack/react-query'

import { api } from '@/api/client'
import { normalizeAttendance, type AttendanceView, type RawAttendance } from '@/lib/docentePortal'

/** Own attendance for one billing month; without a month the server answers with the latest one that has data. */
export function useMyAttendance(selection: { month: number; year: number } | null) {
  return useQuery({
    queryKey: ['portal', 'attendance', selection?.year ?? 'latest', selection?.month ?? 'latest'],
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<AttendanceView> => {
      const res = await api.get<RawAttendance>('/portal/attendance', {
        params: selection ? { month: selection.month, year: selection.year } : undefined,
      })
      return normalizeAttendance(res.data)
    },
  })
}
