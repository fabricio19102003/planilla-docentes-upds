import { Inbox } from 'lucide-react'
import { useState } from 'react'

import { useIntensiveCourses } from '@/api/hooks/useIntensiveCourses'
import { useIntensiveStaff, useIntensiveTicketList } from '@/api/hooks/useIntensiveTickets'
import { IntensiveBoard } from '@/components/intensive/IntensiveBoard'
import { TermFilterSelect } from '@/components/intensive/TermFilterSelect'
import { TicketPaymentCell, TicketStatusBadge } from '@/components/intensive/TicketRow'
import { TicketSheet } from '@/components/intensive/TicketSheet'
import { AssigneeAvatar } from '@/components/reenrollment/TicketParts'
import { STICKY_HEAD, TicketsTable, TicketsViewport } from '@/components/reenrollment/TicketsViewport'
import { EmptyState } from '@/components/shared/EmptyState'
import { FoldingFilters } from '@/components/shared/FoldingFilters'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useDebouncedValue } from '@/hooks/use-debounced-value'
import { useIntensiveTerm } from '@/hooks/useIntensiveTerm'
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import {
  TICKET_PAGE_SIZE, emptyTicketFilters, ticketCourseItems, ticketPagination, withTicketFilter,
  type TicketFilters, type TicketPaymentStatus, type TicketStatus,
} from '@/lib/intensiveTickets'
import { assigneeLabel, type InboxView } from '@/lib/reenrollmentBoard'
import { formatImportTime } from '@/lib/reenrollmentState'
import { apiErrorMessage } from '@/lib/userCredentials'
import { cn } from '@/lib/utils'

const ALL = 'all'
const STATUS_ITEMS = [
  { value: ALL, label: 'Todos' },
  { value: 'pendiente', label: 'Pendientes' },
  { value: 'observada', label: 'Observadas' },
  { value: 'realizada', label: 'Realizadas' },
  { value: 'anulada', label: 'Anuladas' },
  { value: 'por_pagar', label: 'Esperando pago' },
]
const CANCELLED_ITEMS = [{ value: 'hide', label: 'Ocultar' }, { value: 'show', label: 'Mostrar' }]
const TABLE_HEADINGS = ['Estudiante', 'Curso', 'Estado', 'Pago', 'Responsable', 'Inscripción']
const PAYMENT_ITEMS = [
  { value: ALL, label: 'Todos' },
  { value: 'pagado', label: 'Pagado' },
  { value: 'pendiente', label: 'Pendiente' },
  { value: 'sin_control', label: 'Sin control' },
]

/** Pick of a filter list where «Todos» is the empty value. */
function FilterSelect({ id, label, value, items, onChange }: {
  id: string; label: string; value: string; items: { value: string; label: string }[]; onChange: (value: string) => void
}) {
  return (
    <div>
      <Label htmlFor={id}>{label}</Label>
      <Select value={value || ALL} items={items} onValueChange={(next) => onChange(!next || next === ALL ? '' : next)}>
        <SelectTrigger id={id}><SelectValue /></SelectTrigger>
        <SelectPopup>
          {items.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
        </SelectPopup>
      </Select>
    </div>
  )
}

/** Enrollment tickets of every course with the period, course, status, payment and assignee filters, paginated. */
export function TicketsPanel({ view }: { view: InboxView }) {
  const [term, setTerm] = useIntensiveTerm()
  const [filters, setFilters] = useState<TicketFilters>(() => ({ ...emptyTicketFilters(), term_code: term }))
  const [openTicket, setOpenTicket] = useState<{ id: number; observe: boolean } | null>(null)
  const [showCancelled, setShowCancelled] = useState(false)
  const board = view === 'board'
  const search = useDebouncedValue(filters.search, 250)
  const tickets = useIntensiveTicketList(filters, !board)
  const open = (id: number, observe = false) => setOpenTicket({ id, observe })
  const courses = useIntensiveCourses({ term_code: '', status: '' })
  const staff = useIntensiveStaff()
  // The period narrows the course list: a new period clears a course that no longer belongs to it.
  const update = (patch: Partial<TicketFilters>) => {
    if ('term_code' in patch) setTerm(patch.term_code ?? '')
    setFilters((current) => withTicketFilter(current, patch, courses.data))
  }
  const courseItems = ticketCourseItems(courses.data, filters.term_code)
  const assigneeItems = [
    { value: ALL, label: 'Todos' }, { value: 'me', label: 'Mis solicitudes' }, { value: 'none', label: 'Sin asignar' },
    ...(staff.data ?? []).map((member) => ({ value: String(member.id), label: member.full_name })),
  ]
  const page = board ? undefined : tickets.data
  const pagination = ticketPagination(filters.page, page?.page_size ?? TICKET_PAGE_SIZE, page?.total ?? 0)

  return (
    <div className="flex flex-col gap-4 lg:min-h-0 lg:flex-1">
      <FoldingFilters id="ticket-filters" className="sm:grid-cols-2 lg:grid-cols-3"
        count={[filters.course_id, !board && filters.status, filters.payment, filters.assignee, filters.search.trim()].filter(Boolean).length}>
        <TermFilterSelect id="ticket-filter-term" value={filters.term_code} courses={courses.data} onChange={(termCode) => update({ term_code: termCode })} />
        <FilterSelect id="ticket-filter-course" label="Curso" value={filters.course_id} items={courseItems} onChange={(value) => update({ course_id: value })} />
        {board ? (
          <div>
            <Label htmlFor="ticket-filter-cancelled">Anuladas</Label>
            <Select value={showCancelled ? 'show' : 'hide'} items={CANCELLED_ITEMS} onValueChange={(value) => setShowCancelled(value === 'show')}>
              <SelectTrigger id="ticket-filter-cancelled"><SelectValue /></SelectTrigger>
              <SelectPopup>{CANCELLED_ITEMS.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectPopup>
            </Select>
          </div>
        ) : <FilterSelect id="ticket-filter-status" label="Estado" value={filters.status} items={STATUS_ITEMS} onChange={(value) => update({ status: value as TicketStatus | '' })} />}
        <FilterSelect id="ticket-filter-payment" label="Pago" value={filters.payment} items={PAYMENT_ITEMS} onChange={(value) => update({ payment: value as TicketPaymentStatus | '' })} />
        <FilterSelect id="ticket-filter-assignee" label="Responsable" value={filters.assignee} items={assigneeItems} onChange={(value) => update({ assignee: value })} />
        <div>
          <Label htmlFor="ticket-filter-search">Estudiante</Label>
          <Input id="ticket-filter-search" value={filters.search} placeholder="Nombre o documento" onChange={(event) => update({ search: event.target.value })} />
        </div>
      </FoldingFilters>

      {board && <IntensiveBoard filters={{ ...filters, search }} courses={courses.data} showCancelled={showCancelled} onOpen={open} />}
      {!board && tickets.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(tickets.error, 'No se pudieron cargar las solicitudes.')}</AlertTitle></Alert>}
      {board ? null : page && page.items.length === 0 ? (
        <EmptyState illustration="empty-search" icon={Inbox} title="No hay solicitudes con estos filtros" description="Las inscripciones pagadas aparecen aquí. Las que esperan su pago se ven con el estado «Esperando pago»." />
      ) : (
        <TicketsViewport
          label="Solicitudes de cursos intensivos"
          footer={page && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="text-muted-foreground" role="status">{page.total} solicitud(es) · {pagination.label}</span>
              <span className="flex gap-2">
                <Button variant="outline" size="sm" disabled={!pagination.hasPrev} onClick={() => update({ page: filters.page - 1 })}>Anterior</Button>
                <Button variant="outline" size="sm" disabled={!pagination.hasNext} onClick={() => update({ page: filters.page + 1 })}>Siguiente</Button>
              </span>
            </div>
          )}
        >
          <TicketsTable className="min-w-[880px]">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                {TABLE_HEADINGS.map((heading) => <TableHead key={heading} className={cn('px-4', STICKY_HEAD)}>{heading}</TableHead>)}
              </TableRow>
            </TableHeader>
            <TableBody>
              {!page && !tickets.isError && <TableRow><TableCell colSpan={6} role="status" className="px-4 py-10 text-center text-muted-foreground">Cargando solicitudes…</TableCell></TableRow>}
              {page?.items.map((ticket) => (
                <TableRow key={ticket.id} className="cursor-pointer" onClick={() => open(ticket.id)}>
                  <TableCell className="px-4 py-3">
                    <button type="button" className="text-left font-medium text-foreground underline-offset-4 hover:underline" aria-label={`Abrir solicitud de ${ticket.student.full_name}`}
                      onClick={(event) => { event.stopPropagation(); open(ticket.id) }}>
                      {ticket.student.full_name}
                    </button>
                    <p className="text-xs text-muted-foreground">{ticket.student.document_number}</p>
                  </TableCell>
                  <TableCell className="px-4 py-3">
                    {ticket.course.subject.name}
                    <p className="text-xs text-muted-foreground">{ticket.course.subject.code} · {ticket.course.term_code}</p>
                  </TableCell>
                  <TableCell className="px-4 py-3"><TicketStatusBadge status={ticket.status} payment={ticket.payment.status} /></TableCell>
                  <TableCell className="px-4 py-3"><TicketPaymentCell payment={ticket.payment} /></TableCell>
                  <TableCell className="px-4 py-3">
                    <span className="inline-flex items-center gap-1.5 text-sm"><AssigneeAvatar assignee={ticket.assignee} />{assigneeLabel(ticket.assignee)}</span>
                  </TableCell>
                  <TableCell className="px-4 py-3 text-muted-foreground">{formatImportTime(ticket.enrolled_at)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </TicketsTable>
        </TicketsViewport>
      )}
      <TicketSheet ticketId={openTicket?.id ?? null} startObserving={openTicket?.observe ?? false} onClose={() => setOpenTicket(null)} />
    </div>
  )
}
