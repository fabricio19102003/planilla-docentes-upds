import { AlertCircle, BookOpen, Calculator, FileSpreadsheet, Receipt, Search, Users, Wallet } from 'lucide-react'
import { EmptyState } from '@/components/shared/EmptyState'
import { StatCard } from '@/components/shared/StatCard'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardDescription, CardHeader, CardPanel, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsList, TabsTab } from '@/components/ui/tabs'
import type { DiscountMode } from '@/lib/planillaGenerationGuard'
import { planillaTotals } from '@/lib/planillaTotals'
import { cn } from '@/lib/utils'

import { BillingDeliveryPanel } from './BillingDeliveryPanel'
import { DesignationsTable } from './DesignationsTable'
import { TeacherTotalsTable } from './TeacherTotalsTable'
import { MONTH_NAMES } from './planilla-constants'
import type { PlanillaDetail, PlanillaDetailQuery, TeacherTotal } from './planilla-types'
import type { BillingDelivery } from './useBillingDelivery'
import type { PaymentOverrides } from './usePaymentOverrides'

interface PlanillaDetailCardProps {
  month: number
  year: number
  detail: PlanillaDetail | undefined
  detailLoading: boolean
  detailError: boolean
  detailQuery: PlanillaDetailQuery
  effectiveDiscountMode: DiscountMode | null
  detailTab: 'designations' | 'teachers'
  setDetailTab: (tab: 'designations' | 'teachers') => void
  searchTerm: string
  setSearchTerm: (value: string) => void
  visibleTeacherTotals: TeacherTotal[]
  allVisibleTeachersSelected: boolean
  isBillingPublished: boolean
  billing: BillingDelivery
  overrides: PaymentOverrides
  /** The planilla action bar is shown over this card. */
  actionBarVisible?: boolean
}

const formatBs = (value: number) => `Bs ${value.toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export function PlanillaDetailCard({ month, year, detail, detailLoading, detailError, detailQuery, effectiveDiscountMode, detailTab, setDetailTab, searchTerm, setSearchTerm, visibleTeacherTotals, allVisibleTeachersSelected, isBillingPublished, billing, overrides, actionBarVisible }: PlanillaDetailCardProps) {
  const totals = planillaTotals(detail?.total_payment ?? 0, detail?.teacher_totals ?? [])
  // The previous detail stays on screen while a new read of the same period loads.
  const refreshing = Boolean(detail) && (detailQuery.isFetching || detailQuery.isDebouncing)
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Detalle por Docente</CardTitle>
        <CardDescription>
          {detailError ? 'No se pudo cargar' : detail ? `${detail.total_teachers} docentes` : effectiveDiscountMode === null ? 'Sin vista previa' : 'Cargando...'} · {MONTH_NAMES[month]} {year}
          {refreshing && <span role="status" className="ml-2 text-muted-foreground">· Actualizando…</span>}
        </CardDescription>
      </CardHeader>

      <CardPanel className="space-y-4">
        {detailLoading ? (
          <div className="space-y-4" role="status" aria-label="Cargando detalle">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {[0, 1, 2].map((n) => <Skeleton key={n} className="h-20 rounded-2xl" />)}
            </div>
            <Skeleton className="h-40 w-full rounded-xl" />
          </div>
        ) : detailError ? (
          <Alert variant="error">
            <AlertCircle />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <AlertDescription>No se pudo cargar el detalle de la planilla.</AlertDescription>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void detailQuery.refetch()}
                disabled={detailQuery.isFetching}
                loading={detailQuery.isFetching}
              >
                Reintentar
              </Button>
            </div>
          </Alert>
        ) : detail ? (
          <div className={cn('space-y-4 transition-opacity', refreshing && 'opacity-60')} aria-busy={refreshing}>
            {/* Summary stats */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <StatCard icon={Users} title="Docentes" value={detail.total_teachers} />
              <StatCard icon={BookOpen} title="Designaciones" value={detail.total_designations} tone="info" />
              <StatCard icon={Wallet} title="Total neto a pagar (después de retención)" value={formatBs(totals.net)} tone="success" />
              <StatCard icon={Receipt} title="Total bruto (antes de retención)" value={formatBs(totals.gross)} tone="neutral" />
              <StatCard icon={Receipt} title="Retención 13%" value={formatBs(totals.retention)} tone="warning" />
            </div>

            {/* Tabs + Search row */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Tabs value={detailTab} onValueChange={(value) => setDetailTab(value as 'designations' | 'teachers')}>
                <TabsList>
                  <TabsTab value="teachers">Por Docente</TabsTab>
                  <TabsTab value="designations">Por Designación</TabsTab>
                </TabsList>
              </Tabs>

              <div className="relative min-w-[200px] max-w-sm flex-1">
                <Search aria-hidden="true" size={16} className="pointer-events-none absolute left-3 top-1/2 z-10 -translate-y-1/2 text-muted-foreground" />
                <Input
                  type="search"
                  aria-label="Buscar docente por nombre o CI"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Buscar docente por nombre o CI..."
                  inputClassName="pl-9"
                />
              </div>
            </div>

            {/* Tab: Por Docente */}
            {detailTab === 'teachers' && (
              <div className="space-y-3">
                <BillingDeliveryPanel billing={billing} isBillingPublished={isBillingPublished} month={month} year={year} />

                <TeacherTotalsTable
                  detail={detail}
                  visibleTeacherTotals={visibleTeacherTotals}
                  allVisibleTeachersSelected={allVisibleTeachersSelected}
                  searchTerm={searchTerm}
                  isBillingPublished={isBillingPublished}
                  billing={billing}
                  overrides={overrides}
                  actionBarVisible={actionBarVisible}
                />
              </div>
            )}

            {/* Tab: Por Designación */}
            {detailTab === 'designations' && (
              <DesignationsTable detail={detail} searchTerm={searchTerm} />
            )}

            {/* The figures above are the previous read while a new one loads: a note that follows the scroll (the header one is
                far away at the foot of a long table). The header note stays the one assistive technology announces. */}
            {refreshing && (
              <div aria-hidden className="pointer-events-none sticky bottom-4 z-20 flex justify-center">
                <span className="rounded-full border bg-card px-3 py-1 text-xs font-medium text-foreground shadow-md">Actualizando…</span>
              </div>
            )}
          </div>
        ) : effectiveDiscountMode === null ? (
          <EmptyState
            icon={Calculator}
            title="Elegí el modo de cálculo para ver la vista previa."
          />
        ) : (
          <EmptyState illustration="empty-document"
            icon={FileSpreadsheet}
            title={`No hay datos para ${MONTH_NAMES[month]} ${year}.`}
            description="Generá la planilla para ver el detalle."
          />
        )}
      </CardPanel>
    </Card>
  )
}
