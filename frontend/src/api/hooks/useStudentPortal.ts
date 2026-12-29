import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { STUDENT_TOKEN_KEY, studentApi } from '@/api/studentClient'
import type { StudentDetail } from '@/lib/academicRecordsState'
import type { StudentHistoryPayload } from '@/lib/studentHistorySummary'
import type { PendingDocuments } from '@/lib/migrationDocumentsState'
import { getTodayInBolivia } from '@/lib/boliviaDates'
import { releasePush } from '@/api/pushPortals'
import { clearServiceWorkerCaches } from '@/lib/registerServiceWorker'
import { intensiveRefetchInterval, normalizeSchedule, type RawScheduleView, type StudentIntensiveView } from '@/lib/studentIntensive'
import type { SubjectChoice } from '@/lib/reenrollmentChoice'
import type { StudentChanges } from '@/components/student/reenrollment/change-view'
import type { Change, ChangeBody, ChangeOptions } from '@/lib/enrollmentChanges'
import { receiptFilename, type ReceiptDownloadRequest } from '@/lib/reenrollmentPlans'
import type { GroupOption, PaymentSummary, ReenrollmentPlans, ReenrollmentQuote } from '@/lib/reenrollmentState'
import type { ChargeLine, FirstPayment, StudentEligibility, StudentGates, StudentReenrollmentRequest, StudentWindow, ToPay } from '@/lib/studentReenrollmentTypes'
import { reenrollmentRefetchInterval } from '@/lib/studentSteps'
import { documentDraft } from '@/lib/documentDraft'

const key = ['student-portal'] as const

interface Session { access_token: string; must_change_password: boolean }
/** With `first_access` (entered with the birth date, no password yet) the server sends nothing else of the student. */
export type StudentProfile = StudentDetail['student'] & { must_change_password: boolean; first_access?: boolean }
export interface StudentReenrollment {
  window: StudentWindow | null
  eligibility: StudentEligibility
  /** The plans of the default choice (every offered subject); the quote answers for any other choice. */
  plans?: ReenrollmentPlans
  main_groups: GroupOption[]
  groups_by_semester: Record<string, GroupOption[]>
  request: StudentReenrollmentRequest | null
  payment: PaymentSummary
  /** The additional charges and the first payment of the default choice. */
  charges?: ChargeLine[]
  first_payment?: FirstPayment | null
  /** What the choice still owes, with what the payment report demands besides it. */
  to_pay?: ToPay | null
  /** `en_revision` while Registro resolves something with Finance; the message is neutral. */
  financial_status?: string
  financial_message?: string | null
  /** Where the student is in document → choice → payment → sent, and what can be done now. */
  gates: StudentGates
  /** The changes of a completed request; absent from servers before them. */
  changes?: StudentChanges | null
}

type ReenrollmentQuoteWithPayment = ReenrollmentQuote & {
  charges?: ChargeLine[]; first_payment?: FirstPayment | null; to_pay?: ToPay | null
} & Pick<StudentReenrollment, 'financial_status' | 'financial_message'>

function useSession() {
  const queryClient = useQueryClient()
  return (session: Session) => {
    localStorage.setItem(STUDENT_TOKEN_KEY, session.access_token)
    void queryClient.invalidateQueries({ queryKey: key })
  }
}

/** Public: what the login screen explains depends on whether the birth date opens an access. */
export function useStudentLoginOptions() {
  return useQuery({
    queryKey: [...key, 'login-options'],
    queryFn: async () => (await studentApi.get<{ birth_date_access: boolean }>('/auth/options')).data,
    staleTime: 60_000,
  })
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
      // After a first access the cached profile holds nothing to show: drop it and load the whole one.
      if (queryClient.getQueryData<StudentProfile>([...key, 'me'])?.first_access) {
        void queryClient.resetQueries({ queryKey: [...key, 'me'] })
        return
      }
      queryClient.setQueryData<StudentProfile>([...key, 'me'], (me) => me && { ...me, must_change_password: false })
    },
  })
}

export function useStudentLogout() {
  const queryClient = useQueryClient()
  return () => {
    // This device stops receiving this portal's pushes; it needs the token, so it goes out before the token is cleared.
    releasePush('student')
    localStorage.removeItem(STUDENT_TOKEN_KEY)
    // Shared devices: nothing of this session survives in memory or in the service worker.
    queryClient.clear()
    documentDraft.reset()
    clearServiceWorkerCaches()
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
    refetchInterval: (query) => reenrollmentRefetchInterval(query.state.data),
    refetchIntervalInBackground: false,
  })
}

export function useSubmitReenrollment() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (payload: { main_group_id: number; regular?: string[]; recursado?: string[] }) =>
      (await studentApi.post<StudentReenrollmentRequest>('/reenrollment/request', payload)).data,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: [...key, 'reenrollment'] }),
  })
}

/** The plans and the amount missing for a subject choice (S7, S8, S9); keeps the last answer while the next one loads. */
export function useReenrollmentQuote(choice: SubjectChoice, enabled: boolean) {
  return useQuery({
    queryKey: [...key, 'quote', choice.regular, choice.recursado],
    queryFn: async () => (await studentApi.post<ReenrollmentQuoteWithPayment>('/reenrollment/quote', choice)).data,
    enabled,
    placeholderData: keepPreviousData,
    retry: false,
  })
}

/** Download the official PDF receipt of the completed request (needs the student session, so not `downloadApiBlob`). */
export async function downloadStudentReceipt(request: ReceiptDownloadRequest, term: string | undefined): Promise<void> {
  const response = await studentApi.request({ method: request.method, url: request.url, params: request.params, responseType: 'blob' })
  const url = window.URL.createObjectURL(new Blob([response.data as BlobPart]))
  const link = document.createElement('a')
  link.href = url
  const disposition = response.headers['content-disposition'] as string | undefined
  link.download = disposition?.match(/filename="?([^";]+)"?/i)?.[1] ?? receiptFilename(term)
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.URL.revokeObjectURL(url)
}

export function useDownloadReceipt() {
  return useMutation({ mutationFn: ({ request, term }: { request: ReceiptDownloadRequest; term: string | undefined }) => downloadStudentReceipt(request, term) })
}

export function useCancelReenrollment() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async () => (await studentApi.post<StudentReenrollmentRequest>('/reenrollment/request/cancel')).data,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: [...key, 'reenrollment'] }),
  })
}

export function useChangeOptions() {
  return useQuery({
    queryKey: [...key, 'change-options'],
    queryFn: async () => (await studentApi.get<ChangeOptions>('/reenrollment/changes/options')).data,
    // Places move: ask again every time the form opens.
    gcTime: 0,
    retry: false,
  })
}

/**
 * The page is read again either way; the options only after a refusal (a group that just filled up or a term that just
 * ended must show), because once a request is accepted there is nothing left to ask for and the server refuses them.
 */
function useRefreshChanges() {
  const queryClient = useQueryClient()
  return {
    onSettled: () => void queryClient.invalidateQueries({ queryKey: [...key, 'reenrollment'] }),
    onError: () => void queryClient.invalidateQueries({ queryKey: [...key, 'change-options'] }),
  }
}

export function useCreateChange() {
  const refresh = useRefreshChanges()
  return useMutation({
    mutationFn: async (body: ChangeBody) => (await studentApi.post<Change>('/reenrollment/changes', body)).data,
    ...refresh,
  })
}

export function useCancelChange() {
  const refresh = useRefreshChanges()
  return useMutation({
    mutationFn: async (id: number) => (await studentApi.post<Change>(`/reenrollment/changes/${id}/cancel`)).data,
    ...refresh,
  })
}

export function useStudentSchedule() {
  return useQuery({
    queryKey: [...key, 'schedule'],
    queryFn: async () => (await studentApi.get<RawScheduleView>('/schedule')).data,
    // Intensive blocks only show inside their class dates; the same schedule feeds Mi horario and Home.
    select: (view) => normalizeSchedule(view, getTodayInBolivia()),
  })
}

/** `enabled` false skips the request (the re-enrollment page reads the courses only when a subject is blocked). */
export function useStudentIntensiveCourses(enabled = true) {
  return useQuery({
    queryKey: [...key, 'intensive-courses'],
    queryFn: async () => (await studentApi.get<StudentIntensiveView>('/intensive-courses')).data,
    enabled,
    refetchInterval: (query) => intensiveRefetchInterval(query.state.data),
    refetchIntervalInBackground: false,
  })
}

export function useIntensiveEnrollment() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ courseId, action }: { courseId: number; action: 'enroll' | 'cancel' }) =>
      (await studentApi.post<{ enrollment?: { status: string; payment: { status: string; amount: number | null } } }>(`/intensive-courses/${courseId}/${action}`)).data,
    // The same course can fail for a stale reason (closed, cancelled): refresh the list either way.
    onSettled: () => void queryClient.invalidateQueries({ queryKey: [...key, 'intensive-courses'] }),
  })
}

export function useStudentMigrationDocuments() {
  return useQuery({
    queryKey: [...key, 'migration-documents'],
    queryFn: async () => (await studentApi.get<PendingDocuments>('/migration-documents')).data,
  })
}
