import { AlertCircle, FileSpreadsheet } from 'lucide-react'
import type { ReactNode } from 'react'
import { TONE_TEXT } from '@/components/shared/tones'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardDescription, CardHeader, CardPanel, CardTitle } from '@/components/ui/card'
import { describeApiError } from '@/lib/apiError'
import { type DiscountMode, type PlanillaConfirmAction, formatGenerationSummary, getGenerationGuard } from '@/lib/planillaGenerationGuard'
import { cn } from '@/lib/utils'

import { PendingAdjustmentsAlert, type PendingAdjustment } from './PendingAdjustmentsAlert'
import type { GeneratePlanillaMutation } from './planilla-types'

interface GeneratorCardProps {
  month: number
  year: number
  startDate: string
  endDate: string
  effectiveDiscountMode: DiscountMode | null
  generationGuard: ReturnType<typeof getGenerationGuard>
  generatePlanilla: GeneratePlanillaMutation
  /** The manual adjustments waiting for the generation, with their reasons. */
  adjustments: PendingAdjustment[]
  /** Text of an exclusion that cannot be applied; shown here instead of a browser alert. */
  exclusionError: string | null
  requestConfirm: (action: PlanillaConfirmAction) => void
  /** The form sections: cut-off period, calculation mode and excluded days. */
  children: ReactNode
}

export function GeneratorCard({ month, year, startDate, endDate, effectiveDiscountMode, generationGuard, generatePlanilla, adjustments, exclusionError, requestConfirm, children }: GeneratorCardProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Generar Planilla de Pagos</CardTitle>
        <CardDescription>Selecciona el período y genera la planilla de haberes docentes</CardDescription>
      </CardHeader>
      <CardPanel className="space-y-5">
        <div className="flex flex-wrap items-center gap-4">
          <Button
            size="lg"
            onClick={() => requestConfirm('generate')}
            disabled={generatePlanilla.isPending || !generationGuard.canGenerate}
            loading={generatePlanilla.isPending}
          >
            <FileSpreadsheet />
            {generatePlanilla.isPending ? 'Generando...' : 'Generar Planilla'}
          </Button>
          <div className="text-sm" aria-live="polite">
            {generationGuard.canGenerate && effectiveDiscountMode ? (
              <p className="text-muted-foreground">
                {formatGenerationSummary({ kind: 'teoricas', month, year, startDate, endDate, mode: effectiveDiscountMode })}
              </p>
            ) : (
              generationGuard.reasons.map((reason) => (
                <p key={reason} className={cn('font-medium', TONE_TEXT.warning)}>{reason}</p>
              ))
            )}
          </div>
        </div>

        <PendingAdjustmentsAlert adjustments={adjustments} />

        {exclusionError && (
          <Alert variant="error" role="alert">
            <AlertCircle />
            <AlertDescription>{exclusionError}</AlertDescription>
          </Alert>
        )}

        {children}

        {generatePlanilla.isError && (
          <Alert variant="error">
            <AlertCircle />
            <AlertDescription>
              {describeApiError(
                generatePlanilla.error,
                'Error al generar la planilla. Verifica que la asistencia esté procesada para el período seleccionado.',
              )}
            </AlertDescription>
          </Alert>
        )}
      </CardPanel>
    </Card>
  )
}
