import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { api } from '@/api/client'
import { messageFormData, type TicketStatus } from '@/lib/support'
import {
  supportColumnFilters, supportQueryParams, type AdminAnswer, type AdminCategory, type GroupResult, type StaffTicket, type StaffTicketPage, type SupportFilters,
} from '@/lib/supportStaff'
import { assigneeBody, BOARD_PAGE_SIZE, nextBoardPage, type AssigneeChange } from '@/lib/reenrollmentBoard'

const root = '/admin/support'
const key = ['support'] as const
const COUNT_POLL_MS = 60_000
const LIST_POLL_MS = 30_000

export function useSupportList(filters: SupportFilters, enabled: boolean) {
  return useQuery({
    queryKey: [...key, 'list', filters],
    queryFn: async () => (await api.get<StaffTicketPage>(`${root}/tickets`, { params: supportQueryParams(filters) })).data,
    placeholderData: keepPreviousData,
    enabled,
    refetchInterval: LIST_POLL_MS,
    refetchIntervalInBackground: false,
  })
}

/** One board column, page by page («Ver más»). */
export function useSupportColumn(column: TicketStatus, filters: SupportFilters) {
  const columnFilters = supportColumnFilters(column, filters)
  return useInfiniteQuery({
    queryKey: [...key, 'board', column, columnFilters],
    queryFn: async ({ pageParam }) => (await api.get<StaffTicketPage>(`${root}/tickets`, {
      params: { ...supportQueryParams({ ...columnFilters, page: pageParam }), page_size: BOARD_PAGE_SIZE },
    })).data,
    initialPageParam: 1,
    getNextPageParam: (last) => nextBoardPage(last.page, last.page_size, last.total),
    refetchInterval: LIST_POLL_MS,
    refetchIntervalInBackground: false,
  })
}

export function useNewSupportTickets() {
  return useQuery({
    queryKey: [...key, 'new-count'],
    queryFn: async () => (await api.get<{ count: number }>(`${root}/new-count`)).data.count ?? 0,
    retry: false,
    refetchInterval: COUNT_POLL_MS,
    refetchIntervalInBackground: false,
  })
}

const detailKey = (id: number | null) => [...key, 'ticket', id] as const

export function useSupportTicket(ticketId: number | null) {
  return useQuery({
    queryKey: detailKey(ticketId),
    queryFn: async () => (await api.get<StaffTicket>(`${root}/tickets/${ticketId}`)).data,
    enabled: ticketId !== null,
    refetchInterval: LIST_POLL_MS,
    refetchIntervalInBackground: false,
  })
}

/** Every change of a ticket answers with the whole ticket; the lists and the count are read again. */
function useTicketAction<Variables>(request: (variables: Variables) => Promise<{ data: StaffTicket }>) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (variables: Variables) => (await request(variables)).data,
    onSuccess: (ticket) => queryClient.setQueryData(detailKey(ticket.id), ticket),
    // A refusal usually means the ticket changed: read it again, so the person sees what did.
    onError: () => { void queryClient.invalidateQueries({ queryKey: [...key, 'ticket'] }) },
    onSettled: () => {
      for (const part of ['list', 'board', 'new-count']) void queryClient.invalidateQueries({ queryKey: [...key, part] })
    },
  })
}

const ticketUrl = (id: number) => `${root}/tickets/${id}`

interface Answer {
  id: number
  body: string
  files: File[]
  resolve: boolean
  /** The newest message on screen: resolving is refused when a newer one arrived. */
  lastMessageId: number
}

export function useAnswerTicket() {
  return useTicketAction(({ id, body, files, resolve, lastMessageId }: Answer) =>
    api.post<StaffTicket>(`${ticketUrl(id)}/messages`,
      messageFormData(body, files, { resolve: String(resolve), last_message_id: String(lastMessageId) }), {
        headers: { 'Content-Type': 'multipart/form-data' },
      }))
}

export function useResolveGroup() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ body, chosen }: { body: string; chosen: ReadonlyMap<number, number> }) =>
      (await api.post<GroupResult>(`${root}/tickets/resolve`, {
        body, tickets: [...chosen].map(([id, lastMessageId]) => ({ id, last_message_id: lastMessageId })),
      })).data,
    onSettled: () => {
      for (const part of ['list', 'board', 'new-count', 'ticket']) void queryClient.invalidateQueries({ queryKey: [...key, part] })
    },
  })
}

export function useMoveTicket() {
  return useTicketAction(({ id, status }: { id: number; status: 'nuevo' | 'en_atencion' }) =>
    api.post<StaffTicket>(`${ticketUrl(id)}/status`, { status }))
}

export function useAddTicketNote() {
  return useTicketAction(({ id, message }: { id: number; message: string }) => api.post<StaffTicket>(`${ticketUrl(id)}/notes`, { message }))
}

export function useAssignTicket() {
  return useTicketAction(({ id, ...change }: { id: number } & AssigneeChange) => api.put<StaffTicket>(`${ticketUrl(id)}/assignee`, assigneeBody(change)))
}

export function useConfirmIdentity() {
  return useTicketAction((id: number) => api.post<StaffTicket>(`${ticketUrl(id)}/confirm-identity`))
}

export function useResetAccess() {
  return useTicketAction((id: number) => api.post<StaffTicket>(`${ticketUrl(id)}/reset-access`))
}

export async function fetchStaffSupportAttachment(attachmentId: number): Promise<Blob> {
  return (await api.get<Blob>(`${root}/attachments/${attachmentId}`, { responseType: 'blob' })).data
}

export function useAdminCategories() {
  return useQuery({
    queryKey: [...key, 'categories'],
    queryFn: async () => (await api.get<AdminCategory[]>(`${root}/categories`)).data,
  })
}

export function useAdminAnswers() {
  return useQuery({
    queryKey: [...key, 'answers'],
    queryFn: async () => (await api.get<AdminAnswer[]>(`${root}/answers`)).data,
  })
}

function useSettingsAction<Variables>(request: (variables: Variables) => Promise<unknown>, part: 'categories' | 'answers') {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (variables: Variables) => { await request(variables) },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [...key, part] }),
  })
}

export function useSaveCategory() {
  return useSettingsAction(({ id, body }: { id: number | null; body: object }) =>
    id === null ? api.post(`${root}/categories`, body) : api.put(`${root}/categories/${id}`, body), 'categories')
}

export function useSaveAnswer() {
  return useSettingsAction(({ id, body }: { id: number | null; body: object }) =>
    id === null ? api.post(`${root}/answers`, body) : api.put(`${root}/answers/${id}`, body), 'answers')
}

export function useDeleteAnswer() {
  return useSettingsAction((id: number) => api.delete(`${root}/answers/${id}`), 'answers')
}
