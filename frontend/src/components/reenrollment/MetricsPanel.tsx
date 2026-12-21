import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'

import { useWindowMetrics } from '@/api/hooks/useReenrollment'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { ChevronDown } from 'lucide-react'

import { Card } from '@/components/ui/card'
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { StaffLeaderboard } from '@/components/reenrollment/StaffLeaderboard'
import { seriesColor } from '@/lib/chartPalette'
import { completedChartData, metricTiles, paymentChartData } from '@/lib/reenrollmentBoard'
import { apiErrorMessage } from '@/lib/userCredentials'

// Charts read the theme tokens through CSS variables, so they follow the light/dark theme.
const TOOLTIP_PROPS = {
  contentStyle: { borderRadius: 12, border: '1px solid var(--border)', background: 'var(--popover)', boxShadow: '0 8px 30px rgb(0 0 0 / 0.08)' },
  labelStyle: { color: 'var(--foreground)', fontWeight: 600 },
  itemStyle: { color: 'var(--muted-foreground)', fontWeight: 500 },
  cursor: { fill: 'var(--muted)' },
}
const AXIS_TICK = { fontSize: 11, fill: 'var(--muted-foreground)' }
// The two long labels read as «Sin asignar» and «Mediana» (and the toggle as «Ver gráficos») until the bar is wide enough for the
// full ones: measured with five-digit counters the full labels need a bar of about 1210 px of content, so the switch is a
// container query at 1260 px (a viewport of roughly 1590 px next to the sidebar), not a viewport guess. The full label stays for
// screen readers and the tooltip.
const SHORT_LABELS: Record<string, string> = { 'sin-asignar': 'Sin asignar', mediana: 'Mediana' }

// «label: value» always, with the full label even where the visible one is short or cut; the hint of a chip follows the value.
const tileTitle = ({ label, value, hint }: ReturnType<typeof metricTiles>[number]) => `${label}: ${value}${hint ? ` — ${hint}` : ''}`

function ChartBox({ title, empty, children }: { title: string; empty: boolean; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border p-3">
      <h3 className="mb-2 text-sm font-semibold text-foreground">{title}</h3>
      {empty ? <p className="py-10 text-center text-sm text-muted-foreground">Sin datos todavía.</p> : children}
    </div>
  )
}

/** Totals, payment, load and timing of the selected window's requests. */
export function MetricsPanel({ windowId, className }: { windowId: number; className?: string }) {
  const query = useWindowMetrics(windowId)
  if (query.isError) return <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(query.error, 'No se pudieron cargar las métricas.')}</AlertTitle></Alert>
  const metrics = query.data
  if (!metrics) return <Skeleton className="h-11 w-full rounded-lg" aria-label="Cargando métricas" />

  const completed = completedChartData(metrics)
  const payment = paymentChartData(metrics)
  return (
    <Card className={className}>
      <Collapsible>
        {/* One line of chips: the six indicators stay visible without taking the height of the list. From `lg` the row never
            wraps, whatever the counters are: the chips shrink (the label gives way with an ellipsis, the value never does),
            the long labels stay short until the bar really fits the full ones (container query), with the full one kept for
            screen readers and the tooltip, and the toggle keeps its place at the end. Below `lg` the chips wrap, so a phone shows every counter without scrolling sideways. */}
        <div className="@container flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 px-3 py-2 lg:flex-nowrap lg:py-0.5">
          <h3 className="sr-only">Cómo va la rematrícula de {metrics.term_code}</h3>
          <dl className="flex min-w-0 flex-wrap items-center gap-1 lg:flex-1 lg:flex-nowrap" aria-label={`Indicadores de ${metrics.term_code}: ${metrics.total} solicitud(es) en el período`}>
            {metricTiles(metrics).map((tile) => (
              <div key={tile.key} className="inline-flex min-w-0 items-baseline gap-1.5 whitespace-nowrap rounded-md border px-1.5 py-px lg:shrink" title={tileTitle(tile)}>
                <dt className="min-w-0 truncate text-xs text-muted-foreground">
                  {SHORT_LABELS[tile.key] ? (
                    <>
                      <span aria-hidden className="@min-[1260px]:hidden">{SHORT_LABELS[tile.key]}</span>
                      <span className="sr-only @min-[1260px]:not-sr-only @min-[1260px]:whitespace-nowrap">{tile.label}</span>
                    </>
                  ) : tile.label}
                </dt>
                <dd className="shrink-0 text-sm font-semibold tabular-nums leading-tight text-foreground">{tile.value}</dd>
              </div>
            ))}
          </dl>
          <CollapsibleTrigger className="group/metrics inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 text-sm font-medium text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-info/40">
            <ChevronDown aria-hidden className="size-4 transition-transform duration-200 motion-reduce:transition-none group-data-[panel-open]/metrics:rotate-180" />
            Ver gráficos<span className="sr-only @min-[1260px]:not-sr-only"> y carga por responsable</span>
          </CollapsibleTrigger>
        </div>
        <CollapsiblePanel>
          <div className="space-y-4 px-4 pb-4 pt-1">
            <div className="grid gap-3 lg:grid-cols-2">
              <ChartBox title="Realizadas por día" empty={completed.length === 0}>
                <ResponsiveContainer width="100%" height={180}>
                  <BarChart data={completed}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
                    <XAxis dataKey="day" tick={AXIS_TICK} />
                    <YAxis allowDecimals={false} tick={AXIS_TICK} width={28} />
                    <Tooltip {...TOOLTIP_PROPS} formatter={(value) => [Number(value), 'realizadas']} />
                    <Bar dataKey="count" fill={seriesColor(0)} radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </ChartBox>
              <ChartBox title="Pendientes por estado de pago" empty={payment.every((d) => d.count === 0)}>
                <ResponsiveContainer width="100%" height={180}>
                  <BarChart data={payment}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
                    <XAxis dataKey="label" tick={AXIS_TICK} />
                    <YAxis allowDecimals={false} tick={AXIS_TICK} width={28} />
                    <Tooltip {...TOOLTIP_PROPS} formatter={(value) => [Number(value), 'pendientes']} />
                    <Bar dataKey="count" radius={[4, 4, 0, 0]}>
                      {payment.map((entry) => <Cell key={entry.state} fill={entry.fill} />)}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </ChartBox>
            </div>

            <div className="grid gap-3 lg:grid-cols-2 lg:grid-rows-[auto_1fr]">
              <div className="overflow-x-auto rounded-lg border lg:col-start-1 lg:self-start">
                <Table aria-label="Solicitudes por semestre y estado">
                  <TableHeader>
                    <TableRow className="bg-muted/40 hover:bg-muted/40">
                      <TableHead className="px-3">Semestre</TableHead>
                      <TableHead className="px-3 text-right">Pendiente</TableHead>
                      <TableHead className="px-3 text-right">Observada</TableHead>
                      <TableHead className="px-3 text-right">Realizada</TableHead>
                      <TableHead className="px-3 text-right">Anulada</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {metrics.by_semester.length === 0 && <TableRow><TableCell colSpan={5} className="px-3 py-6 text-center text-muted-foreground">Sin solicitudes todavía.</TableCell></TableRow>}
                    {metrics.by_semester.map((row) => (
                      <TableRow key={row.semester}>
                        <TableCell className="px-3 py-2 font-medium">Semestre {row.semester}</TableCell>
                        <TableCell className="px-3 py-2 text-right tabular-nums">{row.pendiente}</TableCell>
                        <TableCell className="px-3 py-2 text-right tabular-nums">{row.observada}</TableCell>
                        <TableCell className="px-3 py-2 text-right tabular-nums">{row.realizada}</TableCell>
                        <TableCell className="px-3 py-2 text-right tabular-nums">{row.anulada}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <div className="rounded-lg border lg:col-start-1 lg:self-start">
                <h3 className="border-b px-3 py-2 text-sm font-semibold text-foreground">Carga abierta por responsable</h3>
                {metrics.open_by_assignee.length === 0
                  ? <p className="px-3 py-6 text-center text-sm text-muted-foreground">No hay solicitudes abiertas.</p>
                  : (
                    <ul className="divide-y text-sm">
                      {metrics.open_by_assignee.map((row) => (
                        <li key={row.user_id ?? 'none'} className="flex items-center justify-between gap-3 px-3 py-2">
                          <span className={row.user_id === null ? 'text-muted-foreground' : 'font-medium text-foreground'}>{row.full_name ?? 'Sin asignar'}</span>
                          <span className="tabular-nums text-muted-foreground">{row.pendiente} pendiente(s) · {row.observada} observada(s)</span>
                        </li>
                      ))}
                    </ul>
                  )}
              </div>
              <div className="lg:col-start-2 lg:row-span-2 lg:row-start-1">
                <StaffLeaderboard windowId={windowId} />
              </div>
            </div>
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </Card>
  )
}
