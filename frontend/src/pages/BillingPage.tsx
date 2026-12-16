import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { AlertCircle, Check, Clock, FileText, Info, Receipt } from 'lucide-react'

import { useBillingHistory } from '@/api/hooks/useAuth'
import type { BillingDesignation, BillingHistoryInfo } from '@/api/types'
import { MonthsChart } from '@/components/portal/MonthsChart'
import { PaymentFormula } from '@/components/portal/PaymentFormula'
import { EmptyState } from '@/components/shared/EmptyState'
import { PageHeader } from '@/components/shared/PageHeader'
import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { RETENTION_LETTER_PATH } from '@/lib/billingInvoice'
import { portalRowNote } from '@/lib/closedDesignation'
import {
  chartBars,
  corteLabel,
  formatBs,
  formatDayMonth,
  formatPublishedDate,
  formatWeekdayDate,
  groupPublishedMonths,
  monthInProgress,
  monthWord,
  nextAction,
  paymentFormula,
  timelineNextStep,
  type PublishedMonth,
} from '@/lib/docentePortal'
import { getTodayInBolivia } from '@/lib/boliviaDates'
import { cn } from '@/lib/utils'

type TypeFilter = 'all' | 'regular' | 'practice'

const TYPE_FILTERS: Array<{ value: TypeFilter; label: string }> = [
  { value: 'all', label: 'Todas' },
  { value: 'regular', label: 'Teóricas' },
  { value: 'practice', label: 'Prácticas' },
]

interface DetailRow {
  key: string
  kind: 'regular' | 'practice'
  designation: BillingDesignation
}

const NUMERIC_HEADINGS = new Set(['Horas', 'Bruto', 'Retención', 'Ajuste', 'Neto'])

function formatAdjustment(value: number) {
  return `${value >= 0 ? '+' : '-'} ${formatBs(Math.abs(value))}`
}

function kindLabel(kind: DetailRow['kind']) {
  return kind === 'practice' ? 'Práctica' : 'Teórica'
}

function detailRows(month: PublishedMonth, filter: TypeFilter): DetailRow[] {
  const entries: Array<[DetailRow['kind'], BillingHistoryInfo | null]> = [
    ['regular', month.regular],
    ['practice', month.practice],
  ]
  return entries
    .filter(([kind]) => filter === 'all' || filter === kind)
    .flatMap(([kind, entry]) =>
      (entry?.data_status === 'available' ? entry.designations : []).map((designation, index) => ({
        key: `${kind}-${designation.source_key ?? `${designation.subject}-${designation.group}-${designation.semester}-${index}`}`,
        kind,
        designation,
      })),
    )
}

interface Totals {
  hours: number
  gross: number
  retention: number
  adjustment: number
  net: number
}

function scopeTotals(month: PublishedMonth, filter: TypeFilter): Totals | null {
  const entries = [month.regular, month.practice].filter(
    (entry): entry is BillingHistoryInfo =>
      entry !== null &&
      entry.data_status === 'available' &&
      entry.net_payment !== null &&
      (filter === 'all' || (filter === 'practice') === (entry.planilla_type === 'practice')),
  )
  if (entries.length === 0) return null
  const total = (pick: (entry: BillingHistoryInfo) => number | null) =>
    Math.round(entries.reduce((sum, entry) => sum + (pick(entry) ?? 0), 0) * 100) / 100
  const gross = total((entry) => entry.gross_payment)
  const retention = total((entry) => entry.retention_amount)
  const net = total((entry) => entry.net_payment)
  return { hours: total((entry) => entry.total_hours), gross, retention, adjustment: Math.round((net - (gross - retention)) * 100) / 100, net }
}

function excludedDays(month: PublishedMonth) {
  const seen = new Set<string>()
  return [month.regular, month.practice]
    .flatMap((entry) => entry?.excluded_days ?? [])
    .filter((day) => {
      const key = `${day.date}|${day.reason ?? ''}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .sort((a, b) => a.date.localeCompare(b.date))
}

function DesignationMobileCard({ row }: { row: DetailRow }) {
  const { designation } = row
  const periodNote = portalRowNote(designation)
  return (
    <Card render={<article />} className="p-4">
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 break-words font-medium text-foreground">{designation.subject}</p>
        <Badge variant="outline" className="shrink-0 font-mono">
          {designation.group}
        </Badge>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        {kindLabel(row.kind)} · Semestre {designation.semester} ·{' '}
        <span className="font-semibold tabular-nums text-foreground">{designation.hours}h</span>
      </p>
      {periodNote ? (
        <p className="mt-3 text-sm text-muted-foreground">{periodNote}</p>
      ) : (
        <dl className="mt-3 space-y-1.5 text-sm">
          <div className="flex justify-between gap-4">
            <dt className="text-muted-foreground">Bruto</dt>
            <dd className="text-right tabular-nums text-foreground">{formatBs(designation.gross_payment)}</dd>
          </div>
          {designation.retention_amount > 0 && (
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Retención</dt>
              <dd className="text-right tabular-nums text-destructive-foreground">- {formatBs(designation.retention_amount)}</dd>
            </div>
          )}
          {designation.has_admin_override && (
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Ajuste</dt>
              <dd className="text-right tabular-nums text-warning-foreground">{formatAdjustment(designation.admin_adjustment)}</dd>
            </div>
          )}
          <div className="flex justify-between gap-4 border-t pt-1.5">
            <dt className="font-semibold text-muted-foreground">Neto</dt>
            <dd className="text-right font-semibold tabular-nums text-foreground">{formatBs(designation.net_payment)}</dd>
          </div>
        </dl>
      )}
    </Card>
  )
}

function MobileTotals({ totals, hasAdjustments }: { totals: Totals; hasAdjustments: boolean }) {
  return (
    <Card render={<article />} data-testid="billing-mobile-totals" className="bg-muted/40 p-4">
      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Total</p>
      <dl className="mt-2 space-y-1.5 text-sm">
        <div className="flex justify-between gap-4">
          <dt className="text-muted-foreground">Horas</dt>
          <dd className="text-right font-semibold tabular-nums text-foreground">{totals.hours}h</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="text-muted-foreground">Bruto</dt>
          <dd className="text-right font-semibold tabular-nums text-foreground">{formatBs(totals.gross)}</dd>
        </div>
        {totals.retention > 0 && (
          <div className="flex justify-between gap-4">
            <dt className="text-muted-foreground">Retención</dt>
            <dd className="text-right font-semibold tabular-nums text-destructive-foreground">- {formatBs(totals.retention)}</dd>
          </div>
        )}
        {hasAdjustments && (
          <div className="flex justify-between gap-4">
            <dt className="text-muted-foreground">Ajuste</dt>
            <dd className="text-right font-semibold tabular-nums text-warning-foreground">{formatAdjustment(totals.adjustment)}</dd>
          </div>
        )}
        <div className="flex justify-between gap-4 border-t pt-1.5">
          <dt className="font-semibold text-muted-foreground">Neto</dt>
          <dd className="text-right text-lg font-semibold tabular-nums text-foreground">{formatBs(totals.net)}</dd>
        </div>
      </dl>
    </Card>
  )
}

function DetailTable({ rows, totals, hasAdjustments }: { rows: DetailRow[]; totals: Totals | null; hasAdjustments: boolean }) {
  const headings = ['Materia', 'Semestre', 'Grupo', 'Tipo', 'Horas', 'Bruto', 'Retención', ...(hasAdjustments ? ['Ajuste'] : []), 'Neto']
  return (
    <Card className="hidden gap-0 overflow-hidden sm:block">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] text-sm">
          <caption className="sr-only">Detalle del mes por materia y grupo</caption>
          <thead>
            <tr className="border-b bg-muted/40">
              {headings.map((heading) => (
                <th
                  key={heading}
                  scope="col"
                  className={cn(
                    'whitespace-nowrap px-4 py-3 text-xs font-medium uppercase tracking-wider text-muted-foreground',
                    NUMERIC_HEADINGS.has(heading) ? 'text-right' : 'text-left',
                  )}
                >
                  {heading}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ key, kind, designation: d }) => {
              const note = portalRowNote(d)
              return (
                <tr key={key} className="border-b transition-colors last:border-0 hover:bg-muted/40">
                  <td className="px-4 py-3 font-medium text-foreground">{d.subject}</td>
                  <td className="px-4 py-3 text-muted-foreground">{d.semester}</td>
                  <td className="px-4 py-3">
                    <Badge variant="outline" className="font-mono">
                      {d.group}
                    </Badge>
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">{kindLabel(kind)}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums text-foreground">{d.hours}h</td>
                  {note ? (
                    <td colSpan={hasAdjustments ? 4 : 3} className="px-4 py-3 text-right text-muted-foreground">
                      {note}
                    </td>
                  ) : (
                    <>
                      <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-foreground">{formatBs(d.gross_payment)}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-destructive-foreground">
                        {d.retention_amount > 0 ? `- ${formatBs(d.retention_amount)}` : '—'}
                      </td>
                      {hasAdjustments && (
                        <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-warning-foreground">
                          {d.has_admin_override ? formatAdjustment(d.admin_adjustment) : '—'}
                        </td>
                      )}
                      <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums text-foreground">{formatBs(d.net_payment)}</td>
                    </>
                  )}
                </tr>
              )
            })}
          </tbody>
          {totals && (
            <tfoot>
              <tr className="border-t-2 bg-muted/40">
                <td colSpan={4} className="whitespace-nowrap px-4 py-3 text-right font-semibold text-muted-foreground">
                  TOTAL
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums text-foreground">{totals.hours}h</td>
                <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums text-foreground">{formatBs(totals.gross)}</td>
                <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums text-destructive-foreground">
                  {totals.retention > 0 ? `- ${formatBs(totals.retention)}` : '—'}
                </td>
                {hasAdjustments && (
                  <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums text-warning-foreground">{formatAdjustment(totals.adjustment)}</td>
                )}
                <td className="whitespace-nowrap px-4 py-3 text-right text-lg font-semibold tabular-nums text-foreground">{formatBs(totals.net)}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </Card>
  )
}

function SubjectDetail({ month }: { month: PublishedMonth }) {
  const [filter, setFilter] = useState<TypeFilter>('all')
  const hasBoth = Boolean(month.regular && month.practice)
  const activeFilter = hasBoth ? filter : 'all'
  const rows = detailRows(month, activeFilter)
  const totals = scopeTotals(month, activeFilter)
  const hasAdjustments = month.hasAdjustment

  return (
    <section aria-labelledby="planilla-detail-heading" className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id="planilla-detail-heading" className="text-base font-semibold text-foreground">
          Detalle por materia
        </h3>
        {hasBoth && (
          <div role="group" aria-label="Filtrar por tipo" className="flex gap-1 rounded-lg bg-muted p-0.5">
            {TYPE_FILTERS.map((option) => (
              <Button
                key={option.value}
                type="button"
                size="sm"
                variant={activeFilter === option.value ? 'default' : 'ghost'}
                aria-pressed={activeFilter === option.value}
                onClick={() => setFilter(option.value)}
              >
                {option.label}
              </Button>
            ))}
          </div>
        )}
      </div>
      {/* Cards below sm so every amount stays visible, a table from sm up */}
      <div data-testid="designation-mobile-list" className="space-y-3 sm:hidden">
        {rows.length === 0 ? (
          <p className="py-4 text-center text-muted-foreground">Sin designaciones este mes</p>
        ) : (
          <>
            {rows.map((row) => (
              <DesignationMobileCard key={row.key} row={row} />
            ))}
            {totals && <MobileTotals totals={totals} hasAdjustments={hasAdjustments} />}
          </>
        )}
      </div>
      {rows.length === 0 ? (
        <Card className="hidden sm:block">
          <p className="py-8 text-center text-muted-foreground">Sin designaciones este mes</p>
        </Card>
      ) : (
        <DetailTable rows={rows} totals={totals} hasAdjustments={hasAdjustments} />
      )}
    </section>
  )
}

function Timeline({ month, isLatest }: { month: PublishedMonth; isLatest: boolean }) {
  const published = formatPublishedDate(month.publishedAt)
  const steps: Array<{ label: string; done: boolean }> = [
    ...(month.endDate ? [{ label: `Corte cerrado · ${formatDayMonth(month.endDate)}`, done: true }] : []),
    { label: published ? `Publicada · ${published}` : 'Publicada', done: true },
  ]
  const next = timelineNextStep(month, isLatest)

  return (
    <ol aria-label="Estado de la planilla" className="flex flex-col gap-2 border-t pt-4 text-sm sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-4">
      {steps.map((step, index) => (
        <li key={step.label} className="flex items-center gap-2 text-muted-foreground">
          <span aria-hidden="true" className="flex size-5 shrink-0 items-center justify-center rounded-full bg-success/15 text-success-foreground">
            <Check className="size-3" />
          </span>
          <span className="sr-only">Hecho: </span>
          {step.label}
          {index < steps.length - 1 || next ? <span aria-hidden="true" className="ml-2 hidden h-px w-6 bg-border sm:block" /> : null}
        </li>
      ))}
      {next && (
        <li className="flex items-center gap-2 font-medium text-foreground">
          <span aria-hidden="true" className="flex size-5 shrink-0 items-center justify-center rounded-full bg-warning/15 text-xs font-semibold text-warning-foreground">
            {steps.length + 1}
          </span>
          <span className="sr-only">Pendiente: </span>
          {next}
        </li>
      )}
    </ol>
  )
}

function InvoiceInstructionBand({ month }: { month: PublishedMonth }) {
  const instruction = nextAction(month)
  if (!instruction) return null
  return (
    <div className="flex flex-col gap-1 rounded-lg bg-muted/40 p-3 text-sm sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-3">
      <p className="font-semibold text-foreground">{instruction.headline}</p>
      <p className="text-muted-foreground">
        {instruction.note}
        {instruction.kind === 'retention_letter' && (
          <>
            {' '}
            <Link to={RETENTION_LETTER_PATH} className="font-semibold text-primary underline underline-offset-4">
              Generar carta de retención
            </Link>
          </>
        )}
      </p>
    </div>
  )
}

function UnavailableNotice({ entry }: { entry: BillingHistoryInfo }) {
  return (
    <Alert variant="info">
      <Receipt aria-hidden="true" />
      <AlertTitle>Facturación publicada sin detalle disponible</AlertTitle>
      <AlertDescription>
        <p>
          {entry.unavailable_reason ??
            'El detalle de esta planilla no se pudo generar. Tus datos no se modificaron. Si necesitas el monto, pide el resumen de horas o escribe a Planillas.'}
        </p>
      </AlertDescription>
      <AlertAction>
        <Button variant="outline" size="sm" render={<Link to="/portal/requests" />}>
          Pedir resumen
        </Button>
      </AlertAction>
    </Alert>
  )
}

function MonthContent({ month, months }: { month: PublishedMonth; months: PublishedMonth[] }) {
  const formula = paymentFormula(month)
  const days = excludedDays(month)
  const monthLabel = `${monthWord(month.month)} ${month.year}`
  const unavailable = [month.regular, month.practice].filter(
    (entry): entry is BillingHistoryInfo => entry !== null && entry.data_status !== 'available',
  )

  if (!formula) {
    return (
      <div className="space-y-3">
        {unavailable.map((entry) => (
          <UnavailableNotice key={entry.planilla_type ?? 'regular'} entry={entry} />
        ))}
      </div>
    )
  }

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card className="gap-5 p-4 sm:p-6 lg:col-span-3" render={<section aria-labelledby="planilla-formula-heading" />}>
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h3 id="planilla-formula-heading" className="text-base font-semibold text-foreground">
            Cómo se calcula tu pago
          </h3>
          <span className="text-sm text-muted-foreground">Paso a paso, con los valores de este mes</span>
        </div>
        <PaymentFormula formula={formula} monthLabel={monthLabel} />
        <InvoiceInstructionBand month={month} />
        <Timeline month={month} isLatest={month.key === months[0]?.key} />
        {unavailable.map((entry) => (
          <UnavailableNotice key={entry.planilla_type ?? 'regular'} entry={entry} />
        ))}
      </Card>

      <div className="min-w-0 lg:col-span-3">
        <SubjectDetail key={month.key} month={month} />
      </div>

      <div className="grid min-w-0 items-start gap-4 md:grid-cols-2 lg:col-span-3 lg:grid-cols-3">
        <Card render={<section aria-labelledby="planilla-chart-heading" />}>
          <div className="flex items-center justify-between gap-2 px-4 pt-4">
            <h3 id="planilla-chart-heading" className="text-base font-semibold text-foreground">
              Últimos meses
            </h3>
            <Button variant="ghost" size="sm" render={<Link to="/portal/history" />}>
              Histórico
            </Button>
          </div>
          <CardContent className="space-y-2 p-4">
            <MonthsChart bars={chartBars(months, month.key)} />
            <p className="text-xs text-muted-foreground">Neto en Bs. Incluye teóricas y prácticas de cada mes.</p>
          </CardContent>
        </Card>

        {days.length > 0 && (
          <Card render={<section aria-labelledby="planilla-days-heading" />}>
            <div className="px-4 pt-4">
              <h3 id="planilla-days-heading" className="text-base font-semibold text-foreground">
                Días sin clases del corte
              </h3>
            </div>
            <CardContent className="p-4">
              <ul className="divide-y text-sm">
                {days.map((day) => (
                  <li key={`${day.date}-${day.reason ?? ''}`} className="flex flex-wrap justify-between gap-x-3 py-2">
                    <span className="font-medium tabular-nums text-foreground">{formatWeekdayDate(day.date)}</span>
                    {day.reason && <span className="text-muted-foreground">{day.reason}</span>}
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        )}

        <Alert variant="info">
          <Info aria-hidden="true" />
          <AlertTitle>¿Algo no cuadra?</AlertTitle>
          <AlertDescription>
            <p>Pide el resumen de horas o escribe a Planillas; la respuesta queda en UPDS Cobija.</p>
            <p className="flex flex-wrap gap-x-4 gap-y-1">
              <Link to="/portal/requests" className="font-semibold text-primary underline underline-offset-4">
                Ir a Solicitudes
              </Link>
              <Link to="/portal/chat" className="font-semibold text-primary underline underline-offset-4">
                Escribir en Mensajes
              </Link>
            </p>
          </AlertDescription>
        </Alert>

        {month.hasAdjustment && (
          <Alert variant="warning">
            <AlertCircle aria-hidden="true" />
            <AlertTitle>Pago ajustado por administración</AlertTitle>
            <AlertDescription>
              <p>
                El ajuste administrativo de <strong className="tabular-nums">{formatBs(formula.adjustment)}</strong> deja un total a
                cobrar de <strong className="tabular-nums">{formatBs(formula.net)}</strong>. Para más información contacta al área de
                planillas.
              </p>
            </AlertDescription>
          </Alert>
        )}
      </div>
    </div>
  )
}

function BillingSkeleton() {
  return (
    <div role="status" aria-busy="true" className="space-y-4">
      <span className="sr-only">Cargando la planilla</span>
      <Card className="space-y-4 p-4 sm:p-6">
        <Skeleton className="h-4 w-48" />
        <div className="flex gap-2">
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-20 flex-1 rounded-lg" />
          ))}
        </div>
      </Card>
      <Skeleton className="h-64 w-full rounded-2xl" />
    </div>
  )
}

export function BillingPage() {
  const { data: history, isLoading, error, refetch, isFetching } = useBillingHistory()
  const [params, setParams] = useSearchParams()
  const months = useMemo(() => groupPublishedMonths(history ?? []), [history])

  if (isLoading) {
    return (
      <div className="max-w-6xl">
        <PageHeader title="Planilla del mes" description="Lo que te corresponde cobrar y cómo se calcula." />
        <BillingSkeleton />
      </div>
    )
  }

  if (error || !history) {
    const httpStatus = (error as { response?: { status?: number } } | null)?.response?.status
    return (
      <div className="max-w-6xl">
        <PageHeader title="Planilla del mes" description="Lo que te corresponde cobrar y cómo se calcula." />
        <Alert variant="error">
          <AlertCircle aria-hidden="true" />
          <AlertTitle>
            {httpStatus === 400 ? 'Tu cuenta no está vinculada a un docente' : 'No hay información de facturación disponible'}
          </AlertTitle>
          <AlertDescription>
            <p>
              {httpStatus === 400
                ? 'Contacta al administrador para que vincule tu cuenta con tu registro de docente.'
                : 'No pudimos cargar tu planilla. Tus datos no se modificaron.'}
            </p>
          </AlertDescription>
          {httpStatus !== 400 && (
            <AlertAction>
              <Button variant="outline" size="sm" loading={isFetching} onClick={() => void refetch()}>
                Reintentar
              </Button>
            </AlertAction>
          )}
        </Alert>
      </div>
    )
  }

  if (months.length === 0) {
    const progress = monthInProgress(getTodayInBolivia(), months, false)
    return (
      <div className="max-w-6xl">
        <PageHeader title="Planilla del mes" description="Lo que te corresponde cobrar y cómo se calcula." />
        <Card>
          <EmptyState
            illustration="empty-document"
            icon={Clock}
            title="Facturación aún no publicada"
            description="Administración todavía no publicó los montos. Te avisamos por notificación cuando estén disponibles."
          />
          <p className="border-t px-4 py-3 text-center text-sm text-muted-foreground">{progress.label}</p>
        </Card>
      </div>
    )
  }

  const requested = params.get('mes')
  const month = months.find((entry) => entry.key === requested) ?? months[0]
  const published = formatPublishedDate(month.publishedAt)
  const corte = corteLabel(month.startDate, month.endDate)
  const action = nextAction(month)
  const types = [month.regular && 'Teóricas', month.practice && (month.regular ? 'prácticas' : 'Prácticas')]
    .filter(Boolean)
    .join(' y ')
  const description = [
    corte ? `Corte del ${corte}` : null,
    published ? `publicada el ${published}` : null,
    types,
  ]
    .filter(Boolean)
    .join(' · ')

  const options = months.map((entry) => ({ value: entry.key, label: `${entry.monthName} ${entry.year}` }))

  return (
    <div className="max-w-6xl">
      <PageHeader
        title={`Planilla de ${monthWord(month.month)} ${month.year}`}
        description={description}
        actions={
          <>
            {options.length > 1 && (
              <Select
                value={month.key}
                items={options}
                onValueChange={(value) => setParams(value && value !== months[0].key ? { mes: value } : {}, { replace: true })}
              >
                <SelectTrigger aria-label="Mes de la planilla" className="min-w-44">
                  <SelectValue />
                </SelectTrigger>
                <SelectPopup>
                  {options.map(({ value, label }) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            )}
            <Button variant="outline" render={<Link to="/portal/requests" />}>
              <FileText aria-hidden="true" />
              Pedir resumen de horas
            </Button>
            {action?.kind === 'retention_letter' && (
              <Button render={<Link to={RETENTION_LETTER_PATH} />}>
                <FileText aria-hidden="true" />
                Generar carta de retención
              </Button>
            )}
          </>
        }
      />
      <MonthContent month={month} months={months} />
    </div>
  )
}
