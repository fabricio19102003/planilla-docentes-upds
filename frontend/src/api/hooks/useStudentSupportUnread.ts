import { useQuery } from '@tanstack/react-query'

import { STUDENT_TOKEN_KEY, studentApi } from '@/api/studentClient'

export const studentSupportKey = ['student-portal', 'support'] as const
export const STUDENT_SUPPORT_POLL_MS = 30_000

/** Answers the student has not read. Apart from the rest so the shell does not load the support screens. */
export function useStudentSupportUnread() {
  return useQuery({
    queryKey: [...studentSupportKey, 'unread'],
    queryFn: async () => (await studentApi.get<{ count: number }>('/support/unread-count')).data.count ?? 0,
    enabled: Boolean(localStorage.getItem(STUDENT_TOKEN_KEY)),
    refetchInterval: STUDENT_SUPPORT_POLL_MS,
    refetchIntervalInBackground: false,
    retry: false,
  })
}
