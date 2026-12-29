import { AssigneeAvatar } from '@/components/reenrollment/TicketParts'
import { Badge } from '@/components/ui/badge'
import { ticketPaymentAmount, ticketPaymentBadge, ticketStatusView, type Ticket } from '@/lib/intensiveTickets'
import { assigneeLabel } from '@/lib/reenrollmentBoard'

export function TicketStatusBadge({ status, payment }: { status: Ticket['status']; payment: Ticket['payment']['status'] }) {
  const view = ticketStatusView(status, payment)
  return <Badge variant={view.variant}>{view.label}</Badge>
}

/** «Pagado», «Pendiente» or «Sin control» with the amount beside it when the server knows it. */
export function TicketPaymentCell({ payment }: { payment: Ticket['payment'] }) {
  const badge = ticketPaymentBadge(payment)
  const amount = ticketPaymentAmount(payment)
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <Badge variant={badge.variant}>{badge.label}</Badge>
      {amount && <span className="text-xs tabular-nums text-muted-foreground">{amount}</span>}
    </span>
  )
}

/** One enrolled student of a course: who, status, payment and assignee. Opens the ticket sheet; rows enter one after another. */
export function TicketRow({ ticket, onOpen, index = 0 }: { ticket: Ticket; onOpen: (ticketId: number) => void; index?: number }) {
  return (
    <li className="animate-fade-in-up" style={{ animationDuration: '0.3s', animationDelay: `${Math.min(index, 8) * 40}ms` }}>
      <button
        type="button" onClick={() => onOpen(ticket.id)} aria-label={`Abrir solicitud de ${ticket.student.full_name}`}
        className="flex w-full flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 py-2.5 text-left text-sm transition-[background-color,transform] hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring active:scale-[0.99] motion-reduce:transition-none motion-reduce:active:scale-100"
      >
        <span className="min-w-0">
          <span className="block font-medium text-foreground">{ticket.student.full_name}</span>
          <span className="block text-xs text-muted-foreground">{ticket.student.document_number}</span>
        </span>
        <span className="flex flex-wrap items-center gap-2">
          <TicketStatusBadge status={ticket.status} payment={ticket.payment.status} />
          <span className="inline-flex items-center gap-1.5"><span className="text-xs text-muted-foreground">Pago</span><TicketPaymentCell payment={ticket.payment} /></span>
          <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            <AssigneeAvatar assignee={ticket.assignee} />
            {assigneeLabel(ticket.assignee)}
          </span>
        </span>
      </button>
    </li>
  )
}
