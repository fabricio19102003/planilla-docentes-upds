import { DragDropProvider, DragOverlay, useDraggable, useDroppable } from '@dnd-kit/react'
import type { DragEndEvent, DragStartEvent } from '@dnd-kit/react'
import { GripVertical } from 'lucide-react'
import { useState, type ReactNode } from 'react'

import { AssigneeAvatar } from '@/components/reenrollment/TicketParts'
import { TICKETS_MIN_HEIGHT } from '@/components/reenrollment/TicketsViewport'
import { ScrollEdgeFades } from '@/components/shared/ScrollEdges'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { toastManager } from '@/components/ui/toast'
import { useScrollEdges } from '@/hooks/use-scroll-edges'
import { assigneeLabel } from '@/lib/reenrollmentBoard'
import type { Assignee } from '@/lib/reenrollmentState'
import { apiErrorMessage } from '@/lib/userCredentials'
import { cn } from '@/lib/utils'

const columnDropId = (column: string) => `column-${column}`

/** How a board tells the outcome of a move: a toast for the eye and the live region for the screen reader. */
export interface BoardFeedback {
  done: (message: string) => void
  refuse: (title: string, description: string) => void
  announce: (message: string) => void
}

export interface BoardWords {
  count: (total: number) => string
  loading: string
  empty: string
  error: string
}

/** Columns side by side with drag between them; each board says what a drop does, and the API keeps enforcing it. */
export function TicketBoard<Row, Column extends string>({ label, columns, moving, preview, onDrop, children }: {
  label: string
  columns: readonly Column[]
  /** What is announced when a card is lifted. */
  moving: (row: Row) => string
  preview: (row: Row) => ReactNode
  onDrop: (row: Row, target: Column, say: BoardFeedback) => void
  /** One `BoardColumn` per entry of `columns`. */
  children: ReactNode
}) {
  const { ref: scrollRef, edges } = useScrollEdges()
  const [dragging, setDragging] = useState<Row | null>(null)
  const [announcement, setAnnouncement] = useState('')

  const say: BoardFeedback = {
    announce: setAnnouncement,
    done: (message) => { toastManager.add({ type: 'success', title: message }); setAnnouncement(message) },
    refuse: (title, description) => {
      toastManager.add({ type: 'error', title, description, timeout: 8000 })
      setAnnouncement(`${title}. ${description}`)
    },
  }
  const rowOf = (event: DragStartEvent | DragEndEvent) => (event.operation.source?.data as { row?: Row } | undefined)?.row

  const handleDragStart = (event: DragStartEvent) => {
    const row = rowOf(event) ?? null
    setDragging(row)
    if (row) setAnnouncement(moving(row))
  }

  const handleDragEnd = (event: DragEndEvent) => {
    const row = rowOf(event)
    const id = event.operation.target ? String(event.operation.target.id) : null
    const target = columns.find((column) => columnDropId(column) === id)
    setDragging(null)
    if (event.canceled || !row || !target) { setAnnouncement('Movimiento cancelado.'); return }
    onDrop(row, target, say)
  }

  return (
    <DragDropProvider onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
      <p className="sr-only" role="status" aria-live="polite">{announcement}</p>
      <div className="relative lg:flex lg:min-h-0 lg:flex-1 lg:flex-col">
        <div
          ref={scrollRef}
          className={cn('grid auto-cols-[minmax(15rem,1fr)] grid-flow-col gap-3 overflow-x-auto pb-2', TICKETS_MIN_HEIGHT, 'lg:flex-1 lg:grid-rows-[minmax(0,1fr)]')}
          role="group" aria-label={label}
        >
          {children}
        </div>
        <ScrollEdgeFades edges={edges} tone="background" />
      </div>
      <DragOverlay>
        {dragging ? <div className="w-64 rotate-2 rounded-lg border border-info/40 bg-card px-3 py-2 text-sm font-semibold shadow-xl ring-2 ring-info/24">{preview(dragging)}</div> : null}
      </DragOverlay>
    </DragDropProvider>
  )
}

/** The pages of one column, as an infinite query gives them. */
export interface ColumnPages<Row> {
  data?: { pages: { items: Row[]; total: number }[] }
  isError: boolean
  error: unknown
  isPending: boolean
  hasNextPage: boolean
  isFetchingNextPage: boolean
  fetchNextPage: () => unknown
}

export function BoardColumn<Row>({ id, label, dot, words, query, children }: {
  id: string
  label: string
  /** Colour class of the dot beside the title. */
  dot: string
  words: BoardWords
  /** Null when the filters leave nothing that could be in this column. */
  query: ColumnPages<Row> | null
  children: (row: Row) => ReactNode
}) {
  const { ref, isDropTarget } = useDroppable({ id: columnDropId(id) })
  const rows = query?.data?.pages.flatMap((page) => page.items) ?? []
  const total = query?.data?.pages[0]?.total ?? 0
  return (
    <section
      ref={ref}
      aria-label={`Columna ${label}`}
      className={cn('flex min-h-48 min-w-0 flex-col gap-2 rounded-xl border bg-muted/30 p-2 transition-colors lg:min-h-0', isDropTarget && 'border-info bg-info/8 ring-2 ring-info/30')}
    >
      <h3 className="flex items-center justify-between gap-2 px-1 py-0.5 text-sm font-semibold text-foreground">
        <span className="flex items-center gap-2">
          <span aria-hidden="true" className={cn('size-2 rounded-full', dot)} />
          {label}
        </span>
        <span className="min-w-6 rounded-full bg-muted px-2 py-0.5 text-center text-xs tabular-nums text-muted-foreground" aria-label={words.count(total)}>{total}</span>
      </h3>
      {query?.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(query.error, words.error)}</AlertTitle></Alert>}
      {query?.isPending && <Skeleton className="h-24 w-full rounded-lg" aria-label={words.loading} />}
      {(query === null || query.data) && rows.length === 0 && <p className="rounded-lg border border-dashed px-1 py-8 text-center text-xs text-muted-foreground">{words.empty}</p>}
      {/* From lg the cards of a column scroll on their own under the fixed column title; on a phone the page scrolls. */}
      <div data-slot="board-column-list" className="flex scroll-pt-2 flex-col gap-2 lg:-mr-1 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:overscroll-contain lg:pr-1">
        {rows.map((row) => children(row))}
        {query?.hasNextPage && (
          <Button size="sm" variant="outline" className="shrink-0" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
            {query.isFetchingNextPage ? 'Cargando…' : `Ver más (${total - rows.length})`}
          </Button>
        )}
      </div>
    </section>
  )
}

/** The frame of a card: accent, drag handle (the keyboard way to move it), what opens the sheet, badges and assignee. */
export function BoardCard<Row>({ dragId, row, draggable, label, handleLabel, accent, number, chip, title, subtitle, onOpen, badges, assignee, take, time }: {
  dragId: string
  row: Row
  draggable: boolean
  label: string
  handleLabel: string
  accent: { className: string; title?: string }
  number: string
  chip: ReactNode
  title: string
  subtitle: string
  onOpen: () => void
  badges: ReactNode
  assignee: Assignee | null
  /** «Tomar», offered while nobody has it. */
  take?: { label: string; pending: boolean; onTake: () => void } | null
  time: { dateTime: string; text: string; title?: string }
}) {
  const { ref, isDragging } = useDraggable<{ row: Row }>({ id: dragId, data: { row }, disabled: !draggable })
  return (
    <article
      className={cn(
        'group relative shrink-0 overflow-hidden rounded-lg border bg-card shadow-xs/5 transition-[box-shadow,transform,border-color] duration-150',
        'hover:-translate-y-px hover:border-foreground/20 hover:shadow-md/8 focus-within:border-info/60 focus-within:ring-2 focus-within:ring-info/24',
        isDragging && 'rotate-1 scale-[1.02] opacity-60 shadow-lg ring-2 ring-info/40',
      )}
      aria-label={label}
    >
      <span aria-hidden="true" className={cn('absolute inset-y-0 left-0 w-1', accent.className)} title={accent.title} />
      <div className="flex items-start gap-1 py-2.5 pl-3 pr-2">
        {draggable && (
          <button
            ref={ref}
            type="button"
            className="-ml-1 mt-0.5 cursor-grab rounded p-1 text-muted-foreground/70 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/32 active:cursor-grabbing"
            aria-label={handleLabel}
          >
            <GripVertical aria-hidden="true" size={16} />
          </button>
        )}
        <button type="button" className="min-w-0 flex-1 rounded text-left focus-visible:outline-none" onClick={onOpen}>
          <span className="flex items-center justify-between gap-2">
            <span className="font-mono text-[0.6875rem] font-medium text-muted-foreground">{number}</span>
            <span className="rounded-sm bg-muted px-1.5 py-0.5 text-[0.6875rem] font-medium text-muted-foreground">{chip}</span>
          </span>
          <span className="mt-1.5 line-clamp-2 block text-sm font-semibold leading-snug text-foreground">{title}</span>
          <span className="mt-0.5 block text-xs text-muted-foreground">{subtitle}</span>
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-1 pb-2 pl-4 pr-3">{badges}</div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-muted/30 py-1.5 pl-4 pr-3">
        {/* A narrow card moves «Tomar» and the age to the next line before it cuts the name. */}
        <span className="flex min-w-0 flex-1 basis-32 items-center gap-1.5" title={assignee?.full_name}>
          <AssigneeAvatar assignee={assignee} />
          <span className={cn('truncate text-xs', assignee ? 'text-foreground' : 'text-muted-foreground')}>{assigneeLabel(assignee)}</span>
        </span>
        {take && (
          <Button size="xs" variant="outline" className="shrink-0" disabled={take.pending} onClick={take.onTake} aria-label={take.label}>Tomar</Button>
        )}
        <time className="ml-auto shrink-0 text-[0.6875rem] tabular-nums text-muted-foreground" dateTime={time.dateTime} title={time.title}>{time.text}</time>
      </div>
    </article>
  )
}
