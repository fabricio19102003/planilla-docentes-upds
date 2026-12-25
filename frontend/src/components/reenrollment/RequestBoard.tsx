import { DragDropProvider, DragOverlay, useDraggable, useDroppable } from '@dnd-kit/react'
import type { DragEndEvent, DragStartEvent } from '@dnd-kit/react'
import { GripVertical } from 'lucide-react'
import { useState } from 'react'

import { useAssignRequest, useBoardColumn, useHandleRequest } from '@/api/hooks/useReenrollment'
import { ScrollEdgeFades } from '@/components/shared/ScrollEdges'
import { useScrollEdges } from '@/hooks/use-scroll-edges'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { toastManager } from '@/components/ui/toast'
import { useAuth } from '@/context/AuthContext'
import { BOARD_COLUMNS, assigneeLabel, boardColumns, boardCompleteBlock, dropAction } from '@/lib/reenrollmentBoard'
import {
  formatImportTime, paymentBadge, planReviewBadge, requestStatus, type InboxFilters, type InboxRow, type RequestStatusValue,
} from '@/lib/reenrollmentState'
import { apiErrorMessage } from '@/lib/userCredentials'
import { cn } from '@/lib/utils'

import { AssigneeAvatar, PAYMENT_ACCENT } from './TicketParts'
import { TICKETS_MIN_HEIGHT } from './TicketsViewport'

const columnId = (status: RequestStatusValue) => `column-${status}`
const statusOfColumn = (id: string): RequestStatusValue | null =>
  BOARD_COLUMNS.find((status) => columnId(status) === id) ?? null

const COLUMN_DOT: Record<RequestStatusValue, string> = {
  pendiente: 'bg-warning',
  observada: 'bg-destructive',
  realizada: 'bg-success',
  anulada: 'bg-muted-foreground/50',
}

function BoardCard({ row, onOpen }: { row: InboxRow; onOpen: (id: number) => void }) {
  const { ref, isDragging } = useDraggable<{ row: InboxRow }>({
    id: `request-${row.id}`, data: { row }, disabled: row.status === 'anulada',
  })
  const payment = paymentBadge(row.payment.status)
  const { user } = useAuth()
  const assign = useAssignRequest()
  const take = () => user && assign.mutate({ id: row.id, userId: user.id }, {
    onError: (error) => toastManager.add({ type: 'error', title: 'No se pudo tomar la solicitud', description: apiErrorMessage(error, 'Intenta de nuevo.'), timeout: 8000 }),
  })
  return (
    <article
      className={cn(
        'group relative shrink-0 overflow-hidden rounded-lg border bg-card shadow-xs/5 transition-[box-shadow,transform,border-color] duration-150',
        'hover:-translate-y-px hover:border-foreground/20 hover:shadow-md/8 focus-within:border-info/60 focus-within:ring-2 focus-within:ring-info/24',
        isDragging && 'rotate-1 scale-[1.02] opacity-60 shadow-lg ring-2 ring-info/40',
      )}
      aria-label={`Solicitud ${row.id} de ${row.full_name}`}
    >
      <span aria-hidden="true" className={cn('absolute inset-y-0 left-0 w-1', PAYMENT_ACCENT[row.payment.status])} title={payment.label} />
      <div className="flex items-start gap-1 py-2.5 pl-3 pr-2">
        {row.status !== 'anulada' && (
          <button
            ref={ref}
            type="button"
            className="-ml-1 mt-0.5 cursor-grab rounded p-1 text-muted-foreground/70 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/32 active:cursor-grabbing"
            aria-label={`Mover la solicitud ${row.id} de ${row.full_name}. Espacio para levantarla, flechas para elegir la columna y Espacio para soltarla.`}
          >
            <GripVertical aria-hidden="true" size={16} />
          </button>
        )}
        <button type="button" className="min-w-0 flex-1 rounded text-left focus-visible:outline-none" onClick={() => onOpen(row.id)}>
          <span className="flex items-center justify-between gap-2">
            <span className="font-mono text-[0.6875rem] font-medium text-muted-foreground">#{row.id}</span>
            <span className="rounded-sm bg-muted px-1.5 py-0.5 text-[0.6875rem] font-medium text-muted-foreground">
              Sem. {row.target_semester} · {row.main_group_code}
            </span>
          </span>
          <span className="mt-1.5 line-clamp-2 block text-sm font-semibold leading-snug text-foreground">{row.full_name}</span>
          <span className="mt-0.5 block text-xs text-muted-foreground">{row.document_number}</span>
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-1 pb-2 pl-4 pr-3">
        <Badge variant={payment.variant} size="sm" title={row.payment.reasons.join('; ') || undefined}>{payment.label}</Badge>
        {planReviewBadge(row) && <Badge variant="warning" size="sm" title={row.review_reason ?? undefined}>{planReviewBadge(row)?.label}</Badge>}
        {row.status === 'anulada' && row.released_at && <Badge variant="outline" size="sm">Lugar liberado</Badge>}
        {row.is_foreign && <Badge variant="warning" size="sm">Extranjero</Badge>}
        {row.is_foreign && row.migration_regularizado === false && (row.status === 'pendiente' || row.status === 'observada') && <Badge variant="outline" size="sm">Migración pendiente</Badge>}
        {row.recursado_count > 0 && <Badge variant="error" size="sm">Recursado ({row.recursado_count})</Badge>}
        {row.unscheduled_count > 0 && row.status !== 'anulada' && <Badge variant="warning" size="sm">Horario por asignar ({row.unscheduled_count})</Badge>}
      </div>
      <div className="flex items-center justify-between gap-2 border-t bg-muted/30 py-1.5 pl-4 pr-3">
        <span className="flex min-w-0 items-center gap-1.5" title={row.assignee?.full_name}>
          <AssigneeAvatar assignee={row.assignee} />
          <span className={cn('truncate text-xs', row.assignee ? 'text-foreground' : 'text-muted-foreground')}>{assigneeLabel(row.assignee)}</span>
        </span>
        {(row.status === 'pendiente' || row.status === 'observada') && row.assignee === null && user && (
          <Button size="xs" variant="outline" className="shrink-0" disabled={assign.isPending} onClick={take}
            aria-label={`Tomar la solicitud ${row.id} de ${row.full_name}`}>Tomar</Button>
        )}
        <time className="shrink-0 text-[0.6875rem] tabular-nums text-muted-foreground" dateTime={row.submitted_at}>{formatImportTime(row.submitted_at)}</time>
      </div>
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
      className={cn('flex min-h-48 min-w-0 flex-col gap-2 rounded-xl border bg-muted/30 p-2 transition-colors lg:min-h-0', isDropTarget && 'border-info bg-info/8 ring-2 ring-info/30')}
    >
      <h3 className="flex items-center justify-between gap-2 px-1 py-0.5 text-sm font-semibold text-foreground">
        <span className="flex items-center gap-2">
          <span aria-hidden="true" className={cn('size-2 rounded-full', COLUMN_DOT[status])} />
          {badge.label}
        </span>
        <span className="min-w-6 rounded-full bg-muted px-2 py-0.5 text-center text-xs tabular-nums text-muted-foreground" aria-label={`${total} solicitud(es)`}>{total}</span>
      </h3>
      {column.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(column.error, 'No se pudo cargar la columna.')}</AlertTitle></Alert>}
      {column.isPending && <Skeleton className="h-24 w-full rounded-lg" aria-label="Cargando solicitudes" />}
      {column.data && rows.length === 0 && <p className="rounded-lg border border-dashed px-1 py-8 text-center text-xs text-muted-foreground">Sin solicitudes</p>}
      {/* From lg the cards of a column scroll on their own under the fixed column title; on a phone the page scrolls. */}
      <div data-slot="board-column-list" className="flex scroll-pt-2 flex-col gap-2 lg:-mr-1 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:overscroll-contain lg:pr-1">
        {rows.map((row) => <BoardCard key={row.id} row={row} onOpen={onOpen} />)}
        {column.hasNextPage && (
          <Button size="sm" variant="outline" className="shrink-0" disabled={column.isFetchingNextPage} onClick={() => void column.fetchNextPage()}>
            {column.isFetchingNextPage ? 'Cargando…' : `Ver más (${total - rows.length})`}
          </Button>
        )}
      </div>
    </section>
  )
}

/** One column per status; dropping a card runs the same transition as the request sheet. */
export function RequestBoard({ windowId, filters, showCancelled = true, onOpen }: {
  windowId: number
  filters: InboxFilters
  /** «Anulada» (the student's own cancellations) is a column only when asked for. */
  showCancelled?: boolean
  /** ``observe`` opens the sheet with the observation form already shown. */
  onOpen: (id: number, observe?: boolean) => void
}) {
  const handle = useHandleRequest()
  const { ref: scrollRef, edges } = useScrollEdges()
  const [dragging, setDragging] = useState<InboxRow | null>(null)
  const [announcement, setAnnouncement] = useState('')

  const refuse = (title: string, description: string) => {
    toastManager.add({ type: 'error', title, description, timeout: 8000 })
    setAnnouncement(`${title}. ${description}`)
  }

  const move = (row: InboxRow, action: 'complete' | 'reopen', done: string) => {
    handle.mutate({ id: row.id, action }, {
      onSuccess: () => { toastManager.add({ type: 'success', title: done }); setAnnouncement(done) },
      onError: (error) => refuse('No se pudo mover la solicitud', apiErrorMessage(error, 'Intenta de nuevo.')),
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
      <div className="relative lg:flex lg:min-h-0 lg:flex-1 lg:flex-col">
        <div
          ref={scrollRef}
          className={cn('grid auto-cols-[minmax(15rem,1fr)] grid-flow-col gap-3 overflow-x-auto pb-2', TICKETS_MIN_HEIGHT, 'lg:flex-1 lg:grid-rows-[minmax(0,1fr)]')}
          role="group" aria-label="Tablero de solicitudes"
        >
          {boardColumns(showCancelled).map((status) => <BoardColumn key={status} windowId={windowId} status={status} filters={filters} onOpen={onOpen} />)}
        </div>
        <ScrollEdgeFades edges={edges} tone="background" />
      </div>
      <DragOverlay>
        {dragging ? <div className="w-64 rotate-2 rounded-lg border border-info/40 bg-card px-3 py-2 text-sm font-semibold shadow-xl ring-2 ring-info/24">#{dragging.id} · {dragging.full_name}</div> : null}
      </DragOverlay>
    </DragDropProvider>
  )
}
