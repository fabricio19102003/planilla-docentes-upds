import type { useApprovePlanilla, useGeneratePlanilla, usePlanillaHistory, usePlanillaStatus, useRejectPlanilla, usePlanillaDetail } from '@/api/hooks/usePlanilla'
import type { usePublicationStatus, usePublishBilling, useUnpublishBilling } from '@/api/hooks/useBillingPublication'
import type { useBiometricDateRange } from '@/api/hooks/useBiometric'
import type { PlanillaDetailResponse } from '@/api/types'
import type { getHistoricalPaymentState } from '@/lib/planillaHistory'

export type PlanillaDetail = PlanillaDetailResponse
export type TeacherTotal = PlanillaDetail['teacher_totals'][number]
export type PlanillaStatus = NonNullable<ReturnType<typeof usePlanillaStatus>['data']>
export type PlanillaHistoryItem = NonNullable<ReturnType<typeof usePlanillaHistory>['data']>[number]
export type PublicationStatus = ReturnType<typeof usePublicationStatus>['data']
export type BiometricRange = ReturnType<typeof useBiometricDateRange>['data']
export type HistoricalPaymentState = ReturnType<typeof getHistoricalPaymentState>
export type GeneratePlanillaMutation = ReturnType<typeof useGeneratePlanilla>
export type ApprovePlanillaMutation = ReturnType<typeof useApprovePlanilla>
export type RejectPlanillaMutation = ReturnType<typeof useRejectPlanilla>
export type PublishBillingMutation = ReturnType<typeof usePublishBilling>
export type UnpublishBillingMutation = ReturnType<typeof useUnpublishBilling>
export type PlanillaDetailQuery = ReturnType<typeof usePlanillaDetail>
