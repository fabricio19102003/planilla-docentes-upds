import { useMutation, useQuery } from '@tanstack/react-query'
import axios from 'axios'

import { readStudentLang } from '@/i18n/student/core'
import type { PublicDraft, PublicTicket, SupportAnswer } from '@/lib/support'
import { publicFormData } from '@/lib/support'

// No session: whoever asks here cannot enter. Nothing is stored in the browser.
const publicApi = axios.create({ baseURL: '/api/public/support' })
publicApi.interceptors.request.use((config) => {
  config.headers['Accept-Language'] = readStudentLang()
  return config
})

export function useAccessAnswers(lang: string) {
  return useQuery({
    queryKey: ['public-support', 'answers', lang],
    queryFn: async () => (await publicApi.get<SupportAnswer[]>('/answers')).data,
    retry: false,
  })
}

export function useAskForHelp() {
  return useMutation({
    mutationFn: async (draft: PublicDraft) => (await publicApi.post<{ code: string }>('/tickets', publicFormData(draft))).data,
  })
}

/** Reading by code counts against a limit per address, so it is only asked when the person asks. */
export function useLookupByCode() {
  return useMutation({
    mutationFn: async (code: string) => (await publicApi.post<PublicTicket>('/lookup', { code })).data,
  })
}

export function useReplyByCode() {
  return useMutation({
    mutationFn: async (reply: { code: string; body: string }) => (await publicApi.post<PublicTicket>('/reply', reply)).data,
  })
}
