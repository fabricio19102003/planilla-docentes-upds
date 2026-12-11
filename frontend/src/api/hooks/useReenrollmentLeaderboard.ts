import { keepPreviousData, useQuery } from '@tanstack/react-query'

import { api } from '@/api/client'
import { leaderboardParams, type LeaderboardPeriod, type StaffLeaderboard } from '@/lib/staffLeaderboard'

/** Staff ranked by the requests they completed or observed, for the last week, month or one window. */
export function useReenrollmentLeaderboard(period: LeaderboardPeriod, windowId: number | undefined) {
  return useQuery({
    queryKey: ['reenrollment', 'leaderboard', period, period === 'window' ? windowId : null],
    queryFn: async () => (await api.get<StaffLeaderboard>('/admin/reenrollment/leaderboard', {
      params: leaderboardParams(period, windowId as number),
    })).data,
    enabled: period !== 'window' || windowId !== undefined,
    // Keeps the previous tab's rows on screen so the people glide into their new places.
    placeholderData: keepPreviousData,
  })
}
