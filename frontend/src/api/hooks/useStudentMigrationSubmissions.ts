import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { studentApi } from '@/api/studentClient'
import { decisionArrived, reviewRefetchInterval, type MigrationSubmission, type SubmissionAlternative } from '@/lib/migrationSubmissions'

export interface StudentSubmissions {
  alternatives: { value: SubmissionAlternative; label: string }[]
  max_bytes: number
  /** The consent text version the upload must send back. */
  consent_version: string
  items: MigrationSubmission[]
}

const key = ['student-migration-submissions'] as const

/**
 * `enabled` is false for students who do not need the document (the re-enrollment page then skips the request).
 * While a document is in review it is asked again, and its decision refreshes what it unlocks in the portal.
 */
export function useStudentMigrationSubmissions(enabled = true) {
  const queryClient = useQueryClient()
  return useQuery({
    queryKey: key,
    enabled,
    queryFn: async () => {
      const previous = queryClient.getQueryData<StudentSubmissions>(key)
      const { data } = await studentApi.get<StudentSubmissions>('/migration-submissions')
      if (decisionArrived(previous?.items, data.items)) void queryClient.invalidateQueries({ queryKey: ['student-portal'] })
      return data
    },
    refetchInterval: (query) => reviewRefetchInterval(query.state.data?.items),
    refetchIntervalInBackground: false,
  })
}

// A reviewed document changes what the re-enrollment page and the home checklist show.
export function useUploadMigrationSubmission() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: { alternative: SubmissionAlternative; file: File; consentVersion: string; onProgress?: (loaded: number, total: number | undefined) => void; signal?: AbortSignal }) => {
      const form = new FormData()
      form.append('alternative', input.alternative)
      form.append('file', input.file)
      form.append('consent_version', input.consentVersion)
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
