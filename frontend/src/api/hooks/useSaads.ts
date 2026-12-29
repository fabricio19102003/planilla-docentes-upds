import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { api } from '@/api/client'
import { downloadApiBlob } from '@/lib/download'
import {
  auditQueryParams,
  type AuditFilters,
  type AuditResponse,
  type CompleteResult,
  type SaadsLetterEntry,
  type SaadsLettersResponse,
  type SaadsReportHistoryRow,
  type SaadsReportImport,
  type SaadsReportPreview,
  type SaadsStep,
  type WithoutTicketResponse,
} from '@/lib/saadsAudit'

const root = '/admin/reenrollment'
// Under the re-enrollment key so every request/metrics/inbox query refreshes with them.
const key = ['reenrollment', 'saads'] as const
const multipart = { headers: { 'Content-Type': 'multipart/form-data' } }

function useRefreshReenrollment() {
  const queryClient = useQueryClient()
  return () => void queryClient.invalidateQueries({ queryKey: ['reenrollment'] })
}

export function useSaadsLetters(windowId: number | undefined) {
  return useQuery({
    queryKey: [...key, 'letters', windowId],
    queryFn: async () => (await api.get<SaadsLettersResponse>(`${root}/windows/${windowId}/saads-letters`)).data,
    enabled: windowId !== undefined,
  })
}

export function useSaveSaadsLetters(windowId: number) {
  const refresh = useRefreshReenrollment()
  return useMutation({
    mutationFn: async (entries: SaadsLetterEntry[]) =>
      (await api.put<SaadsLettersResponse>(`${root}/windows/${windowId}/saads-letters`, { entries })).data,
    onSuccess: refresh,
  })
}

export function useDownloadLettersTemplate() {
  return useMutation({ mutationFn: (windowId: number) => downloadApiBlob(`${root}/windows/${windowId}/saads-letters/template.xlsx`) })
}

/** All-or-nothing import of the letters template; a refused file answers 422 with `errors`. */
export function useImportSaadsLetters(windowId: number) {
  const refresh = useRefreshReenrollment()
  return useMutation({
    mutationFn: async (file: File) => {
      const form = new FormData()
      form.append('file', file)
      return (await api.post<{ applied: number; errors: string[] }>(`${root}/windows/${windowId}/saads-letters/import`, form, multipart)).data
    },
    onSuccess: refresh,
  })
}

/** Reads the file and stores nothing: what Registro checks before replacing the current report. */
export function usePreviewSaadsReport(windowId: number) {
  return useMutation({
    mutationFn: async (file: File) => {
      const form = new FormData()
      form.append('file', file)
      return (await api.post<SaadsReportPreview>(`${root}/windows/${windowId}/saads-report/preview`, form, multipart)).data
    },
  })
}

export function useImportSaadsReport(windowId: number) {
  const refresh = useRefreshReenrollment()
  return useMutation({
    mutationFn: async (file: File) => {
      const form = new FormData()
      form.append('file', file)
      return (await api.post<SaadsReportImport>(`${root}/windows/${windowId}/saads-report`, form, multipart)).data
    },
    onSuccess: refresh,
  })
}

export function useSaadsReportImports(windowId: number | undefined) {
  return useQuery({
    queryKey: [...key, 'imports', windowId],
    queryFn: async () => (await api.get<SaadsReportHistoryRow[]>(`${root}/windows/${windowId}/saads-report/imports`)).data,
    enabled: windowId !== undefined,
  })
}

export function useSaadsAudit(windowId: number | undefined, filters: AuditFilters) {
  return useQuery({
    queryKey: [...key, 'audit', windowId, filters],
    queryFn: async () => (await api.get<AuditResponse>(`${root}/windows/${windowId}/saads-audit`,
      { params: auditQueryParams(filters) })).data,
    enabled: windowId !== undefined,
    placeholderData: (previous) => previous,
  })
}

export function useWithoutTicket(windowId: number, search: string, page: number) {
  return useQuery({
    queryKey: [...key, 'without-ticket', windowId, search, page],
    queryFn: async () => (await api.get<WithoutTicketResponse>(`${root}/windows/${windowId}/saads-audit/without-ticket`,
      { params: { search: search || undefined, page } })).data,
    placeholderData: (previous) => previous,
  })
}

export function useSaadsSteps(changeId: number) {
  return useQuery({
    queryKey: [...key, 'steps', changeId],
    queryFn: async () => (await api.get<SaadsStep[]>(`${root}/changes/${changeId}/saads-steps`)).data,
  })
}

export function useExportSaadsAudit() {
  return useMutation({
    mutationFn: ({ windowId, params }: { windowId: number; params: Record<string, string | number> }) => {
      const query = new URLSearchParams(Object.entries(params).map(([key, value]) => [key, String(value)])).toString()
      return downloadApiBlob(`${root}/windows/${windowId}/saads-audit/export.xlsx${query ? `?${query}` : ''}`)
    },
  })
}

export function useCompleteSaadsMatches(windowId: number) {
  const refresh = useRefreshReenrollment()
  return useMutation({
    mutationFn: async (requestIds: number[]) =>
      (await api.post<CompleteResult>(`${root}/windows/${windowId}/saads-audit/complete`, { request_ids: requestIds })).data,
    onSuccess: refresh,
  })
}
