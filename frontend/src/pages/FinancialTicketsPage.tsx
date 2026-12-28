import { TicketCheck } from 'lucide-react'
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'

import { useFinancialCounters, useFinancialTicketList } from '@/api/hooks/useFinancialTickets'
import { useStaff } from '@/api/hooks/useReenrollment'
import { FinancialBoard } from '@/components/financial-tickets/FinancialBoard'
import { FinancialTicketSheet } from '@/components/financial-tickets/FinancialTicketSheet'
import { AssigneeAvatar } from '@/components/reenrollment/TicketParts'
import { VIEWPORT_PAGE } from '@/components/reenrollment/TicketsViewport'
import { EmptyState } from '@/components/shared/EmptyState'
import { FoldingFilters } from '@/components/shared/FoldingFilters'
import { PageHeader } from '@/components/shared/PageHeader'
import { PaginationFooter } from '@/components/shared/PaginationFooter'
import { TableCard } from '@/components/shared/TableCard'
import { ViewSwitch } from '@/components/shared/ViewSwitch'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useDebouncedValue } from '@/hooks/use-debounced-value'
import { useStoredView } from '@/hooks/use-stored-view'
import {
  KIND_ITEMS, TICKET_KINDS, counterPressed, emptyFinancialFilters, financialStatus, kindLabel, ticketSource, withFinancialFilter,
  type CounterPatch, type FinancialCounters, type FinancialFilters, paymentOutcome,
} from '@/lib/financialTickets'
import { assigneeLabel, type InboxView } from '@/lib/reenrollmentBoard'
import { formatImportTime } from '@/lib/reenrollmentState'
import { apiErrorMessage } from '@/lib/userCredentials'
import { cn } from '@/lib/utils'

const ALL = 'all'
const VIEW_STORAGE_KEY = 'financial-tickets-view'
const STATUS_ITEMS = [{ value: ALL, label: 'Todos' }, { value: 'abierto', label: 'Abiertos' }, { value: 'resuelto', label: 'Resueltos' }]
const SOURCE_ITEMS = [{ value: ALL, label: 'Todos' }, { value: 'rematricula', label: 'Rematrícula' }, { value: 'intensivo', label: 'Cursos intensivos' }]
const KIND_FILTER_ITEMS = [{ value: ALL, label: 'Todos' }, ...KIND_ITEMS]
const HEADINGS = ['Estudiante', 'Tipo', 'Origen', 'Estado', 'Responsable', 'Abierto el']

function FilterSelect({ id, label, value, items, onChange }: {
  id: string; label: string; value: string; items: { value: string; label: string }[]; onChange: (value: string) => void
}) {
  return (
    <div>
      <Label htmlFor={id}>{label}</Label>
      <Select value={value || ALL} items={items} onValueChange={(next) => onChange(!next || next === ALL ? '' : next)}>
        <SelectTrigger id={id}><SelectValue /></SelectTrigger>
        <SelectPopup>{items.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectPopup>
      </Select>
    </div>
  )
}

/** The counters of every ticket; each one is also the filter that shows them. */
function Counters({ counters, filters, view, onPick }: {
  counters: FinancialCounters; filters: FinancialFilters; view: InboxView; onPick: (patch: CounterPatch) => void
}) {
  const chips = [
    { id: 'abiertos', label: 'Abiertos', value: counters.abierto, patch: { status: 'abierto', kind: '', assignee: '' } },
    { id: 'sin-responsable', label: 'Sin responsable', value: counters.sin_responsable, patch: { status: 'abierto', kind: '', assignee: 'none' } },
    ...TICKET_KINDS.map((kind) => ({ id: kind, label: kindLabel(kind), value: counters.abiertos_por_tipo[kind] ?? 0, patch: { status: 'abierto', kind, assignee: '' } })),
    { id: 'resueltos', label: 'Resueltos', value: counters.resuelto, patch: { status: 'resuelto', kind: '', assignee: '' } },
  ] as { id: string; label: string; value: number; patch: CounterPatch }[]
  return (
    <ul aria-label="Contadores de tickets" className="flex flex-wrap gap-1.5">
      {chips.map((chip) => {
        const pressed = counterPressed(chip.patch, filters, view)
        return (
          <li key={chip.id}>
            <button type="button" aria-pressed={pressed} onClick={() => onPick(chip.patch)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border bg-card px-2.5 py-1 outline-none transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-primary aria-pressed:bg-primary/8 motion-reduce:transition-none">
              <span className="text-xs text-muted-foreground">{chip.label}</span>
              <span className="text-sm font-bold tabular-nums text-foreground">{chip.value}</span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}

export function FinancialTicketsPage() {
  const [params, setParams] = useSearchParams()
  const ticketId = Number(params.get('ticket')) || null
  const open = (id: number | null) => setParams((current) => {
    const next = new URLSearchParams(current)
    if (id === null) next.delete('ticket')
    else next.set('ticket', String(id))
    return next
  }, { replace: true })
  const [filters, setFilters] = useState<FinancialFilters>(emptyFinancialFilters)
  const search = useDebouncedValue(filters.search, 250)
  const [view, chooseView, showView] = useStoredView(VIEW_STORAGE_KEY)
  const board = view === 'board'
  const tickets = useFinancialTicketList({ ...filters, search }, !board)
  const boardCounters = useFinancialCounters(board)
  const staff = useStaff()
  const update = (patch: Partial<FinancialFilters>) => setFilters((current) => withFinancialFilter(current, patch))
  const assigneeItems = [
    { value: ALL, label: 'Todos' }, { value: 'me', label: 'Mis tickets' }, { value: 'none', label: 'Sin asignar' },
    ...(staff.data ?? []).map((member) => ({ value: String(member.id), label: member.full_name })),
  ]
  const page = board ? undefined : tickets.data
  const counters = board ? boardCounters.data : page?.counters
  // The board has no status filter: the resolved tickets a counter announces are shown in the table.
  const pick = (patch: CounterPatch) => {
    if (board && patch.status === 'resuelto') showView('table')
    update(patch)
  }
  const pages = page ? Math.max(1, Math.ceil(page.total / page.page_size)) : 1

  return (
    <div className={cn('space-y-5', board && VIEWPORT_PAGE)}>
      <PageHeader
        title="Tickets financieros"
        description="Casos en los que lo pagado o lo suscrito no coincide con lo que el estudiante eligió. Revísalos con Finanzas y ciérralos con un motivo."
        actions={<ViewSwitch label="Vista de tickets" view={view} onChange={chooseView} />}
      />
      {counters && <Counters counters={counters} filters={filters} view={view} onPick={pick} />}

      <FoldingFilters id="financial-filters" className={cn('sm:grid-cols-2', board ? 'lg:grid-cols-4' : 'lg:grid-cols-5')}
        count={[!board && filters.status !== 'abierto', filters.kind, filters.source, filters.assignee, filters.search.trim()].filter(Boolean).length}>
        {!board && <FilterSelect id="financial-status" label="Estado" value={filters.status} items={STATUS_ITEMS} onChange={(value) => update({ status: value as FinancialFilters['status'] })} />}
        <FilterSelect id="financial-kind" label="Tipo" value={filters.kind} items={KIND_FILTER_ITEMS} onChange={(value) => update({ kind: value as FinancialFilters['kind'] })} />
        <FilterSelect id="financial-source" label="Origen" value={filters.source} items={SOURCE_ITEMS} onChange={(value) => update({ source: value as FinancialFilters['source'] })} />
        <FilterSelect id="financial-assignee-filter" label="Responsable" value={filters.assignee} items={assigneeItems} onChange={(value) => update({ assignee: value })} />
        <div>
          <Label htmlFor="financial-search">Estudiante</Label>
          <Input id="financial-search" type="search" value={filters.search} placeholder="Nombre o documento" onChange={(event) => update({ search: event.target.value })} />
        </div>
      </FoldingFilters>

      {board && <FinancialBoard filters={{ ...filters, search }} onOpen={open} />}
      {!board && tickets.isError && <Alert variant="error"><AlertTitle>{apiErrorMessage(tickets.error, 'No se pudieron cargar los tickets.')}</AlertTitle></Alert>}
      {board ? null : page && page.items.length === 0 ? (
        <EmptyState icon={TicketCheck} title="No hay tickets con estos filtros" description="Se abren solos al importar un corte completo, y se cierran solos cuando el reporte ya coincide." />
      ) : (
        <TableCard
          tableClassName="min-w-[860px]"
          footer={page && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span role="status" className="text-sm text-muted-foreground">{page.total} ticket(s)</span>
              <div className={cn(pages <= 1 && 'hidden')}><PaginationFooter page={filters.page} totalPages={pages} onPageChange={(next) => update({ page: next })} label="Paginación de tickets" /></div>
            </div>
          )}
        >
          <TableHeader>
            <TableRow className="bg-muted/40 hover:bg-muted/40">{HEADINGS.map((heading) => <TableHead key={heading} className="px-4">{heading}</TableHead>)}</TableRow>
          </TableHeader>
          <TableBody>
            {!page && !tickets.isError && <TableRow><TableCell colSpan={HEADINGS.length} role="status" className="px-4 py-10 text-center text-muted-foreground">Cargando tickets…</TableCell></TableRow>}
            {page?.items.map((ticket) => {
              const status = financialStatus(ticket.status)
              return (
                <TableRow key={ticket.id} className="cursor-pointer" onClick={() => open(ticket.id)}>
                  <TableCell className="px-4 py-3">
                    <button type="button" className="text-left font-medium text-foreground underline-offset-4 hover:underline"
                      aria-label={`Abrir ticket de ${ticket.student.full_name}`} onClick={(event) => { event.stopPropagation(); open(ticket.id) }}>
                      {ticket.student.full_name}
                    </button>
                    <p className="text-xs text-muted-foreground">{ticket.student.document_number}</p>
                  </TableCell>
                  <TableCell className="px-4 py-3 whitespace-normal">{kindLabel(ticket.kind)}</TableCell>
                  <TableCell className="px-4 py-3 whitespace-normal">{ticketSource(ticket).label}</TableCell>
                  <TableCell className="px-4 py-3">
                    <Badge variant={status.variant}>{status.label}</Badge>
                    {paymentOutcome(ticket.payment) && <p className="mt-1 text-xs whitespace-normal text-muted-foreground">{paymentOutcome(ticket.payment)}</p>}
                  </TableCell>
                  <TableCell className="px-4 py-3">
                    <span className="inline-flex items-center gap-1.5 text-sm"><AssigneeAvatar assignee={ticket.assignee} />{assigneeLabel(ticket.assignee)}</span>
                  </TableCell>
                  <TableCell className="px-4 py-3 text-muted-foreground">{formatImportTime(ticket.opened_at)}</TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </TableCard>
      )}
      <FinancialTicketSheet ticketId={ticketId} onClose={() => open(null)} />
    </div>
  )
}
