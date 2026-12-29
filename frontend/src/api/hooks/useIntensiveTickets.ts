import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { api } from '@/api/client'
import { intensiveColumnFilters, ticketQueryParams, type TicketDetail, type TicketFilters, type TicketObservationReason, type TicketPage, type TicketStatus } from '@/lib/intensiveTickets'
import { assigneeBody, BOARD_PAGE_SIZE, nextBoardPage, type AssigneeChange } from '@/lib/reenrollmentBoard'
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

export function useIntensiveTicketList(filters: TicketFilters, enabled = true) {
  return useQuery({
    queryKey: [...key, 'tickets', 'list', filters],
    queryFn: async () => (await api.get<TicketPage>(`${root}/enrollments`, { params: ticketQueryParams(filters) })).data,
    placeholderData: keepPreviousData,
    enabled,
  })
}

/** One board column: the requests of one status under the list filters, page by page («Ver más»). */
export function useIntensiveColumn(column: TicketStatus, filters: TicketFilters) {
  const columnFilters = intensiveColumnFilters(column, filters)
  return useInfiniteQuery({
    queryKey: [...key, 'tickets', 'board', column, columnFilters],
    queryFn: async ({ pageParam }) => (await api.get<TicketPage>(`${root}/enrollments`, {
      params: { ...ticketQueryParams({ ...columnFilters, page: pageParam }), page_size: BOARD_PAGE_SIZE },
    })).data,
    initialPageParam: 1,
    getNextPageParam: (last) => nextBoardPage(last.page, last.page_size, last.total),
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
  const queryClient = useQueryClient()
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: async ({ id, action, reason, message }: {
      id: number; action: 'complete' | 'observe' | 'reopen'; reason?: TicketObservationReason; message?: string
    }) => (await api.post<TicketDetail>(`${root}/enrollments/${id}/${action}`, action === 'observe' ? { reason, message } : undefined)).data,
    // Reopening a paid enrollment Registro annulled closes its financial ticket.
    onSuccess: () => { invalidate(); void queryClient.invalidateQueries({ queryKey: ['financial-tickets'] }) },
  })
}

export function useAssignTicket() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: async ({ id, ...change }: { id: number } & AssigneeChange) =>
      (await api.put<TicketDetail>(`${root}/enrollments/${id}/assignee`, assigneeBody(change))).data,
    onSettled: invalidate,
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

/** Annul a request or a paid enrollment with a reason; a paid one opens a financial ticket. */
export function useAnnulTicket() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, reason }: { id: number; reason: string }) =>
      (await api.post<TicketDetail>(`${root}/enrollments/${id}/annul`, { reason })).data,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: key })
      void queryClient.invalidateQueries({ queryKey: ['financial-tickets'] })
    },
  })
}
