import { useState } from 'react'
import { CheckCircle2, History, Undo2 } from 'lucide-react'

import { useTeacherChangeHistory } from '@/api/hooks/useTeacherChange'
import type { DesignationChangeHistoryItem } from '@/api/types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { EmptyState } from '@/components/shared/EmptyState'
import { useIsMobile } from '@/hooks/use-media-query'
import { formatDateTime } from '@/lib/format'
import {
  apiErrorText,
  filterHistory,
  formatDmy,
  historyCounts,
  historyStatusLabel,
  historySummary,
  reasonLabel,
  undoText,
  type HistoryFilter,
} from '@/lib/teacherChangeState'

import { UndoChangeDialog } from './UndoChangeDialog'

const FILTERS: Array<{ value: HistoryFilter; label: string }> = [
  { value: 'all', label: 'Todos' },
  { value: 'applied', label: 'Aplicados' },
  { value: 'reverted', label: 'Revertidos' },
]

function StatusBadge({ item }: { item: DesignationChangeHistoryItem }) {
  return item.status === 'applied'
    ? <Badge variant="success" size="lg"><CheckCircle2 aria-hidden="true" />{historyStatusLabel(item.status)}</Badge>
    : <Badge variant="secondary" size="lg"><Undo2 aria-hidden="true" />{historyStatusLabel(item.status)}</Badge>
}

function UndoCell({ item, onUndo }: { item: DesignationChangeHistoryItem; onUndo: (item: DesignationChangeHistoryItem) => void }) {
  return (
    <div className="flex flex-col items-start gap-1">
      {item.can_undo && <Button type="button" variant="outline" size="sm" onClick={() => onUndo(item)}><Undo2 aria-hidden="true" />Deshacer</Button>}
      <span className="text-xs text-muted-foreground">{undoText(item)}</span>
    </div>
  )
}

/** Changes already applied for the period: who did them, why, and whether they can still be undone. */
export function ChangeHistory({ period }: { period: string }) {
  const history = useTeacherChangeHistory(period)
  const narrow = useIsMobile()
  const [filter, setFilter] = useState<HistoryFilter>('all')
  const [undoing, setUndoing] = useState<DesignationChangeHistoryItem | null>(null)
  const items = history.data ?? []
  const counts = historyCounts(items)
  const shown = filterHistory(items, filter)

  if (history.isLoading) return <p className="text-sm text-muted-foreground">Cargando el historial…</p>
  if (history.isError) return <p role="alert" className="text-sm text-destructive-foreground">{apiErrorText(history.error, 'No se pudo cargar el historial.')}</p>
  if (!items.length) {
    return <EmptyState icon={History} title="Todavía no hay cambios" description={`No se aplicó ningún cambio de docente en ${period}.`} />
  }

  return (
    <section aria-labelledby="teacher-change-history-title" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 id="teacher-change-history-title" className="font-semibold text-foreground">Cambios de docente de {period}</h3>
          <p className="text-sm text-muted-foreground">Quién lo hizo, por qué y si todavía se puede deshacer.</p>
        </div>
        <SegmentedControl aria-label="Filtrar por estado">
          {FILTERS.map((option) => (
            <SegmentedControlItem
              key={option.value}
              aria-pressed={filter === option.value}
              data-pressed={filter === option.value ? '' : undefined}
              onClick={() => setFilter(option.value)}
            >
              {option.label} ({counts[option.value]})
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
      </div>

      {shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">No hay cambios con ese estado.</p>
      ) : narrow ? (
        <ul className="flex flex-col gap-2">
          {shown.map((item) => (
            <li key={item.id} className="flex flex-col gap-2 rounded-lg border p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <b className="text-foreground">#{item.id} · {formatDateTime(item.created_at)}</b>
                <StatusBadge item={item} />
              </div>
              <span>{item.outgoing_teacher_name} → {item.incoming_teacher_name}</span>
              <span className="text-xs text-muted-foreground">{historySummary(item)} · desde {formatDmy(item.effective_from)} · por {item.created_by_name ?? 'sistema'}</span>
              <span className="text-xs"><Badge variant="secondary">{reasonLabel(item.reason)}</Badge> {item.note}</span>
              <UndoCell item={item} onUndo={setUndoing} />
            </li>
          ))}
        </ul>
      ) : (
        <Table className="min-w-[48rem]">
          <caption className="sr-only">Cambios de docente anteriores</caption>
          <TableHeader>
            <TableRow>
              <TableHead>Aplicado</TableHead>
              <TableHead>Cambio</TableHead>
              <TableHead>Motivo</TableHead>
              <TableHead>Estado</TableHead>
              <TableHead>Deshacer</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((item) => (
              <TableRow key={item.id}>
                <TableCell className="whitespace-normal align-top">
                  <b className="block">#{item.id} · {formatDateTime(item.created_at)}</b>
                  <span className="text-xs text-muted-foreground">por {item.created_by_name ?? 'sistema'}</span>
                </TableCell>
                <TableCell className="whitespace-normal align-top">
                  {item.outgoing_teacher_name} → {item.incoming_teacher_name}
                  <span className="block text-xs text-muted-foreground">{historySummary(item)} · desde {formatDmy(item.effective_from)}</span>
                </TableCell>
                <TableCell className="whitespace-normal align-top">
                  <Badge variant="secondary" size="lg">{reasonLabel(item.reason)}</Badge>
                  {item.note && <span className="mt-1 block text-xs text-muted-foreground">{item.note}</span>}
                </TableCell>
                <TableCell className="align-top"><StatusBadge item={item} /></TableCell>
                <TableCell className="whitespace-normal align-top"><UndoCell item={item} onUndo={setUndoing} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      {undoing && (
        <UndoChangeDialog
          changeId={undoing.id}
          summary={`${undoing.outgoing_teacher_name} → ${undoing.incoming_teacher_name} desde el ${formatDmy(undoing.effective_from)}`}
          open
          onOpenChange={(open) => { if (!open) setUndoing(null) }}
        />
      )}
    </section>
  )
}
