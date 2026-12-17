import { AlertCircle, AlertTriangle, FileSpreadsheet } from 'lucide-react'
import type { ReactNode } from 'react'
import { TONE_TEXT } from '@/components/shared/tones'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardDescription, CardHeader, CardPanel, CardTitle } from '@/components/ui/card'
import { type DiscountMode, type PlanillaConfirmAction, formatGenerationSummary, getGenerationGuard } from '@/lib/planillaGenerationGuard'
import { cn } from '@/lib/utils'

import type { GeneratePlanillaMutation } from './planilla-types'

interface GeneratorCardProps {
  month: number
  year: number
  startDate: string
  endDate: string
  effectiveDiscountMode: DiscountMode | null
  generationGuard: ReturnType<typeof getGenerationGuard>
  generatePlanilla: GeneratePlanillaMutation
  paymentOverrides: Record<string, number>
  requestConfirm: (action: PlanillaConfirmAction) => void
  /** The form sections: cut-off period, calculation mode and excluded days. */
  children: ReactNode
}

export function GeneratorCard({ month, year, startDate, endDate, effectiveDiscountMode, generationGuard, generatePlanilla, paymentOverrides, requestConfirm, children }: GeneratorCardProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Generar Planilla de Pagos</CardTitle>
        <CardDescription>Seleccioná el período y generá la planilla de haberes docentes</CardDescription>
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

        {Object.keys(paymentOverrides).length > 0 && (
          <Alert variant="warning">
            <AlertTriangle />
            <AlertTitle>{Object.keys(paymentOverrides).length} ajuste(s) de monto pendiente(s)</AlertTitle>
            <AlertDescription>Estos ajustes se aplicarán al generar la planilla</AlertDescription>
          </Alert>
        )}

        {children}

        {generatePlanilla.isError && (
          <Alert variant="error">
            <AlertCircle />
            <AlertDescription>
              Error al generar la planilla. Verificá que la asistencia esté procesada para el período seleccionado.
            </AlertDescription>
          </Alert>
        )}
      </CardPanel>
    </Card>
  )
}
