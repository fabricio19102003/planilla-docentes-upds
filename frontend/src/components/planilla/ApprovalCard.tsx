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
}

export function ApprovalCard({ selectedHistoryState, planillaStatus, published, canUseSelectedSnapshot, detailError, approvePlanilla, rejectPlanilla, requestConfirm }: ApprovalCardProps) {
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
              {planillaStatus.status === 'generated' && (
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
              )}
              {planillaStatus.status === 'approved' && !published && <StatusBadge tone="success">Lista para publicar</StatusBadge>}
              {planillaStatus.status === 'rejected' && <StatusBadge tone="destructive">Regenerá la planilla</StatusBadge>}
            </CardAction>
          </CardHeader>
        </Card>
      )}
    </>
  )
}
