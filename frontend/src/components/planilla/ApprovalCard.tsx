import { AlertTriangle, Check, X } from 'lucide-react'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import type { PlanillaConfirmAction } from '@/lib/planillaGenerationGuard'

import { PlanillaStatusPath } from './PlanillaStatusPath'
import { HEADER_ACTION } from './planilla-constants'
import type { ApprovePlanillaMutation, HistoricalPaymentState, PlanillaStatus, RejectPlanillaMutation } from './planilla-types'

interface ApprovalCardProps {
  selectedHistoryState: HistoricalPaymentState | null
  planillaStatus: PlanillaStatus | null | undefined
  /** The billing of the same period is published for the teachers. */
  published: boolean
  canUseSelectedSnapshot: boolean
  detailError: boolean
  approvePlanilla: ApprovePlanillaMutation
  rejectPlanilla: RejectPlanillaMutation
  requestConfirm: (action: PlanillaConfirmAction) => void
  /** False when the actions live in the bar over the detail. */
  showActions?: boolean
}

interface ApprovalActionsProps {
  planillaStatus: PlanillaStatus
  canUseSelectedSnapshot: boolean
  detailError: boolean
  approvePlanilla: ApprovePlanillaMutation
  rejectPlanilla: RejectPlanillaMutation
  requestConfirm: (action: PlanillaConfirmAction) => void
}

/** Aprobar / Rechazar of a planilla waiting for approval; nothing for any other status. */
export function ApprovalActions({ planillaStatus, canUseSelectedSnapshot, detailError, approvePlanilla, rejectPlanilla, requestConfirm }: ApprovalActionsProps) {
  if (planillaStatus.status !== 'generated') return null
  return (
    <>
      <Button
        size="sm"
        onClick={() => requestConfirm('approve')}
        disabled={approvePlanilla.isPending || !canUseSelectedSnapshot || detailError}
        title={!canUseSelectedSnapshot ? 'Regeneración requerida antes de aprobar' : detailError ? 'No se pudo cargar el detalle de la planilla' : undefined}
      >
        <Check /> Aprobar
      </Button>
      <Button
        size="sm"
        variant="destructive-outline"
        onClick={() => requestConfirm('reject')}
        disabled={rejectPlanilla.isPending}
      >
        <X /> Rechazar
      </Button>
    </>
  )
}

export function ApprovalCard({ selectedHistoryState, planillaStatus, published, canUseSelectedSnapshot, detailError, approvePlanilla, rejectPlanilla, requestConfirm, showActions = true }: ApprovalCardProps) {
  return (
    <>
      {/* Approval Status — show when there is a planilla for this period */}
      {selectedHistoryState && !selectedHistoryState.snapshotAvailable && (
        <Alert variant="warning">
          <AlertTriangle />
          <AlertDescription>
            Regeneración requerida: el historial legacy no permite aprobar, publicar, exportar ni abrir el detalle.
          </AlertDescription>
        </Alert>
      )}

      {planillaStatus && (
        <Card>
          <CardHeader>
            <CardTitle className="col-start-1 text-base">Estado de la Planilla</CardTitle>
            <CardDescription className="col-start-1">
              <PlanillaStatusPath planillaStatus={planillaStatus.status} published={published} />
            </CardDescription>
            <CardAction className={HEADER_ACTION}>
              {showActions && (
                <ApprovalActions
                  planillaStatus={planillaStatus}
                  canUseSelectedSnapshot={canUseSelectedSnapshot}
                  detailError={detailError}
                  approvePlanilla={approvePlanilla}
                  rejectPlanilla={rejectPlanilla}
                  requestConfirm={requestConfirm}
                />
              )}
              {planillaStatus.status === 'approved' && !published && <StatusBadge tone="success">Lista para publicar</StatusBadge>}
              {planillaStatus.status === 'rejected' && <StatusBadge tone="destructive">Regenera la planilla</StatusBadge>}
            </CardAction>
          </CardHeader>
        </Card>
      )}
    </>
  )
}
