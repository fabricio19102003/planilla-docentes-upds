import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/api/client'
import type { SharedPasswordPreview } from '@/api/types'
import { SHARED_PASSWORD_CSV_NAME } from '@/components/teachers/sharedPasswordResetCopy'

const SHARED_PASSWORD_URL = '/users/teacher-access/shared-password'

/** How many teachers the reset would affect; read only while the confirmation is open. */
export function useSharedPasswordPreview(enabled: boolean) {
  return useQuery({
    queryKey: ['users', 'shared-password-preview'],
    enabled,
    gcTime: 0,
    queryFn: async () => (await api.get<SharedPasswordPreview>(`${SHARED_PASSWORD_URL}/preview`)).data,
  })
}

/**
 * Gives every teacher who never logged in a new temporary password and saves the CSV the server answers with.
 * The CSV is saved straight from the response: it is never put in React Query's cache, state or storage.
 */
export function useResetSharedPasswords() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      const response = await api.post<Blob>(`${SHARED_PASSWORD_URL}/reset`, undefined, { responseType: 'blob' })
      const url = window.URL.createObjectURL(response.data)
      const link = document.createElement('a')
      link.href = url
      link.download = SHARED_PASSWORD_CSV_NAME
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.URL.revokeObjectURL(url)
      return Number(response.headers['x-reset-count'] ?? 0)
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['users'] }),
  })
}
