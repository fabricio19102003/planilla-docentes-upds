import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { api } from '@/api/client'
import type { PrerequisiteApplied, PrerequisiteList, PrerequisitePreview } from '@/components/curriculum/prerequisites-view'

const root = '/admin/academic-records/curricula'
const key = ['academic-records', 'prerequisites'] as const
const multipart = { headers: { 'Content-Type': 'multipart/form-data' } }

export function usePrerequisites(planId: number | undefined) {
  return useQuery({
    queryKey: [...key, planId],
    queryFn: async () => (await api.get<PrerequisiteList>(`${root}/${planId}/prerequisites`)).data,
    enabled: planId !== undefined,
  })
}

function form(file: File, expectedSha256?: string) {
  const data = new FormData()
  data.append('file', file)
  if (expectedSha256) data.append('expected_sha256', expectedSha256)
  return data
}

export function usePreviewPrerequisites(planId: number) {
  return useMutation({
    mutationFn: async (file: File) =>
      (await api.post<PrerequisitePreview>(`${root}/${planId}/prerequisites/preview`, form(file), multipart)).data,
  })
}

export function useApplyPrerequisites(planId: number) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ file, sha256 }: { file: File; sha256: string }) =>
      (await api.post<PrerequisiteApplied>(`${root}/${planId}/prerequisites/apply`, form(file, sha256), multipart)).data,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: key }),
  })
}
