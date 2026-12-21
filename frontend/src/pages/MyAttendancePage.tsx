import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { AlertCircle, Clock, Info, RotateCw, TriangleAlert } from 'lucide-react'

import { useMyAttendance } from '@/api/hooks/useMyAttendance'
import { EmptyState } from '@/components/shared/EmptyState'
import { PageHeader } from '@/components/shared/PageHeader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import {
  NO_ATTENDANCE_MESSAGE,
  PAID_IN_FULL_NOTICE,
  PROVISIONAL_NOTICE,
  UNREGISTERED_DISCOUNTED_EXPLANATION,
  UNREGISTERED_EXPLANATION,
  attendanceMonthLabel,
  attendanceSections,
  attendanceStatusLabel,
  corteLabel,
  formatWeekdayDate,
  practiceSummaryItems,
  showProvisionalNotice,
  theorySummaryItems,
  type AttendanceView,
  type PracticeRow,
  type SummaryItem,
  type TheoryRow,
} from '@/lib/docentePortal'

function Summary({ items }: { items: SummaryItem[] }) {
  return (
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
      {items.map((item) => (
        <div key={item.label} className="rounded-lg bg-muted/50 px-3 py-2">
          <dt className="text-xs text-muted-foreground">{item.label}</dt>
          <dd className="text-base font-semibold tabular-nums text-foreground">{item.value}</dd>
        </div>
      ))}
    </dl>
  )
}

function StatusCell({ status, lateMinutes, discounted = false }: { status: string; lateMinutes: number; discounted?: boolean }) {
  const { label, tone } = attendanceStatusLabel(status, lateMinutes, discounted)
  return <StatusBadge tone={tone}>{label}</StatusBadge>
}

function TheoryRecords({ rows }: { rows: TheoryRow[] }) {
  return (
    <>
      <ul data-testid="attendance-theory-cards" className="space-y-3 sm:hidden">
        {rows.map((row) => (
          <Card key={row.key} render={<li />} className="p-4">
            <div className="flex items-start justify-between gap-3">
              <p className="min-w-0 break-words font-medium text-foreground">{row.subject}</p>
              <Badge variant="outline" className="shrink-0 font-mono">
                {row.group}
              </Badge>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {formatWeekdayDate(row.date)} · {row.scheduled}
            </p>
            <div className="mt-3">
              <StatusCell status={row.status} lateMinutes={row.lateMinutes} />
            </div>
            <dl className="mt-3 space-y-1.5 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Entrada</dt>
                <dd className="tabular-nums text-foreground">{row.entry ?? '—'}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Salida</dt>
                <dd className="tabular-nums text-foreground">{row.exit ?? '—'}</dd>
              </div>
              <div className="flex justify-between gap-4 border-t pt-1.5">
                <dt className="font-semibold text-muted-foreground">Horas pagadas</dt>
                <dd className="font-semibold tabular-nums text-foreground">{row.hours} h</dd>
              </div>
            </dl>
          </Card>
        ))}
      </ul>
      <Card className="hidden gap-0 overflow-hidden sm:block">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <caption className="sr-only">Clases teóricas del corte con su entrada, salida y estado</caption>
            <thead>
              <tr className="border-b bg-muted/40">
                {['Fecha', 'Horario', 'Materia', 'Entrada', 'Salida', 'Estado', 'Horas'].map((heading) => (
                  <th
                    key={heading}
                    scope="col"
                    className="whitespace-nowrap px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-muted-foreground"
                  >
                    {heading}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key} className="border-b last:border-0 hover:bg-muted/40">
                  <td className="whitespace-nowrap px-4 py-3 tabular-nums text-foreground">{formatWeekdayDate(row.date)}</td>
                  <td className="whitespace-nowrap px-4 py-3 tabular-nums text-muted-foreground">{row.scheduled}</td>
                  <td className="px-4 py-3 font-medium text-foreground">
                    {row.subject}{' '}
                    <Badge variant="outline" className="ml-1 font-mono">
                      {row.group}
                    </Badge>
                  </td>
                  <td className="px-4 py-3 tabular-nums text-foreground">{row.entry ?? '—'}</td>
                  <td className="px-4 py-3 tabular-nums text-foreground">{row.exit ?? '—'}</td>
                  <td className="px-4 py-3">
                    <StatusCell status={row.status} lateMinutes={row.lateMinutes} />
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 font-semibold tabular-nums text-foreground">{row.hours} h</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  )
}

function PracticeRecords({ rows, discounted }: { rows: PracticeRow[]; discounted: boolean }) {
  return (
    <>
      <ul data-testid="attendance-practice-cards" className="space-y-3 sm:hidden">
        {rows.map((row) => (
          <Card key={row.key} render={<li />} className="p-4">
            <div className="flex items-start justify-between gap-3">
              <p className="min-w-0 break-words font-medium text-foreground">{row.subject}</p>
              <Badge variant="outline" className="shrink-0 font-mono">
                {row.group}
              </Badge>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {formatWeekdayDate(row.date)} · {row.scheduled}
            </p>
            <div className="mt-3 flex items-center justify-between gap-3">
              <StatusCell status={row.status} lateMinutes={0} discounted={discounted} />
              <span className="text-sm font-semibold tabular-nums text-foreground">{row.hours} h</span>
            </div>
          </Card>
        ))}
      </ul>
      <Card className="hidden gap-0 overflow-hidden sm:block">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <caption className="sr-only">Clases prácticas del corte con su estado</caption>
            <thead>
              <tr className="border-b bg-muted/40">
                {['Fecha', 'Horario', 'Materia', 'Estado', 'Horas'].map((heading) => (
                  <th
                    key={heading}
                    scope="col"
                    className="whitespace-nowrap px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-muted-foreground"
                  >
                    {heading}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key} className="border-b last:border-0 hover:bg-muted/40">
                  <td className="whitespace-nowrap px-4 py-3 tabular-nums text-foreground">{formatWeekdayDate(row.date)}</td>
                  <td className="whitespace-nowrap px-4 py-3 tabular-nums text-muted-foreground">{row.scheduled}</td>
                  <td className="px-4 py-3 font-medium text-foreground">
                    {row.subject}{' '}
                    <Badge variant="outline" className="ml-1 font-mono">
                      {row.group}
                    </Badge>
                  </td>
                  <td className="px-4 py-3">
                    <StatusCell status={row.status} lateMinutes={0} discounted={discounted} />
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 font-semibold tabular-nums text-foreground">{row.hours} h</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  )
}

function AttendanceBody({ view }: { view: AttendanceView }) {
  const sections = attendanceSections(view)

  if (sections.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={Clock}
          title={NO_ATTENDANCE_MESSAGE}
          description="Aparecerá aquí cuando administración registre tus clases de este mes."
          className="py-8 md:py-8"
        />
      </Card>
    )
  }

  return (
    <div className="space-y-8">
      {sections.includes('theory') && (
        <section aria-labelledby="attendance-theory-heading" className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <h3 id="attendance-theory-heading" className="text-base font-semibold text-foreground">
              Clases teóricas
            </h3>
            {view.theory.provisional && <StatusBadge tone="warning">Provisional</StatusBadge>}
          </div>
          <Summary items={theorySummaryItems(view.theory.summary)} />
          <TheoryRecords rows={view.theory.records} />
        </section>
      )}

      {sections.includes('practice') && (
        <section aria-labelledby="attendance-practice-heading" className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <h3 id="attendance-practice-heading" className="text-base font-semibold text-foreground">
              Clases prácticas
            </h3>
            {view.practice.provisional && <StatusBadge tone="warning">Provisional</StatusBadge>}
          </div>
          {view.practice.paidWithoutAttendanceDiscount && (
            <Alert variant="info">
              <Info aria-hidden="true" />
              <AlertTitle>{PAID_IN_FULL_NOTICE}</AlertTitle>
              <AlertDescription>
                <p>Las horas pagadas son las de la planilla publicada, aunque alguna clase figure sin registrar.</p>
              </AlertDescription>
            </Alert>
          )}
          <Summary items={practiceSummaryItems(view.practice.summary, view.practice.provisional, view.practice.unregisteredDiscounted)} />
          {view.practice.summary.unregistered > 0 && (
            <p className="text-sm text-muted-foreground">
              {view.practice.unregisteredDiscounted ? UNREGISTERED_DISCOUNTED_EXPLANATION : UNREGISTERED_EXPLANATION}
            </p>
          )}
          <PracticeRecords rows={view.practice.records} discounted={view.practice.unregisteredDiscounted} />
        </section>
      )}
    </div>
  )
}

function AttendanceSkeleton() {
  return (
    <div role="status" aria-busy="true" className="space-y-4">
      <span className="sr-only">Cargando tu asistencia</span>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <Skeleton key={i} className="h-14 rounded-lg" />
        ))}
      </div>
      <Skeleton className="h-64 w-full rounded-2xl" />
    </div>
  )
}

export function MyAttendancePage() {
  const [selection, setSelection] = useState<{ month: number; year: number } | null>(null)
  const { data: view, isLoading, error, refetch, isFetching } = useMyAttendance(selection)

  const header = (actions?: ReactNode, description?: string) => (
    <PageHeader
      title="Mi asistencia"
      description={description ?? 'Tus clases teóricas y prácticas del corte, y las horas que se pagan.'}
      actions={actions}
    />
  )

  if (isLoading) {
    return (
      <div className="max-w-6xl">
        {header()}
        <AttendanceSkeleton />
      </div>
    )
  }

  if (error || !view) {
    const httpStatus = (error as { response?: { status?: number } } | null)?.response?.status
    return (
      <div className="max-w-6xl">
        {header()}
        <Alert variant="error">
          <AlertCircle aria-hidden="true" />
          <AlertTitle>
            {httpStatus === 400 ? 'Tu cuenta no está vinculada a un docente' : 'No pudimos cargar tu asistencia'}
          </AlertTitle>
          <AlertDescription>
            <p>
              {httpStatus === 400
                ? 'Contacta al administrador para que vincule tu cuenta con tu registro de docente.'
                : 'Tus datos no se modificaron. Inténtalo de nuevo en unos segundos.'}
            </p>
          </AlertDescription>
          {httpStatus !== 400 && (
            <AlertAction>
              <Button variant="outline" size="sm" loading={isFetching} onClick={() => void refetch()}>
                <RotateCw aria-hidden="true" />
                Reintentar
              </Button>
            </AlertAction>
          )}
        </Alert>
      </div>
    )
  }

  const currentValue = `${view.year}-${String(view.month).padStart(2, '0')}`
  const options = view.months.some((option) => option.value === currentValue)
    ? view.months
    : [{ value: currentValue, month: view.month, year: view.year, label: attendanceMonthLabel(view.month, view.year, view.provisional), provisional: view.provisional, isCurrent: false }, ...view.months]
  const corte = view.corte ? corteLabel(view.corte.start, view.corte.end) : null

  const selector = (
    <Select
      value={currentValue}
      items={options}
      onValueChange={(value) => {
        const option = options.find((entry) => entry.value === value)
        if (option) setSelection({ month: option.month, year: option.year })
      }}
    >
      <SelectTrigger aria-label="Mes de la asistencia" className="min-w-56">
        <SelectValue />
      </SelectTrigger>
      <SelectPopup>
        {options.map(({ value, label, isCurrent }) => (
          <SelectItem key={value} value={value}>
            {label}
            {isCurrent && <span className="ml-2 text-xs text-muted-foreground">Mes actual</span>}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  )

  return (
    <div className="max-w-6xl">
      {header(selector, corte ? `Corte del ${corte} · teóricas y prácticas` : undefined)}
      <div className="space-y-4">
        {showProvisionalNotice(view) && (
          <Alert variant="warning">
            <TriangleAlert aria-hidden="true" />
            <AlertTitle>{PROVISIONAL_NOTICE}</AlertTitle>
            <AlertDescription>
              <p>La planilla de este mes todavía no está publicada, así que las asistencias y las horas pueden variar.</p>
            </AlertDescription>
          </Alert>
        )}
        <div className={isFetching ? 'opacity-60 transition-opacity' : undefined} aria-busy={isFetching}>
          <AttendanceBody view={view} />
        </div>
        <Alert variant="info">
          <Info aria-hidden="true" />
          <AlertTitle>¿Algo no coincide con lo que dictaste?</AlertTitle>
          <AlertDescription>
            <p>
              Pide el detalle de tu asistencia en{' '}
              <Link to="/portal/requests" className="font-semibold text-primary underline underline-offset-4">
                Solicitudes
              </Link>
              ; la respuesta queda en UPDS Cobija.
            </p>
          </AlertDescription>
        </Alert>
      </div>
    </div>
  )
}
