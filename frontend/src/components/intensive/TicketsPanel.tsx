import { Inbox } from 'lucide-react'
import { useState } from 'react'

import { useIntensiveCourses } from '@/api/hooks/useIntensiveCourses'
import { useIntensiveStaff, useIntensiveTicketList } from '@/api/hooks/useIntensiveTickets'
import { TicketPaymentCell, TicketStatusBadge } from '@/components/intensive/TicketRow'
import { TicketSheet } from '@/components/intensive/TicketSheet'
import { AssigneeAvatar } from '@/components/reenrollment/TicketParts'
import { EmptyState } from '@/components/shared/EmptyState'
import { TableCard } from '@/components/shared/TableCard'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import {
  TICKET_PAGE_SIZE, emptyTicketFilters, ticketPagination, withTicketFilter,
  type TicketFilters, type TicketPaymentStatus, type TicketStatus,
} from '@/lib/intensiveTickets'
import { assigneeLabel } from '@/lib/reenrollmentBoard'
import { formatImportTime } from '@/lib/reenrollmentState'
import { apiErrorMessage } from '@/lib/userCredentials'

const ALL = 'all'
const STATUS_ITEMS = [
  { value: ALL, label: 'Todos' },
  { value: 'pendiente', label: 'Pendientes' },
  { value: 'observada', label: 'Observadas' },
  { value: 'realizada', label: 'Realizadas' },
  { value: 'anulada', label: 'Anuladas' },
]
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
export function TicketsPanel() {
  const [filters, setFilters] = useState<TicketFilters>(emptyTicketFilters)
  const [openTicket, setOpenTicket] = useState<number | null>(null)
  const tickets = useIntensiveTicketList(filters)
  const courses = useIntensiveCourses({ term_code: '', status: '' })
  const staff = useIntensiveStaff()
  const update = (patch: Partial<TicketFilters>) => setFilters((current) => withTicketFilter(current, patch))
  const term = filters.term_code.trim().toUpperCase()

  const courseItems = [
    { value: ALL, label: 'Todos los cursos' },
    ...(courses.data ?? []).filter((course) => !term || course.term_code.toUpperCase().startsWith(term))
      .map((course) => ({ value: String(course.id), label: `${course.subject.code} · ${course.term_code}` })),
  ]
  const assigneeItems = [
    { value: ALL, label: 'Todos' }, { value: 'me', label: 'Mis solicitudes' }, { value: 'none', label: 'Sin asignar' },
    ...(staff.data ?? []).map((member) => ({ value: String(member.id), label: member.full_name })),
  ]
  const page = tickets.data
  const pagination = ticketPagination(filters.page, page?.page_size ?? TICKET_PAGE_SIZE, page?.total ?? 0)

  return (
    <div className="space-y-4">
      <div className="grid gap-3 rounded-lg border p-4 sm:grid-cols-2 lg:grid-cols-3" role="search">
        <div>
          <Label htmlFor="ticket-filter-term">Período</Label>
          <Input id="ticket-filter-term" value={filters.term_code} placeholder="VER/2027" onChange={(event) => update({ term_code: event.target.value.toUpperCase() })} />
        </div>
        <FilterSelect id="ticket-filter-course" label="Curso" value={filters.course_id} items={courseItems} onChange={(value) => update({ course_id: value })} />
        <FilterSelect id="ticket-filter-status" label="Estado" value={filters.status} items={STATUS_ITEMS} onChange={(value) => update({ status: value as TicketStatus | '' })} />
        <FilterSelect id="ticket-filter-payment" label="Pago" value={filters.payment} items={PAYMENT_ITEMS} onChange={(value) => update({ payment: value as TicketPaymentStatus | '' })} />
        <FilterSelect id="ticket-filter-assignee" label="Responsable" value={filters.assignee} items={assigneeItems} onChange={(value) => update({ assignee: value })} />
        <div>
          <Label htmlFor="ticket-filter-search">Estudiante</Label>
          <Input id="ticket-filter-search" value={filters.search} placeholder="Nombre o documento" onChange={(event) => update({ search: event.target.value })} />
        </div>
      </div>

      {tickets.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(tickets.error, 'No se pudieron cargar las solicitudes.')}</AlertTitle></Alert>}
      {page && page.items.length === 0 ? (
        <EmptyState illustration="empty-search" icon={Inbox} title="No hay solicitudes con estos filtros" description="Las inscripciones de los estudiantes a los cursos intensivos aparecen aquí." />
      ) : (
        <TableCard
          tableClassName="min-w-[880px]"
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
          <TableHeader>
            <TableRow className="bg-muted/40 hover:bg-muted/40">
              <TableHead className="px-4">Estudiante</TableHead>
              <TableHead className="px-4">Curso</TableHead>
              <TableHead className="px-4">Estado</TableHead>
              <TableHead className="px-4">Pago</TableHead>
              <TableHead className="px-4">Responsable</TableHead>
              <TableHead className="px-4">Inscripción</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {!page && !tickets.isError && <TableRow><TableCell colSpan={6} role="status" className="px-4 py-10 text-center text-muted-foreground">Cargando solicitudes…</TableCell></TableRow>}
            {page?.items.map((ticket) => (
              <TableRow key={ticket.id} className="cursor-pointer" onClick={() => setOpenTicket(ticket.id)}>
                <TableCell className="px-4 py-3">
                  <button type="button" className="text-left font-medium text-foreground underline-offset-4 hover:underline" aria-label={`Abrir solicitud de ${ticket.student.full_name}`}
                    onClick={(event) => { event.stopPropagation(); setOpenTicket(ticket.id) }}>
                    {ticket.student.full_name}
                  </button>
                  <p className="text-xs text-muted-foreground">{ticket.student.document_number}</p>
                </TableCell>
                <TableCell className="px-4 py-3">
                  {ticket.course.subject.name}
                  <p className="text-xs text-muted-foreground">{ticket.course.subject.code} · {ticket.course.term_code}</p>
                </TableCell>
                <TableCell className="px-4 py-3"><TicketStatusBadge status={ticket.status} /></TableCell>
                <TableCell className="px-4 py-3"><TicketPaymentCell payment={ticket.payment} /></TableCell>
                <TableCell className="px-4 py-3">
                  <span className="inline-flex items-center gap-1.5 text-sm"><AssigneeAvatar assignee={ticket.assignee} />{assigneeLabel(ticket.assignee)}</span>
                </TableCell>
                <TableCell className="px-4 py-3 text-muted-foreground">{formatImportTime(ticket.enrolled_at)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </TableCard>
      )}
      <TicketSheet ticketId={openTicket} onClose={() => setOpenTicket(null)} />
    </div>
  )
}
