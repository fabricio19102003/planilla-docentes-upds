import { CheckCircle, Download, FileSpreadsheet } from 'lucide-react'
import type { Dispatch, SetStateAction } from 'react'
import { downloadPlanilla, downloadSalaryReport } from '@/api/hooks/usePlanilla'
import type { PlanillaGenerateResponse } from '@/api/types'
import { TONE_TEXT } from '@/components/shared/tones'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { formatHours } from '@/lib/displayFormat'
import { type DiscountMode, optionalDate } from '@/lib/planillaGenerationGuard'
import { runDownload } from '@/lib/runDownload'
import { cn } from '@/lib/utils'

import { MONTH_NAMES } from './planilla-constants'

interface GenerationResultAlertProps {
  lastResult: PlanillaGenerateResponse
  effectiveDiscountMode: DiscountMode | null
  startDate: string
  endDate: string
  salaryReportLoading: Record<string, boolean>
  setSalaryReportLoading: Dispatch<SetStateAction<Record<string, boolean>>>
}

export function GenerationResultAlert({ lastResult, effectiveDiscountMode, startDate, endDate, salaryReportLoading, setSalaryReportLoading }: GenerationResultAlertProps) {
  return (
    <Alert variant="success" className="items-center">
      <CheckCircle />
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <AlertTitle>¡Planilla generada exitosamente!</AlertTitle>
          <AlertDescription>
            <p className="tabular-nums">
              {MONTH_NAMES[lastResult.month]} {lastResult.year} · {lastResult.total_teachers} docentes · {formatHours(lastResult.total_hours)} totales
            </p>
            <p className="mt-1 text-lg font-semibold tabular-nums text-foreground">
              Total: Bs {parseFloat(lastResult.total_payment).toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </p>
            {lastResult.warnings.length > 0 && (
              <p className={cn('text-xs', TONE_TEXT.warning)}>
                {lastResult.warnings.length} advertencia(s) durante la generación
              </p>
            )}
          </AlertDescription>
        </div>
        {lastResult.file_path && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              loading={salaryReportLoading.excel}
              disabled={salaryReportLoading.excel}
              onClick={async () => {
                setSalaryReportLoading((prev) => ({ ...prev, excel: true }))
                try {
                  await runDownload(() => downloadPlanilla(lastResult.planilla_id, `planilla_${MONTH_NAMES[lastResult.month]}_${lastResult.year}.xlsx`))
                } finally {
                  setSalaryReportLoading((prev) => ({ ...prev, excel: false }))
                }
              }}
            >
              <Download />
              Descargar Excel
            </Button>
            <Button
              variant="secondary"
              loading={salaryReportLoading.current}
              disabled={salaryReportLoading.current}
              onClick={async () => {
                setSalaryReportLoading((prev) => ({ ...prev, current: true }))
                try {
                  await runDownload(() => downloadSalaryReport({
                    month: lastResult.month,
                    year: lastResult.year,
                    discount_mode: effectiveDiscountMode ?? lastResult.discount_mode,
                    start_date: optionalDate(startDate),
                    end_date: optionalDate(endDate),
                  }))
                } finally {
                  setSalaryReportLoading((prev) => ({ ...prev, current: false }))
                }
              }}
            >
              <FileSpreadsheet />
              Planilla Salarios
            </Button>
          </div>
        )}
      </div>
    </Alert>
  )
}
