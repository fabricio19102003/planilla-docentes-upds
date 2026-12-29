import { AlertTriangle, CheckCircle, EyeOff, Send } from 'lucide-react'
import type { ReactNode } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardDescription, CardHeader, CardPanel, CardTitle } from '@/components/ui/card'
import { publicationDifference } from '@/lib/planillaStages'
import type { PlanillaConfirmAction } from '@/lib/planillaGenerationGuard'
import { formatDateInBolivia } from '@/lib/boliviaDates'

import { HEADER_ACTION, MONTH_NAMES } from './planilla-constants'
import type { PlanillaStatus, PublicationStatus, PublishBillingMutation, UnpublishBillingMutation } from './planilla-types'

interface PublicationCardProps {
  month: number
  year: number
  publication: PublicationStatus
  planillaStatus: PlanillaStatus | null | undefined
  exclusionsEdited: boolean
  canUseSelectedSnapshot: boolean
  detailError: boolean
  publishBilling: PublishBillingMutation
  unpublishBilling: UnpublishBillingMutation
  requestConfirm: (action: PlanillaConfirmAction) => void
  /** False when the actions live in the bar over the detail. */
  showActions?: boolean
}

interface PublicationActionsProps {
  publication: PublicationStatus
  planillaStatus: PlanillaStatus | null | undefined
  exclusionsEdited: boolean
  canUseSelectedSnapshot: boolean
  detailError: boolean
  publishBilling: PublishBillingMutation
  unpublishBilling: UnpublishBillingMutation
  requestConfirm: (action: PlanillaConfirmAction) => void
}

/** Publicar para Docentes while unpublished, Despublicar once published. */
export function PublicationActions({ publication, planillaStatus, exclusionsEdited, canUseSelectedSnapshot, detailError, publishBilling, unpublishBilling, requestConfirm }: PublicationActionsProps) {
  return publication?.status === 'published' ? (
    <Button
      variant="destructive-outline"
      onClick={() => requestConfirm('unpublish')}
      disabled={unpublishBilling.isPending}
    >
      <EyeOff />
      {unpublishBilling.isPending ? 'Despublicando...' : 'Despublicar'}
    </Button>
  ) : (
    <Button
      onClick={() => requestConfirm('publish')}
      disabled={publishBilling.isPending || planillaStatus?.status !== 'approved' || exclusionsEdited || !canUseSelectedSnapshot || detailError}
      title={!canUseSelectedSnapshot ? 'Regeneración requerida antes de publicar' : detailError ? 'No se pudo cargar el detalle de la planilla' : exclusionsEdited ? 'Regenera la planilla para aplicar los cambios de exclusiones antes de publicar' : planillaStatus?.status !== 'approved' ? 'La planilla debe estar aprobada antes de publicar' : undefined}
    >
      <Send />
      {publishBilling.isPending ? 'Publicando...' : 'Publicar para Docentes'}
    </Button>
  )
}

export function PublicationCard({ month, year, publication, planillaStatus, exclusionsEdited, canUseSelectedSnapshot, detailError, publishBilling, unpublishBilling, requestConfirm, showActions = true }: PublicationCardProps) {
  const publicationNotices: Array<{ key: string; variant: 'success' | 'warning'; content: ReactNode }> = []
  if (publication?.status === 'published') {
    // The published total can differ from the planilla (for example, a regenerated month): say by how much.
    const difference = publicationDifference(publication.total_payment, planillaStatus?.total_payment)
    publicationNotices.push({
      key: 'published',
      variant: 'success',
      content: (
        <>
          Los docentes pueden ver sus montos a facturar para {MONTH_NAMES[month]} {year}.
          {publication.total_teachers > 0 && (
            <span className="ml-1 tabular-nums">
              ({publication.total_teachers} docentes · Bs {publication.total_payment.toLocaleString('es-BO', { minimumFractionDigits: 2 })})
            </span>
          )}
          {difference && (
            <span className="mt-1 block font-medium tabular-nums">
              Diferencia con la planilla: {difference}. Revisa si la planilla se regeneró después de publicar.
            </span>
          )}
        </>
      ),
    })
  } else {
    if (!planillaStatus) {
      publicationNotices.push({ key: 'missing', variant: 'warning', content: 'Genera y aprueba la planilla antes de publicar.' })
    } else if (planillaStatus.status !== 'approved') {
      publicationNotices.push({
        key: 'not-approved',
        variant: 'warning',
        content: planillaStatus.status === 'rejected'
          ? 'La planilla fue rechazada. Regenera con los ajustes necesarios.'
          : 'Aprueba la planilla antes de publicar para docentes.',
      })
    }
    if (exclusionsEdited) {
      publicationNotices.push({
        key: 'exclusions',
        variant: 'warning',
        content: 'Regenera la planilla para aplicar los cambios de exclusiones antes de publicar.',
      })
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="col-start-1 text-base">Publicación de Facturación</CardTitle>
        <CardDescription className="col-start-1">
          {MONTH_NAMES[month]} {year} — {
            publication?.status === 'published'
              ? `Publicado el ${formatDateInBolivia(publication.published_at!)}`
              : 'No publicado para docentes'
          }
        </CardDescription>
        {showActions && (
          <CardAction className={HEADER_ACTION}>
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
          </CardAction>
        )}
      </CardHeader>

      {publicationNotices.length > 0 && (
        <CardPanel className="space-y-2">
          {publicationNotices.map(({ key, variant, content }) => (
            <Alert key={key} variant={variant}>
              {variant === 'success' ? <CheckCircle /> : <AlertTriangle />}
              <AlertDescription>{content}</AlertDescription>
            </Alert>
          ))}
        </CardPanel>
      )}
    </Card>
  )
}
