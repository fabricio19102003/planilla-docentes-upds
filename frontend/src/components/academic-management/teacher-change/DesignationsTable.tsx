import { CheckCircle2, CircleDashed, Minus, OctagonX, TriangleAlert, type LucideIcon } from 'lucide-react'

import type { DesignationChangePreview, TeacherDesignationSummary } from '@/api/types'
import { Badge, type BadgeProps } from '@/components/ui/badge'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useIsMobile } from '@/hooks/use-media-query'
import { cn } from '@/lib/utils'
import { checkCounts, plural, rowCheck, type RowCheck, type RowCheckState } from '@/lib/teacherChangeState'

export type ChangeScope = 'all' | 'one'

const STATE_ICON: Record<RowCheckState, LucideIcon> = {
  blocker: OctagonX,
  warning: TriangleAlert,
  clear: CheckCircle2,
  excluded: Minus,
  unchecked: CircleDashed,
}

const STATE_VARIANT: Record<RowCheckState, BadgeProps['variant']> = {
  blocker: 'error',
  warning: 'warning',
  clear: 'success',
  excluded: 'outline',
  unchecked: 'outline',
}

const ROW_TINT: Record<RowCheckState, string> = {
  blocker: 'bg-destructive/4',
  warning: 'bg-warning/4',
  clear: '',
  excluded: 'text-muted-foreground',
  unchecked: '',
}

const typeLabel = (item: TeacherDesignationSummary) => (item.designation_type === 'practice' ? 'Práctica' : 'Teoría')

/** State of one row: icon and text always, color as a reinforcement. */
function CheckCell({ check, checking }: { check: RowCheck; checking: boolean }) {
  const Icon = STATE_ICON[check.state]
  const waiting = check.state === 'unchecked' && checking
  return (
    <div className="flex flex-col items-start gap-1">
      <Badge variant={STATE_VARIANT[check.state]} size="lg">
        <Icon aria-hidden="true" />
        {waiting ? 'Verificando…' : check.label}
      </Badge>
      {check.message && (
        <span className="text-xs text-muted-foreground">
          <b className="font-medium text-foreground">{check.kind}.</b> {check.message}
          {check.more > 0 && <> (+{check.more} más en la revisión)</>}
        </span>
      )}
    </div>
  )
}

export function DesignationsTable({
  title,
  designations,
  scope,
  pickId,
  onScopeChange,
  onPick,
  preview,
  checking,
  incomingName,
}: {
  title: string
  designations: TeacherDesignationSummary[]
  scope: ChangeScope
  pickId: number | null
  onScopeChange: (scope: ChangeScope) => void
  onPick: (id: number) => void
  /** The preview of the current form, or null while there is none. */
  preview: DesignationChangePreview | null
  checking: boolean
  incomingName: string
}) {
  const narrow = useIsMobile()
  const counts = preview ? checkCounts(preview) : null
  const rows = designations.map((item) => {
    const included = scope === 'all' || pickId === item.id
    return { item, included, check: rowCheck(item.id, included, preview) }
  })
  const radio = (item: TeacherDesignationSummary) => (
    <input
      type="radio"
      name="teacher-change-pick"
      className="size-4 accent-primary"
      checked={scope === 'one' && pickId === item.id}
      onChange={() => onPick(item.id)}
      aria-label={`Cambiar solo ${item.subject} · Sem. ${item.semester} · ${item.group_code}`}
    />
  )

  return (
    <section aria-labelledby="teacher-change-table-title" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id="teacher-change-table-title" className="font-semibold text-foreground">{title}</h3>
        <div className="flex flex-wrap items-center gap-2">
          {counts && counts.blockers > 0 && <Badge variant="error" size="lg"><OctagonX aria-hidden="true" />{plural(counts.blockers, 'bloqueo', 'bloqueos')}</Badge>}
          {counts && counts.warnings > 0 && <Badge variant="warning" size="lg"><TriangleAlert aria-hidden="true" />{plural(counts.warnings, 'aviso', 'avisos')}</Badge>}
          {counts && counts.blockers === 0 && counts.warnings === 0 && <Badge variant="success" size="lg"><CheckCircle2 aria-hidden="true" />Sin observaciones</Badge>}
          <SegmentedControl aria-label="Alcance del cambio">
            <SegmentedControlItem aria-pressed={scope === 'all'} data-pressed={scope === 'all' ? '' : undefined} onClick={() => onScopeChange('all')}>
              Todas ({designations.length})
            </SegmentedControlItem>
            <SegmentedControlItem aria-pressed={scope === 'one'} data-pressed={scope === 'one' ? '' : undefined} onClick={() => onScopeChange('one')}>
              Solo una
            </SegmentedControlItem>
          </SegmentedControl>
        </div>
      </div>
      {counts && counts.blockers > 0 && (
        <p role="status" className="text-sm text-destructive-foreground">
          <b>Qué hacer:</b> hay designaciones con bloqueo, así que el cambio no se puede aplicar así. Elegí «Solo una» y dejá afuera la que bloquea, o liberá ese horario en el Planificador.
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        {scope === 'all'
          ? `Se cambian todas. Elegí una fila para cambiar solo esa designación; la verificación es contra el horario de ${incomingName || 'el docente entrante'}.`
          : 'Solo cambia la designación elegida. Las demás quedan como están.'}
      </p>

      {narrow ? (
        <ul className="flex flex-col gap-2">
          {rows.map(({ item, check }) => (
            <li key={item.id} className={cn('rounded-lg border p-3', ROW_TINT[check.state])}>
              <label className="flex items-start gap-3">
                {radio(item)}
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <b className="text-foreground">{item.subject}</b>
                  <span className="text-xs text-muted-foreground">
                    Sem. {item.semester} · {item.group_code} · {typeLabel(item)}{item.weekly_hours ? ` · ${item.weekly_hours} h/sem.` : ''}
                  </span>
                  {item.schedule_raw && <span className="text-xs text-muted-foreground">{item.schedule_raw}</span>}
                  <CheckCell check={check} checking={checking} />
                </span>
              </label>
            </li>
          ))}
        </ul>
      ) : (
        <Table className="min-w-[44rem]">
          <caption className="sr-only">Designaciones activas del docente saliente y su verificación contra el horario del entrante</caption>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10"><span className="sr-only">Elegir para cambiar solo esta</span></TableHead>
              <TableHead>Materia</TableHead>
              <TableHead>Sem.</TableHead>
              <TableHead>Grupo</TableHead>
              <TableHead>Tipo</TableHead>
              <TableHead>Horario</TableHead>
              <TableHead className="text-right">Horas/sem.</TableHead>
              <TableHead>Verificación con {incomingName || 'el entrante'}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map(({ item, check }) => (
              <TableRow key={item.id} className={ROW_TINT[check.state]}>
                <TableCell>{radio(item)}</TableCell>
                <TableCell className="font-medium">{item.subject}</TableCell>
                <TableCell>{item.semester}</TableCell>
                <TableCell>{item.group_code}</TableCell>
                <TableCell><Badge variant="outline" size="lg">{typeLabel(item)}</Badge></TableCell>
                <TableCell className="whitespace-normal">{item.schedule_raw ?? '--'}</TableCell>
                <TableCell className="text-right tabular-nums">{item.weekly_hours ?? '--'}</TableCell>
                <TableCell className="whitespace-normal"><CheckCell check={check} checking={checking} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </section>
  )
}
