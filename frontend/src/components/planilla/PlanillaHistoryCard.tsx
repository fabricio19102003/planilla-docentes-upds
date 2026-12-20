import { Calendar, Download, FileSpreadsheet, History } from 'lucide-react'
import type { Dispatch, SetStateAction } from 'react'
import { downloadPlanilla, downloadSalaryReport } from '@/api/hooks/usePlanilla'
import { EmptyState } from '@/components/shared/EmptyState'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { TableCard } from '@/components/shared/TableCard'
import { Button } from '@/components/ui/button'
import { Card, CardDescription, CardHeader, CardPanel, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatDateInBolivia as formatDate, formatShortDateInBolivia as formatShortDate } from '@/lib/boliviaDates'
import { formatHours } from '@/lib/displayFormat'
import { getHistoricalPaymentState } from '@/lib/planillaHistory'
import { runDownload } from '@/lib/runDownload'

import { MONTH_NAMES } from './planilla-constants'
import type { PlanillaHistoryItem } from './planilla-types'

interface PlanillaHistoryCardProps {
  history: PlanillaHistoryItem[] | undefined
  historyLoading: boolean
  restoreFromHistory: (item: PlanillaHistoryItem) => void
  salaryReportLoading: Record<string, boolean>
  setSalaryReportLoading: Dispatch<SetStateAction<Record<string, boolean>>>
}

export function PlanillaHistoryCard({ history, historyLoading, restoreFromHistory, salaryReportLoading, setSalaryReportLoading }: PlanillaHistoryCardProps) {
  return (
    <>
      {historyLoading ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Historial de Planillas</CardTitle>
            <CardDescription>Cargando...</CardDescription>
          </CardHeader>
          <CardPanel className="space-y-2" role="status" aria-label="Cargando historial">
            {[0, 1, 2, 3].map((n) => <Skeleton key={n} className="h-8 w-full" />)}
          </CardPanel>
        </Card>
      ) : !history || history.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Historial de Planillas</CardTitle>
            <CardDescription>0 planilla(s) generada(s)</CardDescription>
          </CardHeader>
          <EmptyState illustration="empty-document" icon={History} title="No hay planillas generadas aún" />
        </Card>
      ) : (
        <TableCard
          title="Historial de Planillas"
          description={`${history.length} planilla(s) generada(s)`}
        >
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>Período</TableHead>
              <TableHead>Corte</TableHead>
              <TableHead>Generada el</TableHead>
              <TableHead className="text-right">Docentes</TableHead>
              <TableHead className="text-right">Horas</TableHead>
              <TableHead className="text-right">Total (Bs)</TableHead>
              <TableHead>Estado</TableHead>
              <TableHead>Descarga</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {history.map((item) => {
              const paymentState = getHistoricalPaymentState(item)
              const itemStatus = item.status?.toLowerCase()
              return (
                <TableRow
                  key={item.id}
                  className="cursor-pointer"
                  tabIndex={0}
                  onClick={() => restoreFromHistory(item)}
                  onKeyDown={(e) => {
                    if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault()
                      restoreFromHistory(item)
                    }
                  }}
                >
                  <TableCell>
                    <span className="inline-flex items-center gap-2 font-medium text-foreground">
                      <Calendar className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                      {MONTH_NAMES[item.month]} {item.year}
                    </span>
                  </TableCell>
                  <TableCell className="tabular-nums text-muted-foreground">
                    {item.start_date && item.end_date
                      ? `${formatShortDate(item.start_date)} — ${formatShortDate(item.end_date)}`
                      : '—'}
                  </TableCell>
                  <TableCell className="tabular-nums text-muted-foreground">{formatDate(item.generated_at)}</TableCell>
                  <TableCell className="text-right tabular-nums">{item.total_teachers}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatHours(item.total_hours)}</TableCell>
                  <TableCell className="text-right font-semibold tabular-nums text-foreground">{paymentState.display}</TableCell>
                  <TableCell>
                    <StatusBadge tone={itemStatus === 'approved' ? 'success' : itemStatus === 'rejected' ? 'destructive' : 'warning'}>
                      {itemStatus === 'approved' ? 'Aprobada' : itemStatus === 'rejected' ? 'Rechazada' : 'Pend. Aprobación'}
                    </StatusBadge>
                  </TableCell>
                  <TableCell>
                    {paymentState.snapshotAvailable && item.file_path ? (
                      <div className="flex items-center gap-1.5">
                        <Button
                          variant="outline"
                          size="sm"
                          loading={salaryReportLoading[`excel-${item.id}`]}
                          disabled={salaryReportLoading[`excel-${item.id}`]}
                          onClick={async (e) => {
                            e.stopPropagation()
                            const key = `excel-${item.id}`
                            setSalaryReportLoading((prev) => ({ ...prev, [key]: true }))
                            try {
                              await runDownload(() => downloadPlanilla(item.id, `planilla_${MONTH_NAMES[item.month]}_${item.year}.xlsx`))
                            } finally {
                              setSalaryReportLoading((prev) => ({ ...prev, [key]: false }))
                            }
                          }}
                        >
                          <Download />
                          Excel
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          loading={salaryReportLoading[`row-${item.id}`]}
                          disabled={salaryReportLoading[`row-${item.id}`]}
                          onClick={async (e) => {
                            e.stopPropagation()
                            const key = `row-${item.id}`
                            setSalaryReportLoading((prev) => ({ ...prev, [key]: true }))
                            try {
                              await runDownload(() => downloadSalaryReport({
                                month: item.month,
                                year: item.year,
                                discount_mode: item.discount_mode,
                              }))
                            } finally {
                              setSalaryReportLoading((prev) => ({ ...prev, [key]: false }))
                            }
                          }}
                        >
                          <FileSpreadsheet />
                          Salarios
                        </Button>
                      </div>
                    ) : (
                      <span className="text-xs text-muted-foreground">No disponible</span>
                    )}
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </TableCard>
      )}
    </>
  )
}
