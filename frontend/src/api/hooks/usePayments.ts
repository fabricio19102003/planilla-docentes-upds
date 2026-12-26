import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { api } from '@/api/client'
import {
  cutForm, type ConceptList, type ConceptPatch, type CutPreview, type CutResult, type PaymentConcept, type PaymentPeriod,
  type PlantillaItem, type PlantillaList,
} from '@/lib/payments'

const root = '/admin/payments'
const key = ['payments'] as const
const MULTIPART = { headers: { 'Content-Type': 'multipart/form-data' } }

export function usePaymentConcepts(period: PaymentPeriod) {
  return useQuery({
    queryKey: [...key, 'concepts', period.year, period.period],
    queryFn: async () => (await api.get<ConceptList>(`${root}/concepts`, { params: period })).data,
  })
}

export function useSavePaymentConcept(period: PaymentPeriod) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ code, patch }: { code: string; patch: ConceptPatch }) =>
      (await api.patch<PaymentConcept>(`${root}/concepts/${code}`, patch, { params: period })).data,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: key }),
  })
}

export function usePlantillas(period: PaymentPeriod) {
  return useQuery({
    queryKey: [...key, 'plantillas', period.year, period.period],
    queryFn: async () => (await api.get<PlantillaList>(`${root}/plantillas`, { params: period })).data,
  })
}

/**
 * Map a plantilla to a concept, or remove its mapping with `null`. A change that affects waiting requests is refused
 * with a 409 (`mappingConflict`) until it is sent again with `confirm`.
 */
export function useMapPlantilla() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: PaymentPeriod & { plantilla: string; concept: string | null; confirm?: boolean }) =>
      (await api.put<PlantillaItem>(`${root}/plantillas`, input)).data,
    // A concept changes what each waiting choice owes, and may send it or open its ticket.
    onSuccess: () => {
      for (const queryKey of [key, ['reenrollment'], ['financial-tickets']]) void queryClient.invalidateQueries({ queryKey })
    },
  })
}

export function usePreviewCut() {
  return useMutation({
    mutationFn: async ({ files, reportDate }: { files: File[]; reportDate: string }) =>
      (await api.post<CutPreview>(`${root}/cuts/preview`, cutForm(files, reportDate), MULTIPART)).data,
  })
}

/** A cut moves requests, seats, tickets and enrollments: everything that shows them is read again. */
export function useConfirmCut() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ files, reportDate, digest }: { files: File[]; reportDate: string; digest: string }) =>
      (await api.post<CutResult>(`${root}/cuts/confirm`, cutForm(files, reportDate, digest), MULTIPART)).data,
    onSuccess: () => {
      for (const queryKey of [key, ['reenrollment'], ['intensive-courses'], ['financial-tickets']]) void queryClient.invalidateQueries({ queryKey })
    },
  })
}
