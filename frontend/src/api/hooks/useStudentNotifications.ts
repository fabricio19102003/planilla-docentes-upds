import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { STUDENT_TOKEN_KEY, studentApi } from '@/api/studentClient'
import { releasedNotice } from '@/lib/studentSteps'

const key = ['student-portal', 'notifications'] as const
const unreadKey = ['student-portal', 'notifications-unread'] as const

export interface StudentNotification {
  id: number
  title: string
  message: string
  notification_type: string
  /** A path inside `/estudiante`, or null when the notice has no screen to open. */
  url: string | null
  is_read: boolean
  created_at: string
}

export function useStudentNotifications() {
  return useQuery({
    queryKey: key,
    queryFn: async () => (await studentApi.get<StudentNotification[]>('/notifications', { params: { limit: 20 } })).data,
    enabled: Boolean(localStorage.getItem(STUDENT_TOKEN_KEY)),
  })
}

/**
 * The notice of a seat released for lack of payment, asked only while the request is cancelled. `cancelled` names that
 * cancelled request, so a later release is read again instead of coming from the cache.
 */
export function useStudentReleasedSeat(cancelled: string | null) {
  return useQuery({
    queryKey: [...key, 'released', cancelled],
    queryFn: async () => (await studentApi.get<StudentNotification[]>('/notifications', { params: { limit: 20 } })).data,
    enabled: cancelled !== null && Boolean(localStorage.getItem(STUDENT_TOKEN_KEY)),
    select: releasedNotice,
  })
}

export function useStudentUnreadCount() {
  return useQuery({
    queryKey: unreadKey,
    queryFn: async () => (await studentApi.get<{ count: number }>('/notifications/unread-count')).data.count,
    enabled: Boolean(localStorage.getItem(STUDENT_TOKEN_KEY)),
    refetchInterval: 30000,
    retry: false,
  })
}

function useRefreshNotifications() {
  const queryClient = useQueryClient()
  return () => {
    void queryClient.invalidateQueries({ queryKey: key })
    void queryClient.invalidateQueries({ queryKey: unreadKey })
  }
}

export function useStudentMarkRead() {
  const refresh = useRefreshNotifications()
  return useMutation({
    mutationFn: async (id: number) => {
      await studentApi.post(`/notifications/${id}/read`)
    },
    onSuccess: refresh,
  })
}

export function useStudentMarkAllRead() {
  const refresh = useRefreshNotifications()
  return useMutation({
    mutationFn: async () => {
      await studentApi.post('/notifications/read-all')
    },
    onSuccess: refresh,
  })
}
