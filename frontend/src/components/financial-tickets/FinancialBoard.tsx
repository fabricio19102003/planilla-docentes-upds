import { useAssignFinancialTicket, useFinancialColumn } from '@/api/hooks/useFinancialTickets'
import { BoardCard, BoardColumn, TicketBoard, type BoardFeedback, type BoardWords } from '@/components/shared/TicketBoard'
import { useTakenFrom } from '@/components/shared/useTakenFrom'
import { Badge } from '@/components/ui/badge'
import { toastManager } from '@/components/ui/toast'
import { useAuth } from '@/context/AuthContext'
import { getTodayInBolivia } from '@/lib/boliviaDates'
import {
  FINANCIAL_COLUMNS, FINANCIAL_COLUMN_LABELS, financialColumnOf, financialDropAction, kindLabel, ticketAge, ticketSource,
  type FinancialColumn, type FinancialFilters, type FinancialTicket,
} from '@/lib/financialTickets'
import { formatImportTime } from '@/lib/reenrollmentState'
import { apiErrorMessage } from '@/lib/userCredentials'

const COLUMN_DOT: Record<FinancialColumn, string> = { por_atender: 'bg-warning', en_atencion: 'bg-info', resuelto: 'bg-success' }
const WORDS: BoardWords = {
  count: (total) => `${total} ticket(s)`, loading: 'Cargando tickets', empty: 'Sin tickets', error: 'No se pudo cargar la columna.',
}

function FinancialCard({ ticket, onOpen }: { ticket: FinancialTicket; onOpen: (id: number) => void }) {
  const { user } = useAuth()
  const assign = useAssignFinancialTicket()
  const name = ticket.student.full_name
  const take = () => user && assign.mutate({ id: ticket.id, userId: user.id, expectedUserId: ticket.assignee?.id ?? null }, {
    onError: (error) => toastManager.add({ type: 'error', title: 'No se pudo tomar el ticket', description: apiErrorMessage(error, 'Intenta de nuevo.'), timeout: 8000 }),
  })
  return (
    <BoardCard
      dragId={`ticket-${ticket.id}`}
      row={ticket}
      draggable
      label={`Ticket ${ticket.id} de ${name}`}
      handleLabel={`Mover el ticket ${ticket.id} de ${name}. Espacio para levantarlo, flechas para elegir la columna y Espacio para soltarlo.`}
      accent={{ className: ticket.status === 'abierto' ? 'bg-warning' : 'bg-success' }}
      number={`#${ticket.id}`}
      chip={ticketSource(ticket).label}
      title={name}
      subtitle={ticket.student.document_number}
      onOpen={() => onOpen(ticket.id)}
      badges={<Badge variant={ticket.status === 'abierto' ? 'warning' : 'outline'} size="sm">{kindLabel(ticket.kind)}</Badge>}
      assignee={ticket.assignee}
      take={financialColumnOf(ticket) === 'por_atender' && user
        ? { label: `Tomar el ticket ${ticket.id} de ${name}`, pending: assign.isPending, onTake: take }
        : null}
      time={{ dateTime: ticket.opened_at, text: ticketAge(ticket.opened_at, getTodayInBolivia()), title: `Abierto el ${formatImportTime(ticket.opened_at)}` }}
    />
  )
}

function FinancialColumnList({ column, filters, onOpen }: {
  column: FinancialColumn; filters: FinancialFilters; onOpen: (id: number) => void
}) {
  const query = useFinancialColumn(column, filters)
  return (
    <BoardColumn<FinancialTicket> id={column} label={FINANCIAL_COLUMN_LABELS[column]} dot={COLUMN_DOT[column]} words={WORDS} query={query}>
      {(ticket) => <FinancialCard key={ticket.id} ticket={ticket} onOpen={onOpen} />}
    </BoardColumn>
  )
}

/** Dropping takes or frees a ticket; closing it needs a reason and a decision, so «Resuelto» only opens it. */
export function FinancialBoard({ filters, onOpen }: { filters: FinancialFilters; onOpen: (id: number) => void }) {
  const { user } = useAuth()
  const assign = useAssignFinancialTicket()
  const taken = useTakenFrom()

  const move = (ticket: FinancialTicket, userId: number | null, done: string, say: BoardFeedback) => {
    const taking = userId === null ? {} : { expectedUserId: ticket.assignee?.id ?? null }
    assign.mutate({ id: ticket.id, userId, ...taking }, {
      onSuccess: () => say.done([done, taken.note(ticket.assignee, userId === null)].filter(Boolean).join('. ')),
      onError: (error) => say.refuse('No se pudo mover el ticket', apiErrorMessage(error, 'Intenta de nuevo.')),
    })
  }

  const drop = (ticket: FinancialTicket, target: FinancialColumn, say: BoardFeedback) => {
    const action = financialDropAction(financialColumnOf(ticket), target)
    if (action.kind === 'refuse') return say.refuse('No se puede mover', action.reason)
    if (action.kind === 'close') {
      say.announce(`Se abrió el ticket ${ticket.id}: para resolverlo, ciérralo con un motivo.`)
      return onOpen(ticket.id)
    }
    if (action.kind === 'take' && user) return move(ticket, user.id, `Ticket #${ticket.id} en atención`, say)
    if (action.kind === 'free') return move(ticket, null, `Ticket #${ticket.id} por atender`, say)
    say.announce('El ticket sigue en la misma columna.')
  }

  return (
    <TicketBoard<FinancialTicket, FinancialColumn>
      label="Tablero de tickets financieros"
      columns={FINANCIAL_COLUMNS}
      moving={(ticket) => `Moviendo el ticket ${ticket.id} de ${ticket.student.full_name}.`}
      preview={(ticket) => <>#{ticket.id} · {ticket.student.full_name}</>}
      onDrop={drop}
    >
      {FINANCIAL_COLUMNS.map((column) => <FinancialColumnList key={column} column={column} filters={filters} onOpen={onOpen} />)}
    </TicketBoard>
  )
}
