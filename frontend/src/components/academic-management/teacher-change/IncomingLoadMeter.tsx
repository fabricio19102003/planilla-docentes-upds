import { CheckCircle2, TriangleAlert } from 'lucide-react'

import type { DesignationChangeIncomingLoad } from '@/api/types'
import { Badge } from '@/components/ui/badge'
import { incomingLoadSummary } from '@/lib/teacherChangeState'

/** Weekly hours of the incoming teacher: today, what the change adds and the reference threshold. */
export function IncomingLoadMeter({ load, teacherName }: { load: DesignationChangeIncomingLoad; teacherName: string }) {
  const summary = incomingLoadSummary(load)
  const scale = Math.max(50, summary.after + 4, summary.threshold + 4)
  const percent = (hours: number) => `${((hours / scale) * 100).toFixed(2)}%`
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <b className="text-foreground">{summary.after} h por semana con el cambio</b>
        <span className="text-muted-foreground">hoy {summary.before} h + {summary.added} h · referencia {summary.threshold} h</span>
        {summary.over ? (
          <Badge variant="warning" size="lg"><TriangleAlert aria-hidden="true" />Supera por {summary.overBy} h</Badge>
        ) : (
          <Badge variant="success" size="lg"><CheckCircle2 aria-hidden="true" />Dentro de la referencia</Badge>
        )}
      </div>
      <div
        role="img"
        aria-label={`Carga semanal de ${teacherName}: ${summary.before} h actuales, ${summary.added} h que se suman, referencia de ${summary.threshold} h`}
        className="relative h-3 overflow-hidden rounded-full bg-muted"
      >
        <i className="absolute inset-y-0 left-0 bg-muted-foreground/40" style={{ width: percent(summary.before) }} />
        <i
          className={`absolute inset-y-0 ${summary.over ? 'bg-warning' : 'bg-primary'}`}
          style={{ left: percent(summary.before), width: percent(Math.max(summary.added, 0)) }}
        />
        <i className="absolute inset-y-0 w-0.5 bg-foreground" style={{ left: percent(summary.threshold) }} />
      </div>
    </div>
  )
}
