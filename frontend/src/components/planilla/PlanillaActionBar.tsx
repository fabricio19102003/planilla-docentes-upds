import { StatusBadge } from '@/components/shared/StatusBadge'
import type { Tone } from '@/components/shared/tones'
import { planillaStages } from '@/lib/planillaStages'
import type { PlanillaConfirmAction } from '@/lib/planillaGenerationGuard'

import { ApprovalActions } from './ApprovalCard'
import { PublicationActions } from './PublicationCard'
import { MONTH_NAMES } from './planilla-constants'
import type {
  ApprovePlanillaMutation,
  PlanillaStatus,
  PublicationStatus,
  PublishBillingMutation,
  RejectPlanillaMutation,
  UnpublishBillingMutation,
} from './planilla-types'

interface PlanillaActionBarProps {
  month: number
  year: number
  planillaStatus: PlanillaStatus | null | undefined
  publication: PublicationStatus
  exclusionsEdited: boolean
  canUseSelectedSnapshot: boolean
  detailError: boolean
  approvePlanilla: ApprovePlanillaMutation
  rejectPlanilla: RejectPlanillaMutation
  publishBilling: PublishBillingMutation
  unpublishBilling: UnpublishBillingMutation
  requestConfirm: (action: PlanillaConfirmAction) => void
}

const STAGE_TONE: Record<string, Tone> = { generated: 'warning', approved: 'success', published: 'success' }

/**
 * Aprobar · Rechazar · Publicar over the detail they act on. It stays under the top bar while the detail scrolls, so the
 * approver never has to go back up the page to decide what they are reading.
 */
export function PlanillaActionBar({
  month, year, planillaStatus, publication, exclusionsEdited, canUseSelectedSnapshot, detailError,
  approvePlanilla, rejectPlanilla, publishBilling, unpublishBilling, requestConfirm,
}: PlanillaActionBarProps) {
  if (!planillaStatus) return null
  const published = publication?.status === 'published'
  const current = planillaStages({ planillaStatus: planillaStatus.status, published }).find((stage) => stage.current)
  const rejected = planillaStatus.status === 'rejected'
  return (
    <section
      aria-label="Acciones de la planilla"
      className="z-20 flex md:sticky md:top-14 flex-wrap items-center justify-between gap-2 rounded-xl border bg-card px-4 py-2.5 shadow-sm"
    >
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium text-foreground">Planilla de {MONTH_NAMES[month]} {year}</span>
        {current && <StatusBadge tone={rejected ? 'destructive' : STAGE_TONE[current.id]}>{rejected ? 'Rechazada' : current.label}</StatusBadge>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <ApprovalActions
          planillaStatus={planillaStatus}
          canUseSelectedSnapshot={canUseSelectedSnapshot}
          detailError={detailError}
          approvePlanilla={approvePlanilla}
          rejectPlanilla={rejectPlanilla}
          requestConfirm={requestConfirm}
        />
        <PublicationActions
          publication={publication}
          planillaStatus={planillaStatus}
          exclusionsEdited={exclusionsEdited}
          canUseSelectedSnapshot={canUseSelectedSnapshot}
          detailError={detailError}
          publishBilling={publishBilling}
          unpublishBilling={unpublishBilling}
          requestConfirm={requestConfirm}
        />
      </div>
    </section>
  )
}
