import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { STUDENT_TOKEN_KEY, studentApi } from '@/api/studentClient'
import type { StudentDetail } from '@/lib/academicRecordsState'
import type { StudentHistoryPayload } from '@/lib/studentHistorySummary'
import type { PendingDocuments } from '@/lib/migrationDocumentsState'
import type { StudentIntensiveView } from '@/lib/intensiveCoursesState'
import type { StudentScheduleView } from '@/lib/studentScheduleState'
import type { Eligibility, GroupOption, PaymentSummary, ReenrollmentRequest, ReenrollmentWindow } from '@/lib/reenrollmentState'

const key = ['student-portal'] as const

interface Session { access_token: string; must_change_password: boolean }
export type StudentProfile = StudentDetail['student'] & { must_change_password: boolean }
export interface StudentReenrollment {
  window: ReenrollmentWindow | null
  eligibility: Eligibility
  main_groups: GroupOption[]
  groups_by_semester: Record<string, GroupOption[]>
  request: ReenrollmentRequest | null
  payment: PaymentSummary
  /** Besides payment: a foreign student needs a cleared migration status before sending. */
  gates: { is_foreign: boolean; migration_regularizado: boolean | null }
}

function useSession() {
  const queryClient = useQueryClient()
  return (session: Session) => {
    localStorage.setItem(STUDENT_TOKEN_KEY, session.access_token)
    void queryClient.invalidateQueries({ queryKey: key })
  }
}

export function useStudentLogin() {
  const save = useSession()
  return useMutation({
    mutationFn: async (payload: { document_number: string; password: string }) =>
      (await studentApi.post<Session>('/auth/login', payload)).data,
    onSuccess: save,
  })
}

export function useStudentChangePassword() {
  const queryClient = useQueryClient()
  const save = useSession()
  return useMutation({
    mutationFn: async (payload: { current_password: string; new_password: string }) =>
      (await studentApi.put<Session>('/auth/change-password', payload)).data,
    onSuccess: (session) => {
      save(session)
      // The portal guard reads this cached profile as soon as the page navigates home: clear the flag now,
      // not after the refetch that `save` starts, or the stale `true` bounces the student back to the form.
      queryClient.setQueryData<StudentProfile>([...key, 'me'], (me) => me && { ...me, must_change_password: false })
    },
  })
}

export function useStudentLogout() {
  const queryClient = useQueryClient()
  return () => {
    localStorage.removeItem(STUDENT_TOKEN_KEY)
    queryClient.removeQueries({ queryKey: key })
  }
}

export function useStudentMe() {
  return useQuery({
    queryKey: [...key, 'me'],
    queryFn: async () => (await studentApi.get<StudentProfile>('/me')).data,
    enabled: Boolean(localStorage.getItem(STUDENT_TOKEN_KEY)),
    retry: false,
  })
}

/** The whole history payload: the terms (with the semester studied) and the average of the period before the window. */
export function useStudentHistoryPayload() {
  return useQuery({
    queryKey: [...key, 'history'],
    queryFn: async () => (await studentApi.get<StudentHistoryPayload>('/history')).data,
  })
}

export function useStudentHistory() {
  return useQuery({
    queryKey: [...key, 'history'],
    queryFn: async () => (await studentApi.get<StudentHistoryPayload>('/history')).data,
    select: (payload) => payload.history,
  })
}

export function useStudentReenrollment() {
  return useQuery({
    queryKey: [...key, 'reenrollment'],
    queryFn: async () => (await studentApi.get<StudentReenrollment>('/reenrollment')).data,
  })
}

export function useSubmitReenrollment() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (payload: { main_group_id: number }) =>
      (await studentApi.post<ReenrollmentRequest>('/reenrollment/request', payload)).data,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: [...key, 'reenrollment'] }),
  })
}

/** Download the server PDF receipt of the student's own request (needs the student session, so not `downloadApiBlob`). */
export async function downloadStudentReceipt(): Promise<void> {
  const response = await studentApi.get('/reenrollment/receipt.pdf', { responseType: 'blob' })
  const url = window.URL.createObjectURL(new Blob([response.data as BlobPart]))
  const link = document.createElement('a')
  link.href = url
  const disposition = response.headers['content-disposition'] as string | undefined
  link.download = disposition?.match(/filename="?([^";]+)"?/i)?.[1] ?? 'comprobante_rematricula.pdf'
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.URL.revokeObjectURL(url)
}

export function useDownloadReceipt() {
  return useMutation({ mutationFn: downloadStudentReceipt })
}

export function useCancelReenrollment() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async () => (await studentApi.post<ReenrollmentRequest>('/reenrollment/request/cancel')).data,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: [...key, 'reenrollment'] }),
  })
}

export function useStudentSchedule() {
  return useQuery({
    queryKey: [...key, 'schedule'],
    queryFn: async () => (await studentApi.get<StudentScheduleView>('/schedule')).data,
  })
}

export function useStudentIntensiveCourses() {
  return useQuery({
    queryKey: [...key, 'intensive-courses'],
    queryFn: async () => (await studentApi.get<StudentIntensiveView>('/intensive-courses')).data,
  })
}

export function useIntensiveEnrollment() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ courseId, action }: { courseId: number; action: 'enroll' | 'cancel' }) =>
      (await studentApi.post(`/intensive-courses/${courseId}/${action}`)).data,
    // The same course can fail for a stale reason (full, closed): refresh the list either way.
    onSettled: () => void queryClient.invalidateQueries({ queryKey: [...key, 'intensive-courses'] }),
  })
}

export function useStudentMigrationDocuments() {
  return useQuery({
    queryKey: [...key, 'migration-documents'],
    queryFn: async () => (await studentApi.get<PendingDocuments>('/migration-documents')).data,
  })
}
