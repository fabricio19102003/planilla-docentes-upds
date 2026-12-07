import { DragDropProvider, DragOverlay, useDraggable, useDroppable } from '@dnd-kit/react'
import type { DragEndEvent, DragStartEvent } from '@dnd-kit/react'
import { GripVertical } from 'lucide-react'
import { useState } from 'react'

import { useBoardColumn, useHandleRequest } from '@/api/hooks/useReenrollment'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { toastManager } from '@/components/ui/toast'
import { BOARD_COLUMNS, assigneeLabel, boardCompleteBlock, dropAction } from '@/lib/reenrollmentBoard'
import {
  paymentBadge, requestStatus, type InboxFilters, type InboxRow, type RequestStatusValue,
} from '@/lib/reenrollmentState'
import { apiErrorMessage } from '@/lib/userCredentials'
import { cn } from '@/lib/utils'

const columnId = (status: RequestStatusValue) => `column-${status}`
const statusOfColumn = (id: string): RequestStatusValue | null =>
  BOARD_COLUMNS.find((status) => columnId(status) === id) ?? null

function BoardCard({ row, onOpen }: { row: InboxRow; onOpen: (id: number) => void }) {
  const { ref, isDragging } = useDraggable<{ row: InboxRow }>({
    id: `request-${row.id}`, data: { row }, disabled: row.status === 'anulada',
  })
  const payment = paymentBadge(row.payment.status)
  return (
    <article className={cn('rounded-lg border bg-card p-3 shadow-xs/5', isDragging && 'opacity-40')} aria-label={`Solicitud ${row.id} de ${row.full_name}`}>
      <div className="flex items-start gap-2">
        {row.status !== 'anulada' && (
          <button
            ref={ref}
            type="button"
            className="mt-0.5 rounded p-1 text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/32"
            aria-label={`Mover la solicitud ${row.id} de ${row.full_name}. Espacio para levantarla, flechas para elegir la columna y Espacio para soltarla.`}
          >
            <GripVertical aria-hidden="true" size={18} />
          </button>
        )}
        <button type="button" className="min-w-0 flex-1 text-left" onClick={() => onOpen(row.id)}>
          <p className="text-xs text-muted-foreground">#{row.id} · Semestre {row.target_semester} · {row.main_group_code}</p>
          <p className="truncate text-sm font-semibold text-foreground">{row.full_name}</p>
          <p className="text-xs text-muted-foreground">{row.document_number}</p>
        </button>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <Badge variant={payment.variant} size="sm" title={row.payment.reasons.join('; ') || undefined}>{payment.label}</Badge>
        {row.is_foreign && <Badge variant="warning" size="sm">Extranjero</Badge>}
        {row.recursado_count > 0 && <Badge variant="error" size="sm">Recursado ({row.recursado_count})</Badge>}
      </div>
      <p className={cn('mt-2 text-xs', row.assignee ? 'text-foreground' : 'text-muted-foreground')}>{assigneeLabel(row.assignee)}</p>
    </article>
  )
}

function BoardColumn({ windowId, status, filters, onOpen }: {
  windowId: number; status: RequestStatusValue; filters: InboxFilters; onOpen: (id: number) => void
}) {
  const column = useBoardColumn(windowId, status, filters)
  const { ref, isDropTarget } = useDroppable({ id: columnId(status) })
  const badge = requestStatus(status)
  const rows = column.data?.pages.flatMap((page) => page.items) ?? []
  const total = column.data?.pages[0]?.total ?? 0
  return (
    <section
      ref={ref}
      aria-label={`Columna ${badge.label}`}
      className={cn('flex min-h-48 min-w-0 flex-col gap-2 rounded-lg border bg-muted/30 p-2 transition-colors', isDropTarget && 'border-info bg-info/8')}
    >
      <h3 className="flex items-center justify-between gap-2 px-1 text-sm font-semibold text-foreground">
        <Badge variant={badge.variant}>{badge.label}</Badge>
        <span className="tabular-nums text-muted-foreground" aria-label={`${total} solicitud(es)`}>{total}</span>
      </h3>
      {column.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(column.error, 'No se pudo cargar la columna.')}</AlertTitle></Alert>}
      {column.isPending && <Skeleton className="h-24 w-full rounded-lg" aria-label="Cargando solicitudes" />}
      {column.data && rows.length === 0 && <p className="px-1 py-6 text-center text-xs text-muted-foreground">Sin solicitudes</p>}
      <div className="flex flex-col gap-2">
        {rows.map((row) => <BoardCard key={row.id} row={row} onOpen={onOpen} />)}
      </div>
      {column.hasNextPage && (
        <Button size="sm" variant="outline" disabled={column.isFetchingNextPage} onClick={() => void column.fetchNextPage()}>
          {column.isFetchingNextPage ? 'Cargando…' : `Ver más (${total - rows.length})`}
        </Button>
      )}
    </section>
  )
}

/** One column per status; dropping a card runs the same transition as the request sheet. */
export function RequestBoard({ windowId, filters, onOpen }: {
  windowId: number
  filters: InboxFilters
  /** ``observe`` opens the sheet with the observation form already shown. */
  onOpen: (id: number, observe?: boolean) => void
}) {
  const handle = useHandleRequest()
  const [dragging, setDragging] = useState<InboxRow | null>(null)
  const [announcement, setAnnouncement] = useState('')

  const refuse = (title: string, description: string) => {
    toastManager.add({ type: 'error', title, description, timeout: 8000 })
    setAnnouncement(`${title}. ${description}`)
  }

  const move = (row: InboxRow, action: 'complete' | 'reopen', done: string) => {
    handle.mutate({ id: row.id, action }, {
      onSuccess: () => { toastManager.add({ type: 'success', title: done }); setAnnouncement(done) },
      onError: (error) => refuse('No se pudo mover la solicitud', apiErrorMessage(error, 'Intentá de nuevo.')),
    })
  }

  const handleDragStart = (event: DragStartEvent) => {
    const row = (event.operation.source?.data as { row?: InboxRow } | undefined)?.row ?? null
    setDragging(row)
    if (row) setAnnouncement(`Moviendo la solicitud ${row.id} de ${row.full_name}.`)
  }

  const handleDragEnd = (event: DragEndEvent) => {
    const row = (event.operation.source?.data as { row?: InboxRow } | undefined)?.row
    const target = event.operation.target ? statusOfColumn(String(event.operation.target.id)) : null
    setDragging(null)
    if (event.canceled || !row || !target) { setAnnouncement('Movimiento cancelado.'); return }
    const action = dropAction(row.status, target)
    if (action.kind === 'none') { setAnnouncement('La solicitud sigue en la misma columna.'); return }
    if (action.kind === 'refuse') return refuse('No se puede mover', action.reason)
    if (action.kind === 'observe') { onOpen(row.id, true); return }
    if (action.kind === 'reopen') return move(row, 'reopen', `Solicitud #${row.id} reabierta como pendiente`)
    const block = boardCompleteBlock(row)
    if (block) return refuse(`La solicitud #${row.id} no se puede marcar como realizada`, block)
    move(row, 'complete', `Solicitud #${row.id} marcada como realizada`)
  }

  return (
    <DragDropProvider onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
      <p className="sr-only" role="status" aria-live="polite">{announcement}</p>
      <div className="grid auto-cols-[minmax(15rem,1fr)] grid-flow-col gap-3 overflow-x-auto pb-2" role="group" aria-label="Tablero de solicitudes">
        {BOARD_COLUMNS.map((status) => <BoardColumn key={status} windowId={windowId} status={status} filters={filters} onOpen={onOpen} />)}
      </div>
      <DragOverlay>
        {dragging ? <div className="w-64 rounded-lg border border-info/32 bg-card px-3 py-2 text-sm font-semibold shadow-lg">#{dragging.id} · {dragging.full_name}</div> : null}
      </DragOverlay>
    </DragDropProvider>
  )
}
