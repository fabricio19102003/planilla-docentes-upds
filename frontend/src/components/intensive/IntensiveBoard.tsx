import { useAssignTicket, useHandleTicket, useIntensiveColumn } from '@/api/hooks/useIntensiveTickets'
import { BoardCard, BoardColumn, TicketBoard, type BoardFeedback, type BoardWords } from '@/components/shared/TicketBoard'
import { useTakenFrom } from '@/components/shared/useTakenFrom'
import { Badge } from '@/components/ui/badge'
import { toastManager } from '@/components/ui/toast'
import { useAuth } from '@/context/AuthContext'
import { formatDateInBolivia } from '@/lib/boliviaDates'
import type { StaffCourseStatus } from '@/lib/intensiveCourses'
import {
  INTENSIVE_COLUMN_LABELS, canDragTicket, heldText, intensiveColumns, intensiveDropAction, ticketPaymentBadge, ticketStatusView,
  type Ticket, type TicketFilters, type TicketStatus,
} from '@/lib/intensiveTickets'
import { formatImportTime } from '@/lib/reenrollmentState'
import { apiErrorMessage } from '@/lib/userCredentials'

const COLUMN_DOT: Record<TicketStatus, string> = {
  por_pagar: 'bg-info', pendiente: 'bg-warning', observada: 'bg-destructive', realizada: 'bg-success', anulada: 'bg-muted-foreground/50',
}
const PAYMENT_ACCENT: Record<Ticket['payment']['status'], string> = {
  pagado: 'bg-success', pendiente: 'bg-destructive', sin_control: 'bg-muted-foreground/40',
}
const WORDS: BoardWords = {
  count: (total) => `${total} solicitud(es)`, loading: 'Cargando solicitudes', empty: 'Sin solicitudes', error: 'No se pudo cargar la columna.',
}

function IntensiveCard({ ticket, onOpen }: { ticket: Ticket; onOpen: (id: number) => void }) {
  const { user } = useAuth()
  const assign = useAssignTicket()
  const name = ticket.student.full_name
  const payment = ticketPaymentBadge(ticket.payment)
  // «Pendiente» alone would read as the state of the request.
  const paymentLabel = ticket.payment.status === 'pendiente' ? 'Pago pendiente' : payment.label
  const held = heldText(ticket)
  const take = () => user && assign.mutate({ id: ticket.id, userId: user.id, expectedUserId: ticket.assignee?.id ?? null }, {
    onError: (error) => toastManager.add({ type: 'error', title: 'No se pudo tomar la solicitud', description: apiErrorMessage(error, 'Intenta de nuevo.'), timeout: 8000 }),
  })
  return (
    <BoardCard
      dragId={`enrollment-${ticket.id}`}
      row={ticket}
      draggable={canDragTicket(ticket)}
      label={`Solicitud ${ticket.id} de ${name}`}
      handleLabel={`Mover la solicitud ${ticket.id} de ${name}. Espacio para levantarla, flechas para elegir la columna y Espacio para soltarla.`}
      accent={{ className: PAYMENT_ACCENT[ticket.payment.status], title: paymentLabel }}
      number={`#${ticket.id}`}
      chip={<>{ticket.course.subject.code} · {ticket.course.term_code}</>}
      title={name}
      subtitle={ticket.student.document_number}
      onOpen={() => onOpen(ticket.id)}
      badges={<>
        <Badge variant={payment.variant} size="sm">{paymentLabel}</Badge>
        {held && <Badge variant="warning" size="sm">{held}</Badge>}
        {!held && ticket.status === 'por_pagar' && ticket.payment.status === 'pagado' && (
          <Badge variant="info" size="sm">{ticketStatusView(ticket.status, ticket.payment.status).label}</Badge>
        )}
        <Badge variant="outline" size="sm">{ticket.course.subject.name}</Badge>
      </>}
      assignee={ticket.assignee}
      take={(ticket.status === 'pendiente' || ticket.status === 'observada') && ticket.assignee === null && user
        ? { label: `Tomar la solicitud ${ticket.id} de ${name}`, pending: assign.isPending, onTake: take }
        : null}
      time={{ dateTime: ticket.enrolled_at, text: formatDateInBolivia(ticket.enrolled_at), title: formatImportTime(ticket.enrolled_at) }}
    />
  )
}

function IntensiveColumn({ status, filters, onOpen }: { status: TicketStatus; filters: TicketFilters; onOpen: (id: number) => void }) {
  const query = useIntensiveColumn(status, filters)
  return (
    <BoardColumn<Ticket> id={status} label={INTENSIVE_COLUMN_LABELS[status]} dot={COLUMN_DOT[status]} words={WORDS} query={query}>
      {(ticket) => <IntensiveCard key={ticket.id} ticket={ticket} onOpen={onOpen} />}
    </BoardColumn>
  )
}

/** One column per state of a request; a drop runs only what its sheet offers, and observing opens the sheet. */
export function IntensiveBoard({ filters, courses, showCancelled, onOpen }: {
  filters: TicketFilters
  /** Their status decides whether a request may be completed or reopened. */
  courses: { id: number; status: StaffCourseStatus }[] | undefined
  showCancelled: boolean
  onOpen: (id: number, observe?: boolean) => void
}) {
  const handle = useHandleTicket()
  const taken = useTakenFrom()
  const columns = intensiveColumns(showCancelled)

  const move = (ticket: Ticket, action: 'complete' | 'reopen', say: BoardFeedback) => {
    handle.mutate({ id: ticket.id, action }, {
      // A reopened request may still wait for its document: the server says where it landed.
      onSuccess: (result) => say.done([
        action === 'complete'
          ? `Solicitud #${ticket.id} marcada como realizada`
          : `Solicitud #${ticket.id} reabierta: queda en «${INTENSIVE_COLUMN_LABELS[result.status]}»`,
        taken.note(ticket.assignee),
      ].filter(Boolean).join('. ')),
      onError: (error) => say.refuse('No se pudo mover la solicitud', apiErrorMessage(error, 'Intenta de nuevo.')),
    })
  }

  const drop = (ticket: Ticket, target: TicketStatus, say: BoardFeedback) => {
    const courseStatus = courses?.find((course) => course.id === ticket.course.id)?.status
    const action = intensiveDropAction(ticket, target, courseStatus)
    if (action.kind === 'none') return say.announce('La solicitud sigue en la misma columna.')
    if (action.kind === 'refuse') return say.refuse('No se puede mover', action.reason)
    if (action.kind === 'observe') return onOpen(ticket.id, true)
    move(ticket, action.kind, say)
  }

  return (
    <TicketBoard<Ticket, TicketStatus>
      label="Tablero de solicitudes"
      columns={columns}
      moving={(ticket) => `Moviendo la solicitud ${ticket.id} de ${ticket.student.full_name}.`}
      preview={(ticket) => <>#{ticket.id} · {ticket.student.full_name}</>}
      onDrop={drop}
    >
      {columns.map((status) => <IntensiveColumn key={status} status={status} filters={filters} onOpen={onOpen} />)}
    </TicketBoard>
  )
}
