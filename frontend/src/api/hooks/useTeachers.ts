import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { api } from '@/api/client'
import type {
  PaginatedResponse,
  Teacher,
  TeacherDetail,
  TeacherPhotoPayload,
  TeacherRecentPayment,
  WhatsAppPreferenceAdminResponse,
  WhatsAppPreferenceOptOutRequest,
  WhatsAppPreferencePutRequest,
} from '@/api/types'
import type { TeacherType } from '@/domain/teacherTypes'
import { downloadApiBlob, safeDownloadSegment } from '@/lib/download'
import type { BlockedDeletion, TeacherStatusFilter } from '@/lib/teacherLifecycle'

interface TeachersParams {
  search?: string
  page?: number
  perPage?: number
  /** Omitted = every teacher, as before the «dar de baja» existed. */
  status?: TeacherStatusFilter
  /** Omitted = every type. */
  type?: TeacherType
  /** Omitted = by name, A to Z, as the list always came. */
  sortBy?: TeacherSortKey
  sortDir?: 'asc' | 'desc'
}

export type TeacherSortKey = 'full_name' | 'ci' | 'profession' | 'type'

async function fetchTeachers(params: TeachersParams) {
  const response = await api.get<PaginatedResponse<Teacher>>('/teachers', {
    params: {
      search: params.search || undefined,
      page: params.page ?? 1,
      per_page: params.perPage ?? 10,
      status: params.status,
      type: params.type,
      sort_by: params.sortBy,
      sort_dir: params.sortDir,
    },
  })

  return response.data
}

async function fetchTeacherDetail(ci: string) {
  const response = await api.get<TeacherDetail>(`/teachers/${ci}`)

  return response.data
}

export function useTeachers(params: TeachersParams) {
  return useQuery({
    queryKey: ['teachers', params],
    queryFn: () => fetchTeachers(params),
  })
}

/** Professions already typed, with their spellings merged, to suggest them in the profession field. */
export function useProfessionSuggestions(enabled: boolean = true) {
  return useQuery({
    queryKey: ['teachers', 'professions'],
    enabled,
    staleTime: 5 * 60_000,
    queryFn: async () => (await api.get<string[]>('/teachers/professions')).data,
  })
}

/** The last published months of a teacher (net payment), for the profile. */
export function useTeacherRecentPayments(ci?: string) {
  return useQuery({
    queryKey: ['teacher-recent-payments', ci],
    enabled: Boolean(ci),
    queryFn: async () => (await api.get<TeacherRecentPayment[]>(`/teachers/${encodeURIComponent(ci ?? '')}/recent-payments`, { params: { limit: 3 } })).data,
  })
}

export function useTeacherDetail(ci?: string) {
  return useQuery({
    queryKey: ['teacher-detail', ci],
    queryFn: () => fetchTeacherDetail(ci ?? ''),
    enabled: Boolean(ci),
  })
}

export function useCreateTeacher() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (data: {
      ci: string
      full_name: string
      email?: string
      phone?: string
      gender?: string
      external_permanent?: TeacherType
      academic_level?: string
      profession?: string
      specialty?: string
      bank?: string
      account_number?: string
      sap_code?: string
      invoice_retention?: string
    }) => {
      const res = await api.post<Teacher>('/teachers', data)
      return res.data
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['teachers'] })
    },
  })
}

export function useUpdateTeacher() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ ci, data }: { ci: string; data: Record<string, unknown> }) => {
      const res = await api.put<Teacher>(`/teachers/${ci}`, data)
      return res.data
    },
    onSuccess: (teacher, variables) => {
      void qc.invalidateQueries({ queryKey: ['teachers'] })
      void qc.invalidateQueries({ queryKey: ['teacher-detail'] })
      void qc.invalidateQueries({ queryKey: ['whatsapp-preference', variables.ci] })
      void qc.invalidateQueries({ queryKey: ['whatsapp-preference', teacher.ci] })
      // A CI change also renames the linked portal user.
      void qc.invalidateQueries({ queryKey: ['users'] })
    },
  })
}

export function useWhatsAppPreference(ci?: string) {
  return useQuery({
    queryKey: ['whatsapp-preference', ci],
    queryFn: async () => {
      const response = await api.get<WhatsAppPreferenceAdminResponse>(`/teachers/${encodeURIComponent(ci ?? '')}/whatsapp-preference`)
      return response.data
    },
    enabled: Boolean(ci),
  })
}

function invalidateWhatsAppPreference(qc: ReturnType<typeof useQueryClient>, ci: string) {
  void qc.invalidateQueries({ queryKey: ['whatsapp-preference', ci] })
}

export function useSaveWhatsAppPreference() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ ci, data }: { ci: string; data: WhatsAppPreferencePutRequest }) => {
      const response = await api.put<WhatsAppPreferenceAdminResponse>(`/teachers/${encodeURIComponent(ci)}/whatsapp-preference`, data)
      return response.data
    },
    onSuccess: (preference, { ci }) => invalidateWhatsAppPreference(qc, preference.teacher_ci || ci),
  })
}

export function useOptOutWhatsAppPreference() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ ci, data }: { ci: string; data: WhatsAppPreferenceOptOutRequest }) => {
      const response = await api.post<WhatsAppPreferenceAdminResponse>(`/teachers/${encodeURIComponent(ci)}/whatsapp-preference/opt-out`, data)
      return response.data
    },
    onSuccess: (preference, { ci }) => invalidateWhatsAppPreference(qc, preference.teacher_ci || ci),
  })
}

export function useUploadTeacherPhoto() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ ci, file }: TeacherPhotoPayload) => {
      const formData = new FormData()
      formData.append('file', file)
      const res = await api.put<Teacher>(`/teachers/${ci}/photo`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      return res.data
    },
    onSuccess: (teacher) => {
      void qc.invalidateQueries({ queryKey: ['teachers'] })
      void qc.invalidateQueries({ queryKey: ['teacher-detail', teacher.ci] })
      void qc.invalidateQueries({ queryKey: ['teacher-detail'] })
    },
  })
}

export function useDeleteTeacherPhoto() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (ci: string) => {
      const res = await api.delete<Teacher>(`/teachers/${ci}/photo`)
      return res.data
    },
    onSuccess: (teacher) => {
      void qc.invalidateQueries({ queryKey: ['teachers'] })
      void qc.invalidateQueries({ queryKey: ['teacher-detail', teacher.ci] })
      void qc.invalidateQueries({ queryKey: ['teacher-detail'] })
    },
  })
}

export async function downloadTeacherPhoto(ci: string): Promise<void> {
  await downloadApiBlob(`/teachers/${encodeURIComponent(ci)}/photo/download`)
}

export async function downloadTeacherSchedule(ci: string, teacherName?: string): Promise<void> {
  const safeName = safeDownloadSegment(teacherName, 'docente')
  const year = new Date().getFullYear()
  await downloadApiBlob(`/teachers/${encodeURIComponent(ci)}/schedule/pdf`, `Horario_de_${safeName}_Gestion_${year}.pdf`)
}

export function useDeleteTeacher() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (ci: string) => {
      await api.delete(`/teachers/${ci}`)
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['teachers'] })
    },
  })
}

export function useBulkDeleteTeachers() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (teacherCis: string[]) => {
      const res = await api.post<{ deleted: number; errors: string[]; blocked: BlockedDeletion[] }>('/teachers/bulk-delete', { teacher_cis: teacherCis })
      return res.data
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['teachers'] })
    },
  })
}

/** «Dar de baja» (`isActive: false`) and «Reactivar» (`true`): reversible, history untouched. */
export function useSetTeachersStatus() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ teacherCis, isActive }: { teacherCis: string[]; isActive: boolean }) => {
      const res = await api.post<{ updated: number; unchanged: number; errors: string[] }>('/teachers/bulk-status', {
        teacher_cis: teacherCis,
        is_active: isActive,
      })
      return res.data
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['teachers'] })
      void qc.invalidateQueries({ queryKey: ['teacher-detail'] })
    },
  })
}
