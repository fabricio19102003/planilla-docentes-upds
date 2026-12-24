import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { api } from '@/api/client'
import type { MigrationDocumentType, MigrationStatus } from '@/lib/migrationDocumentsState'
import type { DocumentSide, ReviewSettings } from '@/lib/migrationReviewQueue'
import type { MigrationSubmission, StaffSubmission, SubmissionStatus } from '@/lib/migrationSubmissions'

const root = '/admin/migration-documents'
export const MIGRATION_DOCUMENTS_KEY = ['migration-documents'] as const
const key = MIGRATION_DOCUMENTS_KEY

export interface TypeChanges {
  name?: string
  requires_expiry?: boolean
  active?: boolean
  position?: number
}

export interface DocumentInput {
  expires_on: string | null
  notes: string | null
}

// Recorded documents change the "regularizado" badge of the re-enrollment inbox too.
function useInvalidate() {
  const queryClient = useQueryClient()
  return () => {
    void queryClient.invalidateQueries({ queryKey: key })
    void queryClient.invalidateQueries({ queryKey: ['reenrollment'] })
  }
}

export function useMigrationDocumentTypes() {
  return useQuery({
    queryKey: [...key, 'types'],
    queryFn: async () => (await api.get<MigrationDocumentType[]>(`${root}/types`)).data,
  })
}

export function useSaveMigrationDocumentType() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: async (input: { id?: number; changes: TypeChanges }) =>
      input.id === undefined
        ? (await api.post<MigrationDocumentType>(`${root}/types`, input.changes)).data
        : (await api.put<MigrationDocumentType>(`${root}/types/${input.id}`, input.changes)).data,
    onSuccess: invalidate,
  })
}

export function useDeactivateMigrationDocumentType() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: async (id: number) => (await api.post<MigrationDocumentType>(`${root}/types/${id}/deactivate`)).data,
    onSuccess: invalidate,
  })
}

export function useStudentMigrationDocuments(studentId: number) {
  return useQuery({
    queryKey: [...key, 'student', studentId],
    queryFn: async () => (await api.get<MigrationStatus>(`${root}/students/${studentId}`)).data,
  })
}

export function useSaveStudentDocument(studentId: number) {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: async ({ typeId, payload }: { typeId: number; payload: DocumentInput }) =>
      (await api.put<MigrationStatus>(`${root}/students/${studentId}/documents/${typeId}`, payload)).data,
    onSuccess: invalidate,
  })
}

export function useRemoveStudentDocument(studentId: number) {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: async (typeId: number) =>
      (await api.delete<MigrationStatus>(`${root}/students/${studentId}/documents/${typeId}`)).data,
    onSuccess: invalidate,
  })
}

// ── Files uploaded by students ───────────────────────────────────────────────

export function useStaffSubmissions(filter: { status?: SubmissionStatus; studentId?: number } = {}) {
  return useQuery({
    queryKey: [...key, 'submissions', filter.status ?? 'all', filter.studentId ?? 'all'],
    queryFn: async () =>
      (await api.get<StaffSubmission[]>(`${root}/submissions`, {
        params: { status: filter.status, student_id: filter.studentId },
      })).data,
  })
}

export function useReviewSubmission() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: async (input: { id: number } & ({ action: 'approve'; expiresOn: string | null; issuedOn?: string | null } | { action: 'reject'; reason: string })) =>
      input.action === 'approve'
        ? (await api.post<MigrationSubmission>(`${root}/submissions/${input.id}/approve`, { expires_on: input.expiresOn, ...(input.issuedOn ? { issued_on: input.issuedOn } : {}) })).data
        : (await api.post<MigrationSubmission>(`${root}/submissions/${input.id}/reject`, { reason: input.reason.trim() })).data,
    onSuccess: invalidate,
  })
}

export function useReopenSubmission() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: async ({ id, reason }: { id: number; reason: string }) =>
      (await api.post<MigrationSubmission>(`${root}/submissions/${id}/reopen`, { reason: reason.trim() })).data,
    onSuccess: invalidate,
  })
}

export function useReviewSettings() {
  return useQuery({
    queryKey: [...key, 'settings'],
    queryFn: async () => (await api.get<ReviewSettings>(`${root}/settings`)).data,
    gcTime: 0,
  })
}

export function useSaveReviewSettings() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: async (settings: ReviewSettings) => (await api.put<ReviewSettings>(`${root}/settings`, settings)).data,
    onSuccess: invalidate,
  })
}

/** The file needs the staff token, so it is fetched with it and shown from an object URL. A cédula has two sides. */
export async function fetchStaffSubmissionFile(id: number, side: DocumentSide = 'front'): Promise<Blob> {
  return (await api.get<Blob>(`${root}/submissions/${id}/file`, { responseType: 'blob', ...(side === 'back' ? { params: { side } } : {}) })).data
}

/** Opens or downloads the file from a temporary object URL. */
export async function openStaffSubmissionFile(id: number, download = false, name = 'documento-identidad', side: DocumentSide = 'front'): Promise<void> {
  const url = URL.createObjectURL(await fetchStaffSubmissionFile(id, side))
  if (download) {
    const link = document.createElement('a')
    link.href = url
    link.download = name
    link.click()
  } else {
    window.open(url, '_blank', 'noopener')
  }
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
