import { useMutation } from '@tanstack/react-query'

import { api } from '@/api/client'
import { studentApi } from '@/api/studentClient'
import { readStudentLang } from '@/i18n/student/core'
import { ExamsUnreachableError, examsHandoffUrl, handoffHints, probeExamsOrigin } from '@/lib/examsHandoff'

/** The theme the person sees right now: the exam system opens in the same one. */
const currentThemeIsDark = () => document.documentElement.classList.contains('dark')

async function requestUrl(post: () => Promise<{ data: unknown }>): Promise<string> {
  const url = examsHandoffUrl((await post()).data)
  if (!url) throw new Error('The exam system address is not valid')
  // Never send the person to a dead address: the ticket is already issued, so the check is short.
  if (!(await probeExamsOrigin(url))) throw new ExamsUnreachableError()
  return url
}

/** Staff (admin or docente): asks SIPAD for the exam system URL that carries a 60-second ticket. */
export function useStaffExamsHandoff() {
  return useMutation({ mutationFn: () => requestUrl(() => api.post('/integrations/exams/handoff', handoffHints({ dark: currentThemeIsDark() }))) })
}

/** Student portal session: same handoff with the student token. */
export function useStudentExamsHandoff() {
  return useMutation({ mutationFn: () => requestUrl(() => studentApi.post('/exams/handoff', handoffHints({ dark: currentThemeIsDark(), lang: readStudentLang() }))) })
}
