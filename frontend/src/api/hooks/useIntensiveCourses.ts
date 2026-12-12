import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { api } from '@/api/client'
import {
  closeBody,
  staffCourseQueryParams,
  type CloseDecision,
  type StaffCourse,
  type StaffCourseCreatePayload,
  type StaffCourseDetail,
  type StaffCourseFilters,
  type StaffCourseUpdatePayload,
} from '@/lib/intensiveCourses'
import type { IntensiveSettings, SettingsPayload } from '@/lib/intensiveCoursesState'

const root = '/admin/intensive-courses'
const key = ['intensive-courses'] as const

function useInvalidate() {
  const queryClient = useQueryClient()
  return () => void queryClient.invalidateQueries({ queryKey: key })
}

export function useIntensiveSettings() {
  return useQuery({
    queryKey: [...key, 'settings'],
    queryFn: async () => (await api.get<IntensiveSettings>(`${root}/settings`)).data,
  })
}

export function useSaveIntensiveSettings() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: async (payload: SettingsPayload) => (await api.put<IntensiveSettings>(`${root}/settings`, payload)).data,
    onSuccess: invalidate,
  })
}

export function useIntensiveCourses(filters: StaffCourseFilters) {
  return useQuery({
    queryKey: [...key, 'list', filters],
    queryFn: async () => (await api.get<StaffCourse[]>(root, { params: staffCourseQueryParams(filters) })).data,
  })
}

export function useIntensiveCourse(courseId: number | null) {
  return useQuery({
    queryKey: [...key, 'detail', courseId],
    queryFn: async () => (await api.get<StaffCourseDetail>(`${root}/${courseId}`)).data,
    enabled: courseId !== null,
  })
}

export function useSaveIntensiveCourse() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: async (input: { id: number; payload: StaffCourseUpdatePayload } | { id?: undefined; payload: StaffCourseCreatePayload }) =>
      input.id === undefined
        ? (await api.post<StaffCourseDetail>(root, input.payload)).data
        : (await api.put<StaffCourseDetail>(`${root}/${input.id}`, input.payload)).data,
    onSuccess: invalidate,
  })
}

export function useCloseIntensiveCourse() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: async ({ course, decision }: { course: Pick<StaffCourse, 'id' | 'below_minimum'>; decision: CloseDecision | '' }) =>
      (await api.post<StaffCourseDetail>(`${root}/${course.id}/close`, closeBody(course, decision))).data,
    onSuccess: invalidate,
  })
}
