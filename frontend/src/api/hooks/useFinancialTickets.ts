import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { api } from '@/api/client'
import { financialQueryParams, type FinancialFilters, type FinancialTicketDetail, type FinancialTicketPage, type TermDecision, type TicketPayment } from '@/lib/financialTickets'

const root = '/admin/financial-tickets'
const key = ['financial-tickets'] as const
const COUNT_POLL_MS = 60_000

export function useFinancialTicketList(filters: FinancialFilters) {
  return useQuery({
    queryKey: [...key, 'list', filters],
    queryFn: async () => (await api.get<FinancialTicketPage>(root, { params: financialQueryParams(filters) })).data,
    placeholderData: keepPreviousData,
  })
}

/** The number of open tickets, for the navigation: the list answers its counters with one row. */
export function useOpenFinancialTickets() {
  return useQuery({
    queryKey: [...key, 'open-count'],
    retry: false,
    refetchInterval: COUNT_POLL_MS,
    refetchIntervalInBackground: false,
    queryFn: async () => (await api.get<FinancialTicketPage>(root, { params: { status: 'abierto', page_size: 1 } })).data.counters.abierto,
  })
}

export function useFinancialTicket(ticketId: number | null) {
  return useQuery({
    queryKey: [...key, 'detail', ticketId],
    queryFn: async () => (await api.get<FinancialTicketDetail>(`${root}/${ticketId}`)).data,
    enabled: ticketId !== null,
  })
}

/** Closing a ticket may send the re-enrollment request, so the re-enrollment screens are read again too. */
function useInvalidate() {
  const queryClient = useQueryClient()
  return () => {
    void queryClient.invalidateQueries({ queryKey: key })
    void queryClient.invalidateQueries({ queryKey: ['reenrollment'] })
    void queryClient.invalidateQueries({ queryKey: ['intensive-courses'] })
  }
}

export function useResolveFinancialTicket() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: async ({ id, ...body }: { id: number; reason: string; payment?: TicketPayment; decision?: TermDecision; last_day?: string; seen?: string }) =>
      (await api.post<FinancialTicketDetail>(`${root}/${id}/resolve`, body)).data,
    onSettled: invalidate,
  })
}

export function useCorrectFinancialTicket() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: async ({ id, ...body }: { id: number; reason: string; payment: TicketPayment }) =>
      (await api.post<FinancialTicketDetail>(`${root}/${id}/correct`, body)).data,
    onSettled: invalidate,
  })
}

export function useAssignFinancialTicket() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: async ({ id, userId }: { id: number; userId: number | null }) =>
      (await api.put<FinancialTicketDetail>(`${root}/${id}/assignee`, { user_id: userId })).data,
    onSuccess: invalidate,
  })
}
