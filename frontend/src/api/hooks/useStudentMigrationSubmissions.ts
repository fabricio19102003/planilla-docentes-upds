import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { studentApi } from '@/api/studentClient'
import type { MigrationSubmission, SubmissionAlternative } from '@/lib/migrationSubmissions'

export interface StudentSubmissions {
  alternatives: { value: SubmissionAlternative; label: string }[]
  max_bytes: number
  items: MigrationSubmission[]
}

const key = ['student-migration-submissions'] as const

/** `enabled` is false for students who do not need the document (the re-enrollment page then skips the request). */
export function useStudentMigrationSubmissions(enabled = true) {
  return useQuery({
    queryKey: key,
    enabled,
    queryFn: async () => (await studentApi.get<StudentSubmissions>('/migration-submissions')).data,
  })
}

// A reviewed document changes what the re-enrollment page and the home checklist show.
export function useUploadMigrationSubmission() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: { alternative: SubmissionAlternative; file: File; onProgress?: (loaded: number, total: number | undefined) => void; signal?: AbortSignal }) => {
      const form = new FormData()
      form.append('alternative', input.alternative)
      form.append('file', input.file)
      // The multipart boundary is set by the browser, so the JSON default is dropped.
      return (await studentApi.post<MigrationSubmission>('/migration-submissions', form, {
        headers: { 'Content-Type': undefined },
        signal: input.signal,
        onUploadProgress: (event) => input.onProgress?.(event.loaded, event.total),
      })).data
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: key })
      void queryClient.invalidateQueries({ queryKey: ['student-portal'] })
    },
  })
}

export async function openOwnSubmissionFile(id: number): Promise<void> {
  const response = await studentApi.get<Blob>(`/migration-submissions/${id}/file`, { responseType: 'blob' })
  const url = URL.createObjectURL(response.data)
  window.open(url, '_blank', 'noopener')
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
