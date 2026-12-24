import { Check, Inbox, Search, SlidersHorizontal, Ticket, TriangleAlert } from 'lucide-react'
import type { Ref } from 'react'

import { EmptyState } from '@/components/shared/EmptyState'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control'
import { Skeleton } from '@/components/ui/skeleton'
import { EffectiveBadge } from '@/components/migration-documents/ReviewBadges'
import {
  ALTERNATIVE_SHORT,
  KIND_FILTERS,
  QUEUE_FILTERS,
  NO_SUBMISSIONS,
  emptyQueueMessage,
  initials,
  pageRange,
  rowAge,
  type KindFilter,
  type QueueStatus,
  type ReviewQueueItem,
  type ReviewQueueResponse,
} from '@/lib/migrationReviewQueue'
import { fileTypeLabel } from '@/lib/migrationSubmissions'
import { apiErrorMessage } from '@/lib/userCredentials'
import { cn } from '@/lib/utils'

export interface ReviewQueuePaneProps {
  status: QueueStatus
  onStatusChange: (status: QueueStatus) => void
  kind: KindFilter
  onKindChange: (kind: KindFilter) => void
  searchText: string
  onSearchChange: (text: string) => void
  searchRef: Ref<HTMLInputElement>
  data: ReviewQueueResponse | undefined
  isPending: boolean
  error: unknown
  onRetry: () => void
  selectedId: number | null
  onSelect: (id: number) => void
  page: number
  onPage: (page: number) => void
  reviewedCount: number
  onOpenSettings: () => void
  today: string
  now: number
  className?: string
}

function Counters({ status, counts, onStatusChange }: { status: QueueStatus; counts: ReviewQueueResponse['counts'] | undefined; onStatusChange: (status: QueueStatus) => void }) {
  return (
    <ul aria-label="Filtrar por estado" className="m-0 mb-2.5 grid list-none grid-cols-3 gap-1 p-0">
      {QUEUE_FILTERS.map((filter) => (
        <li key={filter.value}>
          <button
            type="button"
            aria-pressed={status === filter.value}
            title={filter.hint}
            onClick={() => onStatusChange(filter.value)}
            className={cn(
              'flex min-h-11 w-full cursor-pointer flex-col items-start rounded-lg border bg-card px-2 py-1.5 text-left leading-tight outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
              'hover:bg-accent/50 aria-pressed:border-primary aria-pressed:bg-primary/7 aria-pressed:shadow-[inset_0_0_0_1px_var(--primary)]',
            )}
          >
            <b className="text-lg font-semibold tabular-nums">{counts ? counts[filter.value] : '–'}</b>
            <span className={cn('text-xs whitespace-nowrap text-muted-foreground', status === filter.value && 'font-medium text-primary')}>{filter.label}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}

function Row({ item, selected, today, now, onSelect }: { item: ReviewQueueItem; selected: boolean; today: string; now: number; onSelect: (id: number) => void }) {
  const age = rowAge(item, today, now)
  return (
    <li>
      <button
        type="button"
        data-row-id={item.id}
        aria-current={selected}
        onClick={() => onSelect(item.id)}
        className={cn(
          'relative grid w-full cursor-pointer grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2.5 gap-y-0.5 rounded-lg border border-transparent px-3 py-2.5 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:transition-none',
          selected && 'border-primary/35 bg-primary/7 before:absolute before:inset-y-2 before:left-0 before:w-[3px] before:rounded-full before:bg-primary',
        )}
      >
        <span aria-hidden="true" className="row-span-3 grid size-9 place-items-center rounded-full bg-primary/10 text-xs font-semibold text-tone-primary-foreground">{initials(item.student.full_name)}</span>
        <span className="truncate font-semibold">{item.student.full_name}</span>
        <span className="col-start-2 truncate text-xs text-muted-foreground">{ALTERNATIVE_SHORT[item.alternative]} · {fileTypeLabel(item.content_type)}</span>
        <span className="col-start-2 mt-0.5 flex flex-wrap items-center gap-2">
          <EffectiveBadge status={item.effective_status} />
          {item.ticket && <Badge variant="info"><Ticket aria-hidden="true" className="size-3" />Con ticket</Badge>}
          <span className={cn('text-xs whitespace-nowrap text-muted-foreground', age.late && 'font-semibold text-warning-foreground')}>{age.text}</span>
        </span>
      </button>
    </li>
  )
}

function Skeletons() {
  return (
    <div role="status" aria-label="Cargando documentos" className="grid gap-1 p-1.5">
      {Array.from({ length: 6 }, (_, index) => (
        <div key={index} className="grid grid-cols-[2.25rem_1fr] items-center gap-2.5 px-3 py-2.5">
          <Skeleton className="size-9 rounded-full" />
          <div className="grid gap-1.5"><Skeleton className="h-3 w-3/4" /><Skeleton className="h-2.5 w-1/2" /></div>
        </div>
      ))}
    </div>
  )
}

/** The queue column: counters that filter by status, search, the list (oldest first in review) and its states. */
export function ReviewQueuePane({
  status, onStatusChange, kind, onKindChange, searchText, onSearchChange, searchRef, data, isPending, error, onRetry, selectedId, onSelect, page, onPage, reviewedCount, onOpenSettings, today, now, className,
}: ReviewQueuePaneProps) {
  const items = data?.items ?? []
  const searching = searchText.trim() !== ''
  const counts = data?.counts
  const nothingUploaded = !!counts && kind === 'all' && Object.values(counts).every((value) => value === 0) && !searching
  const failed = !!error && !data
  const range = data ? pageRange(data.page, data.page_size, data.total) : null
  const countText = isPending && !data ? 'Cargando documentos…' : failed ? 'No se pudo cargar' : `${data?.total ?? 0} ${data?.total === 1 ? 'documento' : 'documentos'}${searching ? ` para «${searchText.trim()}»` : ''}`
  const empty = emptyQueueMessage(status, { search: searchText, reviewedCount })

  return (
    <section aria-labelledby="queue-heading" className={cn('flex min-h-0 min-w-0 flex-col overflow-hidden rounded-2xl border bg-card shadow-xs/5', className)}>
      <header className="shrink-0 border-b px-3.5 py-3">
        <h3 id="queue-heading" className="sr-only">Bandeja de documentos</h3>
        <SegmentedControl aria-label="Tipo de documento" size="sm" className="mb-2 w-full">
          {KIND_FILTERS.map((filter) => (
            <SegmentedControlItem key={filter.value} className="flex-1" aria-pressed={kind === filter.value}
              data-pressed={kind === filter.value ? '' : undefined} onClick={() => onKindChange(filter.value)}>
              {filter.label}
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
        <Counters status={status} counts={counts} onStatusChange={onStatusChange} />
        <div className="flex items-center gap-1">
          <label className="relative block min-w-0 flex-1">
            <span className="sr-only">Buscar por nombre o número de documento</span>
            <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2.5 z-10 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              ref={searchRef}
              type="search"
              value={searchText}
              placeholder="Nombre o N.º de documento"
              autoComplete="off"
              inputClassName="pr-0 pl-7.5"
              onChange={(event) => onSearchChange(event.target.value)}
            />
          </label>
          <Button size="icon-sm" variant="outline" aria-label="Configuración de la revisión" title="Configuración de la revisión" onClick={onOpenSettings}><SlidersHorizontal aria-hidden="true" /></Button>
        </div>
        <div className="mt-2 flex justify-between gap-2 text-xs text-muted-foreground">
          <span aria-live="polite">{countText}</span>
          {(status === 'en_revision' || status === 'con_ticket') && <span>Orden: Más antiguos primero</span>}
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto max-lg:overflow-visible">
        {isPending && !data && <Skeletons />}
        {failed && (
          <div className="p-3">
            <Alert variant="error">
              <TriangleAlert aria-hidden="true" />
              <AlertTitle>No se pudieron cargar los documentos subidos.</AlertTitle>
              <AlertDescription>
                <span>{apiErrorMessage(error, 'No hay conexión con el servidor. No se perdió ningún dato y ninguna revisión quedó a medias.')}</span>
                <span><Button size="sm" variant="outline" onClick={onRetry}>Reintentar</Button></span>
              </AlertDescription>
            </Alert>
          </div>
        )}
        {data && items.length === 0 && nothingUploaded && <EmptyState icon={Inbox} title={NO_SUBMISSIONS.title} description={NO_SUBMISSIONS.text} className="py-8 md:py-10" />}
        {data && items.length === 0 && !nothingUploaded && (
          <EmptyState
            icon={searching ? Search : status === 'en_revision' || status === 'con_ticket' ? Check : Inbox}
            title={empty.title}
            description={empty.text}
            className="py-8 md:py-10"
            action={searching
              ? <Button size="sm" variant="outline" onClick={() => onSearchChange('')}>Borrar búsqueda</Button>
              : status === 'en_revision' ? <Button size="sm" variant="outline" onClick={() => onStatusChange('por_vencer')}>Ver por vencer</Button> : undefined}
          />
        )}
        {items.length > 0 && (
          <ul aria-label={`Documentos, ${status === 'en_revision' || status === 'con_ticket' ? 'más antiguos primero' : QUEUE_FILTERS.find((filter) => filter.value === status)?.label.toLowerCase()}`} className="m-0 grid list-none gap-0.5 p-1.5">
            {items.map((item) => <Row key={item.id} item={item} selected={item.id === selectedId} today={today} now={now} onSelect={onSelect} />)}
          </ul>
        )}
      </div>

      {range && data && data.total > 0 && (
        <nav aria-label="Paginación" className="flex shrink-0 items-center justify-between gap-2 border-t px-3.5 py-2 text-xs text-muted-foreground">
          <span className="tabular-nums">{range.from}–{range.to} de {data.total}</span>
          {range.pages > 1 && (
            <span className="flex gap-1.5">
              <Button size="xs" variant="outline" disabled={page <= 1} onClick={() => onPage(page - 1)}>Anterior</Button>
              <Button size="xs" variant="outline" disabled={page >= range.pages} onClick={() => onPage(page + 1)}>Siguiente</Button>
            </span>
          )}
        </nav>
      )}
    </section>
  )
}
