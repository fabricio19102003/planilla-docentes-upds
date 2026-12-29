import { LifeBuoy, Settings } from 'lucide-react'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'

import { useStaff } from '@/api/hooks/useReenrollment'
import { useAdminCategories, useSupportList } from '@/api/hooks/useSupport'
import { AssigneeAvatar } from '@/components/reenrollment/TicketParts'
import { VIEWPORT_PAGE } from '@/components/reenrollment/TicketsViewport'
import { EmptyState } from '@/components/shared/EmptyState'
import { FoldingFilters } from '@/components/shared/FoldingFilters'
import { PageHeader } from '@/components/shared/PageHeader'
import { PaginationFooter } from '@/components/shared/PaginationFooter'
import { TableCard } from '@/components/shared/TableCard'
import { ViewSwitch } from '@/components/shared/ViewSwitch'
import { GroupResolve } from '@/components/support/staff/GroupResolve'
import { SupportBoard } from '@/components/support/staff/SupportBoard'
import { SupportTicketSheet } from '@/components/support/staff/SupportTicketSheet'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useDebouncedValue } from '@/hooks/use-debounced-value'
import { useStoredView } from '@/hooks/use-stored-view'
import { assigneeLabel } from '@/lib/reenrollmentBoard'
import { formatImportTime } from '@/lib/reenrollmentState'
import {
  STATUS_LABELS, SUPPORT_COLUMNS, canResolveInGroup, emptySupportFilters, requesterOf, selectForGroup, type SupportFilters,
} from '@/lib/supportStaff'
import { apiErrorMessage } from '@/lib/userCredentials'
import { cn } from '@/lib/utils'

const ALL = 'all'
const HEADINGS = ['Consulta', 'Quién escribe', 'Categoría', 'Estado', 'Responsable', 'Último movimiento']
const STATUS_ITEMS = [{ value: ALL, label: 'Todos' }, ...SUPPORT_COLUMNS.map((status) => ({ value: status, label: STATUS_LABELS[status] }))]
const SOURCE_ITEMS = [{ value: ALL, label: 'Todos' }, { value: 'portal', label: 'Portal del estudiante' }, { value: 'public', label: 'Pantalla de ingreso' }]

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

export function SupportPage() {
  const [params, setParams] = useSearchParams()
  const ticketId = Number(params.get('ticket')) || null
  const open = (id: number | null) => setParams((current) => {
    const next = new URLSearchParams(current)
    if (id === null) next.delete('ticket')
    else next.set('ticket', String(id))
    return next
  }, { replace: true })
  const [filters, setFilters] = useState<SupportFilters>(emptySupportFilters)
  const search = useDebouncedValue(filters.search, 250)
  const [view, chooseView] = useStoredView('support-tickets-view')
  const board = view === 'board'
  const tickets = useSupportList({ ...filters, search }, !board)
  const categories = useAdminCategories()
  const staff = useStaff()
  // Chosen rows stay while turning pages; another filter shows other rows, so the choice starts over.
  const [chosen, setChosen] = useState<Map<number, number>>(new Map())
  const clearChosen = () => setChosen(new Map())
  // Every filter starts the list again from its first page.
  const update = (patch: Partial<SupportFilters>) => {
    if (Object.keys(patch).some((name) => name !== 'page')) clearChosen()
    setFilters((current) => ({ ...current, page: 1, ...patch }))
  }
  const categoryItems = [{ value: ALL, label: 'Todas' }, ...(categories.data ?? []).map((category) => ({ value: String(category.id), label: category.name }))]
  const assigneeItems = [
    { value: ALL, label: 'Todos' }, { value: 'me', label: 'Mis tickets' }, { value: 'none', label: 'Sin asignar' },
    ...(staff.data ?? []).map((member) => ({ value: String(member.id), label: member.full_name })),
  ]
  const page = board ? undefined : tickets.data
  const pages = page ? Math.max(1, Math.ceil(page.total / page.page_size)) : 1
  const selectable = page?.items.filter(canResolveInGroup) ?? []
  const allChosen = selectable.length > 0 && selectable.every((ticket) => chosen.has(ticket.id))

  return (
    <div className={cn('space-y-5', board && VIEWPORT_PAGE)}>
      <PageHeader
        title="Soporte"
        description="Consultas de estudiantes, las del portal y las de «No puedo entrar». Responder deja el ticket esperando al estudiante."
        actions={(
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" render={<Link to="/support/settings" />}><Settings aria-hidden="true" />Categorías y respuestas</Button>
            <ViewSwitch label="Vista de tickets" view={view} onChange={chooseView} />
          </div>
        )}
      />
      <FoldingFilters id="support-filters" className={cn('sm:grid-cols-2', board ? 'lg:grid-cols-4' : 'lg:grid-cols-5')}
        count={[!board && filters.status, filters.categoryId, filters.assignee, filters.source, filters.search.trim()].filter(Boolean).length}>
        {!board && <FilterSelect id="support-status" label="Estado" value={filters.status} items={STATUS_ITEMS} onChange={(value) => update({ status: value as SupportFilters['status'] })} />}
        <FilterSelect id="support-category" label="Categoría" value={filters.categoryId} items={categoryItems} onChange={(value) => update({ categoryId: value })} />
        <FilterSelect id="support-assignee" label="Responsable" value={filters.assignee} items={assigneeItems} onChange={(value) => update({ assignee: value })} />
        <FilterSelect id="support-source" label="Origen" value={filters.source} items={SOURCE_ITEMS} onChange={(value) => update({ source: value as SupportFilters['source'] })} />
        <div>
          <Label htmlFor="support-search">Buscar</Label>
          <Input id="support-search" type="search" value={filters.search} placeholder="Asunto, nombre o documento" onChange={(event) => update({ search: event.target.value })} />
        </div>
      </FoldingFilters>

      {!board && <GroupResolve chosen={chosen} onClear={clearChosen} />}
      {board && <SupportBoard filters={{ ...filters, status: '', search }} onOpen={open} />}
      {!board && tickets.isError && <Alert variant="error"><AlertTitle>{apiErrorMessage(tickets.error, 'No se pudieron cargar los tickets.')}</AlertTitle></Alert>}
      {board ? null : page && page.items.length === 0 ? (
        <EmptyState icon={LifeBuoy} title="No hay tickets con estos filtros" description="Aparecen cuando un estudiante escribe desde «Ayuda» o desde «No puedo entrar»." />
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
            <TableRow className="bg-muted/40 hover:bg-muted/40">
              <TableHead className="w-10 px-4">
                <Checkbox aria-label="Elegir las consultas sin sesión de esta página" checked={allChosen} disabled={selectable.length === 0}
                  onCheckedChange={(checked) => setChosen((current) => selectForGroup(current, selectable, checked))} />
              </TableHead>
              {HEADINGS.map((heading) => <TableHead key={heading} className="px-4">{heading}</TableHead>)}
            </TableRow>
          </TableHeader>
          <TableBody>
            {!page && !tickets.isError && <TableRow><TableCell colSpan={HEADINGS.length + 1} role="status" className="px-4 py-10 text-center text-muted-foreground">Cargando tickets…</TableCell></TableRow>}
            {page?.items.map((ticket) => {
              const who = requesterOf(ticket)
              return (
                <TableRow key={ticket.id} className="cursor-pointer" onClick={() => open(ticket.id)}>
                  <TableCell className="px-4 py-3" onClick={(event) => event.stopPropagation()}>
                    {canResolveInGroup(ticket) && (
                      <Checkbox aria-label={`Elegir la consulta ${ticket.id} de ${who.name}`} checked={chosen.has(ticket.id)}
                        onCheckedChange={(checked) => setChosen((current) => selectForGroup(current, [ticket], checked))} />
                    )}
                  </TableCell>
                  <TableCell className="px-4 py-3 whitespace-normal">
                    <button type="button" className="min-w-44 text-left font-medium text-foreground underline-offset-4 hover:underline wrap-break-word"
                      aria-label={`Abrir ticket ${ticket.id} de ${who.name}`} onClick={(event) => { event.stopPropagation(); open(ticket.id) }}>
                      {ticket.subject}
                    </button>
                    <p className="text-xs text-muted-foreground">#{ticket.id}</p>
                  </TableCell>
                  <TableCell className="px-4 py-3 whitespace-normal">
                    {who.name}<p className="text-xs text-muted-foreground">{who.document}</p>
                    {who.unverified && <Badge variant="warning" size="sm">Sin verificar</Badge>}
                  </TableCell>
                  <TableCell className="px-4 py-3 whitespace-normal">{ticket.category.name}</TableCell>
                  <TableCell className="px-4 py-3"><Badge variant="outline">{STATUS_LABELS[ticket.status]}</Badge></TableCell>
                  <TableCell className="px-4 py-3">
                    <span className="inline-flex items-center gap-1.5 text-sm"><AssigneeAvatar assignee={ticket.assignee} />{assigneeLabel(ticket.assignee)}</span>
                  </TableCell>
                  <TableCell className="px-4 py-3 text-muted-foreground">{formatImportTime(ticket.updated_at)}</TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </TableCard>
      )}
      <SupportTicketSheet ticketId={ticketId} onClose={() => open(null)} />
    </div>
  )
}
