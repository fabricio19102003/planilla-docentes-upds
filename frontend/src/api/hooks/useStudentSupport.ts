import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { studentApi } from '@/api/studentClient'
import { useRefreshNotifications } from '@/api/hooks/useStudentNotifications'
import { STUDENT_SUPPORT_POLL_MS, studentSupportKey } from '@/api/hooks/useStudentSupportUnread'
import { messageFormData, ticketFormData, type SupportCategory, type Ticket, type TicketDraft, type TicketRow } from '@/lib/support'

/** The open conversation is asked again more often than the lists, and never in a hidden tab. */
const CONVERSATION_POLL_MS = 15_000
// The JSON default of the client is replaced; the browser adds the multipart boundary.
const MULTIPART = { headers: { 'Content-Type': 'multipart/form-data' } }

const ticketKey = (id: number) => [...studentSupportKey, 'ticket', id] as const

export function useSupportCategories() {
  return useQuery({
    queryKey: [...studentSupportKey, 'categories'],
    queryFn: async () => (await studentApi.get<SupportCategory[]>('/support/categories')).data,
  })
}

export function useMyTickets() {
  return useQuery({
    queryKey: [...studentSupportKey, 'tickets'],
    queryFn: async () => (await studentApi.get<{ items: TicketRow[]; open_limit_reached: boolean }>('/support/tickets')).data,
    refetchInterval: STUDENT_SUPPORT_POLL_MS,
    refetchIntervalInBackground: false,
  })
}

export function useMyTicket(ticketId: number) {
  return useQuery({
    queryKey: ticketKey(ticketId),
    queryFn: async () => (await studentApi.get<Ticket>(`/support/tickets/${ticketId}`)).data,
    refetchInterval: CONVERSATION_POLL_MS,
    refetchIntervalInBackground: false,
    retry: false,
  })
}

function useStoreTicket() {
  const queryClient = useQueryClient()
  return (ticket: Ticket) => {
    queryClient.setQueryData(ticketKey(ticket.id), ticket)
    void queryClient.invalidateQueries({ queryKey: [...studentSupportKey, 'tickets'] })
  }
}

export function useOpenTicket() {
  const store = useStoreTicket()
  return useMutation({
    mutationFn: async ({ draft, files }: { draft: TicketDraft; files: File[] }) =>
      (await studentApi.post<Ticket>('/support/tickets', ticketFormData(draft, files), MULTIPART)).data,
    onSuccess: store,
  })
}

export function useReplyTicket(ticketId: number) {
  const store = useStoreTicket()
  const refreshNotices = useRefreshNotifications()
  return useMutation({
    mutationFn: async ({ body, files }: { body: string; files: File[] }) =>
      (await studentApi.post<Ticket>(`/support/tickets/${ticketId}/messages`, messageFormData(body, files), MULTIPART)).data,
    onSuccess: (ticket) => {
      store(ticket)
      refreshNotices() // answering reads the notice of the ticket
    },
  })
}

export function useMarkTicketRead(ticketId: number) {
  const queryClient = useQueryClient()
  const refreshNotices = useRefreshNotifications()
  return useMutation({
    mutationFn: async () => (await studentApi.post<{ count: number }>(`/support/tickets/${ticketId}/read`)).data,
    onSuccess: ({ count }) => {
      refreshNotices() // the server read the notice too: the bell follows
      queryClient.setQueryData([...studentSupportKey, 'unread'], count)
      queryClient.setQueryData<Ticket>(ticketKey(ticketId), (ticket) => ticket && { ...ticket, unread: false })
      void queryClient.invalidateQueries({ queryKey: [...studentSupportKey, 'tickets'] })
    },
  })
}

export async function fetchStudentSupportAttachment(attachmentId: number): Promise<Blob> {
  return (await studentApi.get<Blob>(`/support/attachments/${attachmentId}`, { responseType: 'blob' })).data
}
