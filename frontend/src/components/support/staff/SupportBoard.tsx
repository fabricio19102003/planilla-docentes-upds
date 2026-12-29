import { useAssignTicket, useMoveTicket, useSupportColumn } from '@/api/hooks/useSupport'
import { BoardCard, BoardColumn, TicketBoard, type BoardFeedback, type BoardWords } from '@/components/shared/TicketBoard'
import { useTakenFrom } from '@/components/shared/useTakenFrom'
import { Badge } from '@/components/ui/badge'
import { toastManager } from '@/components/ui/toast'
import { useAuth } from '@/context/AuthContext'
import { getTodayInBolivia } from '@/lib/boliviaDates'
import { ticketAge } from '@/lib/financialTickets'
import { formatImportTime } from '@/lib/reenrollmentState'
import type { TicketStatus } from '@/lib/support'
import { STATUS_LABELS, SUPPORT_COLUMNS, requesterOf, supportDropAction, type StaffTicketRow, type SupportFilters } from '@/lib/supportStaff'
import { apiErrorMessage } from '@/lib/userCredentials'

const COLUMN_DOT: Record<TicketStatus, string> = { nuevo: 'bg-warning', en_atencion: 'bg-info', esperando: 'bg-muted-foreground', resuelto: 'bg-success' }
const WORDS: BoardWords = {
  count: (total) => `${total} ticket(s)`, loading: 'Cargando tickets', empty: 'Sin tickets', error: 'No se pudo cargar la columna.',
}

function SupportCard({ ticket, onOpen }: { ticket: StaffTicketRow; onOpen: (id: number) => void }) {
  const { user } = useAuth()
  const assign = useAssignTicket()
  const who = requesterOf(ticket)
  const take = () => user && assign.mutate({ id: ticket.id, userId: user.id, expectedUserId: ticket.assignee?.id ?? null }, {
    onError: (error) => toastManager.add({ type: 'error', title: 'No se pudo tomar el ticket', description: apiErrorMessage(error, 'Intenta de nuevo.'), timeout: 8000 }),
  })
  return (
    <BoardCard
      dragId={`support-${ticket.id}`}
      row={ticket}
      draggable
      label={`Ticket ${ticket.id} de ${who.name}`}
      handleLabel={`Mover el ticket ${ticket.id} de ${who.name}. Espacio para levantarlo, flechas para elegir la columna y Espacio para soltarlo.`}
      accent={{ className: COLUMN_DOT[ticket.status] }}
      number={`#${ticket.id}`}
      chip={ticket.category.name}
      title={ticket.subject}
      subtitle={`${who.name} · ${who.document}`}
      onOpen={() => onOpen(ticket.id)}
      badges={who.unverified ? <Badge variant="warning" size="sm">Sin verificar</Badge> : <Badge variant="outline" size="sm">Portal</Badge>}
      assignee={ticket.assignee}
      take={ticket.status === 'nuevo' && user
        ? { label: `Tomar el ticket ${ticket.id} de ${who.name}`, pending: assign.isPending, onTake: take }
        : null}
      time={{ dateTime: ticket.updated_at, text: ticketAge(ticket.updated_at, getTodayInBolivia()), title: `Último movimiento: ${formatImportTime(ticket.updated_at)}` }}
    />
  )
}

function SupportColumn({ column, filters, onOpen }: { column: TicketStatus; filters: SupportFilters; onOpen: (id: number) => void }) {
  const query = useSupportColumn(column, filters)
  return (
    <BoardColumn<StaffTicketRow> id={column} label={STATUS_LABELS[column]} dot={COLUMN_DOT[column]} words={WORDS} query={query}>
      {(ticket) => <SupportCard key={ticket.id} ticket={ticket} onOpen={onOpen} />}
    </BoardColumn>
  )
}

/** A drop takes or frees a ticket; waiting and resolved ask for something to read, so they open it. */
export function SupportBoard({ filters, onOpen }: { filters: SupportFilters; onOpen: (id: number) => void }) {
  const move = useMoveTicket()
  const taken = useTakenFrom()

  const drop = (ticket: StaffTicketRow, target: TicketStatus, say: BoardFeedback) => {
    const action = supportDropAction(ticket.status, target)
    if (action === 'none') return say.announce('El ticket sigue en la misma columna.')
    if (action === 'open') {
      say.announce(`Se abrió el ticket ${ticket.id}: el estudiante tiene que leer algo, así que respóndele.`)
      return onOpen(ticket.id)
    }
    move.mutate({ id: ticket.id, status: action }, {
      onSuccess: () => say.done([`Ticket #${ticket.id}: ${STATUS_LABELS[action]}`, taken.note(ticket.assignee, action === 'nuevo')].filter(Boolean).join('. ')),
      onError: (error) => say.refuse('No se pudo mover el ticket', apiErrorMessage(error, 'Intenta de nuevo.')),
    })
  }

  return (
    <TicketBoard<StaffTicketRow, TicketStatus>
      label="Tablero de soporte"
      columns={SUPPORT_COLUMNS}
      moving={(ticket) => `Moviendo el ticket ${ticket.id} de ${requesterOf(ticket).name}.`}
      preview={(ticket) => <>#{ticket.id} · {ticket.subject}</>}
      onDrop={drop}
    >
      {SUPPORT_COLUMNS.map((column) => <SupportColumn key={column} column={column} filters={filters} onOpen={onOpen} />)}
    </TicketBoard>
  )
}
