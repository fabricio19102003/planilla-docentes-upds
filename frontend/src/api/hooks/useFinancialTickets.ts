import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { api } from '@/api/client'
import { assigneeBody, BOARD_PAGE_SIZE, nextBoardPage, type AssigneeChange } from '@/lib/reenrollmentBoard'
import { financialColumnFilters, financialQueryParams, type FinancialColumn, type FinancialCounters, type FinancialFilters, type FinancialTicketDetail, type FinancialTicketPage, type TermDecision, type TicketPayment, type AmountChoice } from '@/lib/financialTickets'

const root = '/admin/financial-tickets'
const key = ['financial-tickets'] as const
const COUNT_POLL_MS = 60_000

export function useFinancialTicketList(filters: FinancialFilters, enabled = true) {
  return useQuery({
    queryKey: [...key, 'list', filters],
    queryFn: async () => (await api.get<FinancialTicketPage>(root, { params: financialQueryParams(filters) })).data,
    placeholderData: keepPreviousData,
    enabled,
  })
}

/** One board column, page by page («Ver más»); idle when the filters leave nothing that could be in it. */
export function useFinancialColumn(column: FinancialColumn, filters: FinancialFilters) {
  const columnFilters = financialColumnFilters(column, filters)
  const query = useInfiniteQuery({
    queryKey: [...key, 'board', column, columnFilters],
    queryFn: async ({ pageParam }) => (await api.get<FinancialTicketPage>(root, {
      params: { ...financialQueryParams({ ...columnFilters!, page: pageParam }), page_size: BOARD_PAGE_SIZE },
    })).data,
    initialPageParam: 1,
    getNextPageParam: (last) => nextBoardPage(last.page, last.page_size, last.total),
    enabled: columnFilters !== null,
  })
  return columnFilters === null ? null : query
}

/** The counters of every ticket: the list answers them with one row. */
const counters = {
  queryKey: [...key, 'counters'],
  queryFn: async (): Promise<FinancialCounters> => (await api.get<FinancialTicketPage>(root, { params: { status: 'abierto', page_size: 1 } })).data.counters,
}

export function useFinancialCounters(enabled: boolean) {
  return useQuery({ ...counters, enabled })
}

/** The number of open tickets, for the navigation. */
export function useOpenFinancialTickets() {
  return useQuery({
    ...counters,
    select: (data) => data.abierto,
    retry: false,
    refetchInterval: COUNT_POLL_MS,
    refetchIntervalInBackground: false,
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
    mutationFn: async ({ id, ...body }: { id: number; reason: string; payment?: TicketPayment; decision?: TermDecision; last_day?: string; seen?: string; amount?: AmountChoice }) =>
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
    mutationFn: async ({ id, ...change }: { id: number } & AssigneeChange) =>
      (await api.put<FinancialTicketDetail>(`${root}/${id}/assignee`, assigneeBody(change))).data,
    onSettled: invalidate,
  })
}
