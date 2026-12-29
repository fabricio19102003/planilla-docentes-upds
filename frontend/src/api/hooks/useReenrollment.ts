import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { api } from '@/api/client'
import { downloadApiBlob } from '@/lib/download'
import type { Change } from '@/lib/enrollmentChanges'
import { BOARD_PAGE_SIZE, nextBoardPage } from '@/lib/reenrollmentBoard'
import type { BulkAssignResult } from '@/lib/reenrollmentBulk'
import type { StudentDetail } from '@/lib/academicRecordsState'
import type { IdentityDocument, MigrationStatus } from '@/lib/migrationDocumentsState'
import type { OpenTicket } from '@/lib/financialTickets'
import type { SaadsPlanItem } from '@/lib/saadsAudit'
import {
  exportPath,
  inboxQueryParams,
  type Inbox,
  type Assignee,
  type ElectiveSlot,
  type InboxFilters,
  type PaymentConfig,
  type PaymentImportReceipt,
  type PaymentSummary,
  type PortalAccount,
  type CandidateGroup,
  type ReenrollmentRequest,
  type RequestGroups,
  type RequestEvent,
  type RequestStatusValue,
  type ReenrollmentWindow,
  type TemporaryCredential,
  type UnassignedItem,
  type WindowGroup,
  type WindowMetrics,
  type UnassignedElective,
  type ObservationReason,
} from '@/lib/reenrollmentState'
import { waitingQueryParams, type WaitingList } from '@/lib/reenrollmentWaiting'

const records = '/admin/academic-records'
const root = '/admin/reenrollment'
const key = ['reenrollment'] as const

function useInvalidate(...keys: readonly unknown[][]) {
  const queryClient = useQueryClient()
  return () => keys.forEach((queryKey) => void queryClient.invalidateQueries({ queryKey }))
}

export function useIssueTemporaryPassword() {
  const invalidate = useInvalidate(['academic-records', 'students'])
  return useMutation({
    mutationFn: async (studentId: number) =>
      (await api.post<TemporaryCredential>(`${records}/students/${studentId}/account/temporary-password`)).data,
    onSuccess: invalidate,
  })
}

export function useIssueTemporaryPasswords() {
  const invalidate = useInvalidate(['academic-records', 'students'])
  return useMutation({
    mutationFn: async (studentIds: number[]) =>
      (await api.post<{ credentials: TemporaryCredential[] }>(`${records}/student-accounts/temporary-passwords`,
        { student_ids: studentIds })).data.credentials,
    onSuccess: invalidate,
  })
}

export function useSetAccountActive() {
  const invalidate = useInvalidate(['academic-records', 'students'])
  return useMutation({
    mutationFn: async ({ studentId, active }: { studentId: number; active: boolean }) =>
      (await api.post<{ account: PortalAccount }>(
        `${records}/students/${studentId}/account/${active ? 'enable' : 'disable'}`)).data.account,
    onSuccess: invalidate,
  })
}

export function useResetToBirthDate() {
  const invalidate = useInvalidate(['academic-records', 'students'])
  return useMutation({
    mutationFn: async (studentId: number) =>
      (await api.post<{ account: PortalAccount | null }>(
        `${records}/students/${studentId}/account/reset-to-birth-date`)).data.account,
    onSuccess: invalidate,
  })
}

export function useUnblockFirstAccess() {
  const invalidate = useInvalidate(['academic-records', 'students'])
  return useMutation({
    mutationFn: async (studentId: number) =>
      (await api.post(`${records}/students/${studentId}/account/unblock-first-access`)).data,
    onSuccess: invalidate,
  })
}

export function useCorrectBirthDate() {
  const invalidate = useInvalidate(['academic-records', 'students'])
  return useMutation({
    mutationFn: async ({ studentId, ...body }: { studentId: number; birth_date: string; reason: string }) =>
      (await api.put(`${records}/students/${studentId}/birth-date`, body)).data,
    onSuccess: invalidate,
  })
}

export function useReenrollmentWindows() {
  return useQuery({
    queryKey: [...key, 'windows'],
    queryFn: async () => (await api.get<ReenrollmentWindow[]>(`${root}/windows`)).data,
  })
}

export interface NotReadyGroup {
  group_id: number
  code: string
  semester: number
  shift: string
  /** "Inactivo", "Sin cupo definido", "Sin horario publicado". */
  reasons: string[]
}

export interface WindowReadiness {
  window_id: number
  term_code: string
  ready_groups: number
  not_ready: NotReadyGroup[]
  /** Elective slots of the curriculum without a subject for this window. */
  unassigned_electives: UnassignedElective[]
}

export function useWindowReadiness(windowId: number | undefined) {
  return useQuery({
    queryKey: [...key, 'readiness', windowId],
    queryFn: async () => (await api.get<WindowReadiness>(`${root}/windows/${windowId}/readiness`)).data,
    enabled: windowId !== undefined,
  })
}

/** Every group of the window's term: the options of the «Grupo» filter, sorted by semester and code. */
export function useWindowGroups(windowId: number | undefined) {
  return useQuery({
    queryKey: [...key, 'window-groups', windowId],
    queryFn: async () => (await api.get<WindowGroup[]>(`${root}/windows/${windowId}/groups`)).data,
    enabled: windowId !== undefined,
    staleTime: 5 * 60 * 1000,
  })
}

export interface WindowElectives {
  window_id: number
  term_code: string
  slots: ElectiveSlot[]
}

export function useWindowElectives(windowId: number | undefined) {
  return useQuery({
    queryKey: [...key, 'electives', windowId],
    queryFn: async () => (await api.get<WindowElectives>(`${root}/windows/${windowId}/electives`)).data,
    enabled: windowId !== undefined,
  })
}

/** Fix the subject of one elective slot, or clear it with a null subject. */
export function useAssignElective(windowId: number) {
  const invalidate = useInvalidate([...key, 'electives'], [...key, 'readiness'])
  return useMutation({
    mutationFn: async ({ slotId, subjectId }: { slotId: number; subjectId: number | null }) =>
      (await api.put<WindowElectives>(`${root}/windows/${windowId}/electives`, { slot_id: slotId, subject_id: subjectId })).data,
    onSuccess: invalidate,
  })
}

export function useSaveWindow() {
  const invalidate = useInvalidate([...key])
  return useMutation({
    mutationFn: async (payload: {
      id?: number; term_code: string; starts_on: string; ends_on: string; seat_days: number; payment_days: number
      group_changes_until: string | null; withdrawals_until: string | null
    }) => {
      const { id, term_code, ...dates } = payload
      return id
        ? (await api.put<ReenrollmentWindow>(`${root}/windows/${id}`, dates)).data
        : (await api.post<ReenrollmentWindow>(`${root}/windows`, { term_code, ...dates })).data
    },
    onSuccess: invalidate,
  })
}

/** Set the payment-portal period («Año», «Periodo») whose plantillas the completion gate checks. */
export function useSavePaymentConfig(windowId: number) {
  const invalidate = useInvalidate([...key])
  return useMutation({
    mutationFn: async (config: PaymentConfig & { confirm?: boolean }) =>
      (await api.put<ReenrollmentWindow>(`${root}/windows/${windowId}/payment-config`, config)).data,
    onSuccess: invalidate,
  })
}

export function usePaymentImports(limit = 5) {
  return useQuery({
    queryKey: [...key, 'payment-imports', limit],
    queryFn: async () => (await api.get<PaymentImportReceipt[]>(`${root}/payments/imports`, { params: { limit } })).data,
  })
}

export function useInbox(windowId: number | undefined, filters: InboxFilters, enabled = true) {
  return useQuery({
    queryKey: [...key, 'requests', windowId, filters],
    queryFn: async () =>
      (await api.get<Inbox>(`${root}/requests`, { params: { ...inboxQueryParams(filters), window_id: windowId } })).data,
    enabled: windowId !== undefined && enabled,
    placeholderData: (previous) => previous,
  })
}

export type RequestDetail = ReenrollmentRequest & StudentDetail & {
  migration: MigrationStatus
  document: IdentityDocument
  open_financial_ticket: OpenTicket | null
  payment: PaymentSummary
  assignee: Assignee | null
  /** The changes asked after it was completed; absent from servers before them. */
  changes?: Change[]
  /** Subjects to register in SAADS in order, with their letter; null while waiting for payment or once annulled. */
  saads_plan?: SaadsPlanItem[] | null
}

export function useRequestDetail(requestId: number | null) {
  return useQuery({
    queryKey: [...key, 'requests', 'detail', requestId],
    queryFn: async () => (await api.get<RequestDetail>(`${root}/requests/${requestId}`)).data,
    enabled: requestId !== null,
  })
}

export function useHandleRequest() {
  const invalidate = useInvalidate([...key], ['financial-tickets'])
  return useMutation({
    mutationFn: async ({ id, action, reason, message }: {
      id: number; action: 'complete' | 'observe' | 'reopen'; reason?: ObservationReason; message?: string
    }) => (await api.post<ReenrollmentRequest>(`${root}/requests/${id}/${action}`,
      action === 'observe' ? { reason, message } : undefined)).data,
    onSuccess: invalidate,
  })
}

/** Annul a choice or a sent request with its reason; a paid one opens a financial ticket. */
export function useAnnulRequest() {
  const invalidate = useInvalidate([...key], ['financial-tickets'])
  return useMutation({
    mutationFn: async ({ id, reason }: { id: number; reason: string }) =>
      (await api.post<ReenrollmentRequest>(`${root}/requests/${id}/annul`, { reason })).data,
    onSuccess: invalidate,
  })
}

/** Download the server PDF receipt of a request (the file name comes from the server). */
export function useDownloadRequestReceipt() {
  return useMutation({ mutationFn: (requestId: number) => downloadApiBlob(`${root}/requests/${requestId}/receipt.pdf`) })
}

/** Export every request matching the inbox filters to Excel, ignoring the page. */
export function useExportRequests() {
  return useMutation({ mutationFn: ({ windowId, filters }: { windowId: number; filters: InboxFilters }) => downloadApiBlob(exportPath(windowId, filters)) })
}

/** One board column: the requests of one status under the inbox filters, loaded page by page («Ver más»). */
export function useBoardColumn(windowId: number | undefined, status: RequestStatusValue, filters: InboxFilters) {
  const columnFilters = { ...filters, status, page: 1, sort: '' as const }
  return useInfiniteQuery({
    queryKey: [...key, 'requests', 'board', windowId, status, { ...filters, status: '', page: 0, sort: '', dir: undefined }],
    queryFn: async ({ pageParam }) => (await api.get<Inbox>(`${root}/requests`, {
      params: { ...inboxQueryParams({ ...columnFilters, page: pageParam }), page_size: BOARD_PAGE_SIZE, window_id: windowId },
    })).data,
    initialPageParam: 1,
    getNextPageParam: (last) => nextBoardPage(last.page, last.page_size, last.total),
    enabled: windowId !== undefined,
  })
}

/** Active staff users a request can be assigned to. */
export function useStaff() {
  return useQuery({
    queryKey: [...key, 'staff'],
    queryFn: async () => (await api.get<Assignee[]>(`${root}/staff`)).data,
    staleTime: 5 * 60 * 1000,
  })
}

export function useWindowMetrics(windowId: number | undefined) {
  return useQuery({
    queryKey: [...key, 'metrics', windowId],
    queryFn: async () => (await api.get<WindowMetrics>(`${root}/windows/${windowId}/metrics`)).data,
    enabled: windowId !== undefined,
  })
}

export function useRequestEvents(requestId: number | null) {
  return useQuery({
    queryKey: [...key, 'requests', 'events', requestId],
    queryFn: async () => (await api.get<RequestEvent[]>(`${root}/requests/${requestId}/events`)).data,
    enabled: requestId !== null,
  })
}

/** Take, assign or free (null) a request. */
export function useAssignRequest() {
  const invalidate = useInvalidate([...key])
  return useMutation({
    mutationFn: async ({ id, userId }: { id: number; userId: number | null }) =>
      (await api.put<{ id: number; assignee: Assignee | null }>(`${root}/requests/${id}/assignee`, { user_id: userId })).data,
    onSuccess: invalidate,
  })
}

/** Take, hand over or free (null) several requests in one call; the answer has one result per request. */
export function useAssignRequestsBulk() {
  const invalidate = useInvalidate([...key])
  return useMutation({
    mutationFn: async ({ ids, userId }: { ids: number[]; userId: number | null }) =>
      (await api.post<BulkAssignResult>(`${root}/requests/bulk-assignee`, { request_ids: ids, user_id: userId })).data,
    onSuccess: invalidate,
  })
}

export function useAddNote() {
  const invalidate = useInvalidate([...key])
  return useMutation({
    mutationFn: async ({ id, message }: { id: number; message: string }) =>
      (await api.post<RequestEvent>(`${root}/requests/${id}/notes`, { message })).data,
    onSuccess: invalidate,
  })
}

/** Groups of the request's target semester with capacity, taken and free places; the main group is flagged by id. */
export function useRequestGroups(requestId: number | null) {
  return useQuery({
    queryKey: [...key, 'requests', 'groups', requestId],
    queryFn: async () => (await api.get<RequestGroups>(`${root}/requests/${requestId}/groups`)).data,
    enabled: requestId !== null,
  })
}

/** Groups Registro can give a recursado or pendiente subject of a request, with places and clashes. */
export function useItemCandidates(requestId: number | null, itemId: number | null) {
  return useQuery({
    queryKey: [...key, 'requests', 'candidates', requestId, itemId],
    queryFn: async () => (await api.get<CandidateGroup[]>(`${root}/requests/${requestId}/items/${itemId}/groups`)).data,
    enabled: requestId !== null && itemId !== null,
  })
}

/** Give a subject of the request its group, or remove it with null. */
export function useAssignItemGroup() {
  const invalidate = useInvalidate([...key])
  return useMutation({
    mutationFn: async ({ requestId, itemId, groupId }: { requestId: number; itemId: number; groupId: number | null }) =>
      (await api.put<ReenrollmentRequest>(`${root}/requests/${requestId}/items/${itemId}/group`, { group_id: groupId })).data,
    onSuccess: invalidate,
  })
}

/** The ticket after Registro changed its main group, plus the subjects that went back to «Por asignar». */
export type MainGroupChange = RequestDetail & { unassigned_items: UnassignedItem[] }

/**
 * Change the main group of a pendiente, observada or realizada request, with the reason the student will read.
 * Refreshes the ticket, the inbox, the board, the history and the group places, also when the server refuses:
 * a group that just filled up must show as full.
 */
export function useChangeMainGroup() {
  const invalidate = useInvalidate([...key])
  return useMutation({
    mutationFn: async ({ id, groupId, reason }: { id: number; groupId: number; reason: string }) =>
      (await api.put<MainGroupChange>(`${root}/requests/${id}/main-group`, { group_id: groupId, reason })).data,
    onSettled: invalidate,
  })
}

/** «Esperando pago»: the chosen requests of a window that have not reached the inbox yet. */
export function useWaitingList(windowId: number, search: string, page: number) {
  return useQuery({
    queryKey: [...key, 'waiting', windowId, search.trim(), page],
    queryFn: async () => (await api.get<WaitingList>(`${root}/waiting`, { params: waitingQueryParams(windowId, search, page) })).data,
    placeholderData: (previous) => previous,
  })
}
