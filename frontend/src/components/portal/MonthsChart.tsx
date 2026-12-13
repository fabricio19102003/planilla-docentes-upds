import { cn } from '@/lib/utils'
import { formatBs, type ChartBar } from '@/lib/docentePortal'

const CHART_HEIGHT_REM = 5.5

/** Net per published month as plain bars; every value is also written, and the group has a text summary. */
export function MonthsChart({ bars }: { bars: ChartBar[] }) {
  const max = Math.max(...bars.map((bar) => bar.value), 1)
  const summary = bars.map((bar) => `${bar.label} ${formatBs(bar.value)}`).join('; ')

  return (
    <div role="img" aria-label={`Neto por mes: ${summary}`} className="flex items-end gap-2 tabular-nums">
      {bars.map((bar) => (
        <div key={bar.key} className="flex min-w-0 flex-1 flex-col items-center gap-1 text-xs text-muted-foreground">
          <b className={cn('text-[11px] font-semibold', bar.isCurrent ? 'text-foreground' : 'text-muted-foreground')}>
            {Math.round(bar.value).toLocaleString('es-BO')}
          </b>
          <i
            aria-hidden="true"
            style={{ height: `${Math.max((bar.value / max) * CHART_HEIGHT_REM, 0.5)}rem` }}
            className={cn('w-full max-w-9 rounded-t-md', bar.isCurrent ? 'bg-primary' : 'bg-primary/30')}
          />
          <span className={cn(bar.isCurrent && 'font-semibold text-foreground')}>{bar.label}</span>
        </div>
      ))}
    </div>
  )
}
