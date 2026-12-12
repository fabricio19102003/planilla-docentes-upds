import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { api } from '@/api/client'
import { ticketQueryParams, type TicketDetail, type TicketFilters, type TicketObservationReason, type TicketPage } from '@/lib/intensiveTickets'
import type { Assignee, RequestEvent } from '@/lib/reenrollmentState'

const root = '/admin/intensive-courses'
const key = ['intensive-courses'] as const

/** Tickets live under the intensive-courses key: a ticket action changes the course counters and a close changes the tickets. */
function useInvalidate() {
  const queryClient = useQueryClient()
  return () => void queryClient.invalidateQueries({ queryKey: key })
}

export function useCourseTickets(courseId: number | null) {
  return useQuery({
    queryKey: [...key, 'tickets', 'course', courseId],
    queryFn: async () => (await api.get<TicketPage>(`${root}/${courseId}/enrollments`)).data,
    enabled: courseId !== null,
  })
}

export function useIntensiveTicketList(filters: TicketFilters) {
  return useQuery({
    queryKey: [...key, 'tickets', 'list', filters],
    queryFn: async () => (await api.get<TicketPage>(`${root}/enrollments`, { params: ticketQueryParams(filters) })).data,
    placeholderData: keepPreviousData,
  })
}

export function useIntensiveTicket(ticketId: number | null) {
  return useQuery({
    queryKey: [...key, 'tickets', 'detail', ticketId],
    queryFn: async () => (await api.get<TicketDetail>(`${root}/enrollments/${ticketId}`)).data,
    enabled: ticketId !== null,
  })
}

export function useIntensiveStaff() {
  return useQuery({
    queryKey: [...key, 'staff'],
    queryFn: async () => (await api.get<Assignee[]>(`${root}/staff`)).data,
    staleTime: 5 * 60 * 1000,
  })
}

export function useHandleTicket() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: async ({ id, action, reason, message }: {
      id: number; action: 'complete' | 'observe' | 'reopen'; reason?: TicketObservationReason; message?: string
    }) => (await api.post<TicketDetail>(`${root}/enrollments/${id}/${action}`, action === 'observe' ? { reason, message } : undefined)).data,
    onSuccess: invalidate,
  })
}

export function useAssignTicket() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: async ({ id, userId }: { id: number; userId: number | null }) =>
      (await api.put<TicketDetail>(`${root}/enrollments/${id}/assignee`, { user_id: userId })).data,
    onSuccess: invalidate,
  })
}

export function useAddTicketNote() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: async ({ id, message }: { id: number; message: string }) =>
      (await api.post<RequestEvent>(`${root}/enrollments/${id}/notes`, { message })).data,
    onSuccess: invalidate,
  })
}
