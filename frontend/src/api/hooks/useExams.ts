import { useMutation } from '@tanstack/react-query'

import { api } from '@/api/client'
import { studentApi } from '@/api/studentClient'
import { examsHandoffUrl } from '@/lib/examsHandoff'

async function requestUrl(post: () => Promise<{ data: unknown }>): Promise<string> {
  const url = examsHandoffUrl((await post()).data)
  if (!url) throw new Error('The exam system address is not valid')
  return url
}

/** Staff (admin or docente): asks SIPAD for the exam system URL that carries a 60-second ticket. */
export function useStaffExamsHandoff() {
  return useMutation({ mutationFn: () => requestUrl(() => api.post('/integrations/exams/handoff')) })
}

/** Student portal session: same handoff with the student token. */
export function useStudentExamsHandoff() {
  return useMutation({ mutationFn: () => requestUrl(() => studentApi.post('/exams/handoff')) })
}
