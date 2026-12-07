import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { api } from '@/api/client'
import { downloadApiBlob } from '@/lib/download'
import type { StudentDetail } from '@/lib/academicRecordsState'
import type { MigrationStatus } from '@/lib/migrationDocumentsState'
import {
  exportPath,
  inboxQueryParams,
  type Inbox,
  type ElectiveSlot,
  type InboxFilters,
  type ObservationReason,
  type PaymentConfig,
  type PaymentImportReceipt,
  type PaymentImportResult,
  type PaymentSummary,
  type PortalAccount,
  type ReenrollmentRequest,
  type ReenrollmentWindow,
  type TemporaryCredential,
  type UnassignedElective,
} from '@/lib/reenrollmentState'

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
    mutationFn: async (payload: { id?: number; term_code: string; starts_on: string; ends_on: string }) => {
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
    mutationFn: async (config: PaymentConfig) =>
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

/** Import the payment-portal XLSX report; a refused file answers 422 `{ message, errors }` and writes nothing. */
export function useImportPayments() {
  const invalidate = useInvalidate([...key])
  return useMutation({
    mutationFn: async (file: File) => {
      const form = new FormData()
      form.append('file', file)
      return (await api.post<PaymentImportResult>(`${root}/payments/import`, form,
        { headers: { 'Content-Type': 'multipart/form-data' } })).data
    },
    onSuccess: invalidate,
  })
}

export function useInbox(windowId: number | undefined, filters: InboxFilters) {
  return useQuery({
    queryKey: [...key, 'requests', windowId, filters],
    queryFn: async () =>
      (await api.get<Inbox>(`${root}/requests`, { params: { ...inboxQueryParams(filters), window_id: windowId } })).data,
    enabled: windowId !== undefined,
    placeholderData: (previous) => previous,
  })
}

export type RequestDetail = ReenrollmentRequest & StudentDetail & { migration: MigrationStatus; payment: PaymentSummary }

export function useRequestDetail(requestId: number | null) {
  return useQuery({
    queryKey: [...key, 'requests', 'detail', requestId],
    queryFn: async () => (await api.get<RequestDetail>(`${root}/requests/${requestId}`)).data,
    enabled: requestId !== null,
  })
}

export function useHandleRequest() {
  const invalidate = useInvalidate([...key])
  return useMutation({
    mutationFn: async ({ id, action, reason, message }: {
      id: number; action: 'complete' | 'observe' | 'reopen'; reason?: ObservationReason; message?: string
    }) => (await api.post<ReenrollmentRequest>(`${root}/requests/${id}/${action}`,
      action === 'observe' ? { reason, message } : undefined)).data,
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
