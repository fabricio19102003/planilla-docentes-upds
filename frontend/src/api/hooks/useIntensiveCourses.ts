import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { api } from '@/api/client'
import { staffCourseQueryParams, type StaffCourseFilters } from '@/lib/intensiveCourses'
import type {
  CloseDecision, ClosingNumbers, Course, CourseCreatePayload, CourseDetail, CourseUpdatePayload, SettingsPayload, StaffSettings,
} from '@/lib/intensiveStaff'

const root = '/admin/intensive-courses'
const key = ['intensive-courses'] as const

function useInvalidate() {
  const queryClient = useQueryClient()
  return () => void queryClient.invalidateQueries({ queryKey: key })
}

export function useIntensiveSettings() {
  return useQuery({
    queryKey: [...key, 'settings'],
    queryFn: async () => (await api.get<StaffSettings>(`${root}/settings`)).data,
  })
}

export function useSaveIntensiveSettings() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: async (payload: SettingsPayload) => (await api.put<StaffSettings>(`${root}/settings`, payload)).data,
    onSuccess: invalidate,
  })
}

export function useIntensiveCourses(filters: StaffCourseFilters) {
  return useQuery({
    queryKey: [...key, 'list', filters],
    queryFn: async () => (await api.get<Course[]>(root, { params: staffCourseQueryParams(filters) })).data,
  })
}

export function useIntensiveCourse(courseId: number | null) {
  return useQuery({
    queryKey: [...key, 'detail', courseId],
    queryFn: async () => (await api.get<CourseDetail>(`${root}/${courseId}`)).data,
    enabled: courseId !== null,
  })
}

export function useSaveIntensiveCourse() {
  const invalidate = useInvalidate()
  return useMutation({
    // A plantilla waiting students paid in is refused with a 409 (`mappingConflict`) until sent with `confirm`.
    mutationFn: async (input: ({ id: number; payload: CourseUpdatePayload } | { id?: undefined; payload: CourseCreatePayload }) & { payload: { confirm?: boolean } }) =>
      input.id === undefined
        ? (await api.post<CourseDetail>(root, input.payload)).data
        : (await api.put<CourseDetail>(`${root}/${input.id}`, input.payload)).data,
    onSuccess: invalidate,
  })
}

/** What closing the course would do; read again every time a decision is opened. */
export function useClosingNumbers(courseId: number, enabled: boolean) {
  return useQuery({
    queryKey: [...key, 'closing', courseId],
    queryFn: async () => (await api.get<ClosingNumbers>(`${root}/${courseId}/closing`)).data,
    enabled,
    gcTime: 0,
    staleTime: 0,
  })
}

/** Confirm the course or do not open it; `early` confirms a covered course before the payment deadline. */
export function useCloseIntensiveCourse() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, decision, early }: { id: number; decision: CloseDecision; early: boolean }) =>
      (await api.post<CourseDetail>(`${root}/${id}/close`, { decision, early })).data,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: key })
      void queryClient.invalidateQueries({ queryKey: ['financial-tickets'] })
    },
  })
}
