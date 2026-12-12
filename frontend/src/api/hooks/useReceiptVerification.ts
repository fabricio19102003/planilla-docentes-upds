import { useQuery } from '@tanstack/react-query'
import axios from 'axios'

import type { ReceiptVerificationPayload, ReceiptVerificationResult } from '@/lib/studentReenrollmentTypes'

/**
 * The public check of a receipt (what its QR opens): a plain request with no session of any kind. A 404 is the answer
 * «not valid or no longer current», not a failure; any other error (network, server) stays an error so the page can offer
 * to try again instead of calling a receipt invalid.
 */
export function useReceiptVerification(token: string) {
  return useQuery({
    queryKey: ['receipt-verification', token],
    queryFn: async (): Promise<ReceiptVerificationResult> => {
      try {
        const response = await axios.get<ReceiptVerificationPayload>(`/api/public/reenrollment-receipts/${encodeURIComponent(token)}`)
        return response.data
      } catch (error) {
        if (axios.isAxiosError(error) && error.response?.status === 404) return { valid: false }
        throw error
      }
    },
    retry: false,
    refetchOnWindowFocus: false,
    // The answer can change (the request may be reopened): never reuse an old one for a new scan.
    staleTime: 0,
    gcTime: 0,
  })
}
