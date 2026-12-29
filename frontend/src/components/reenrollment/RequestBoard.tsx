import { useAssignRequest, useBoardColumn, useHandleRequest } from '@/api/hooks/useReenrollment'
import { BoardCard, BoardColumn, TicketBoard, type BoardFeedback, type BoardWords } from '@/components/shared/TicketBoard'
import { useTakenFrom } from '@/components/shared/useTakenFrom'
import { Badge } from '@/components/ui/badge'
import { toastManager } from '@/components/ui/toast'
import { useAuth } from '@/context/AuthContext'
import { boardColumns, boardCompleteBlock, dropAction } from '@/lib/reenrollmentBoard'
import {
  formatImportTime, paymentBadge, planReviewBadge, requestStatus, type InboxFilters, type InboxRow, type RequestStatusValue,
} from '@/lib/reenrollmentState'
import { apiErrorMessage } from '@/lib/userCredentials'

import { PAYMENT_ACCENT } from './TicketParts'

const COLUMN_DOT: Record<RequestStatusValue, string> = {
  pendiente: 'bg-warning',
  observada: 'bg-destructive',
  realizada: 'bg-success',
  anulada: 'bg-muted-foreground/50',
}

const WORDS: BoardWords = {
  count: (total) => `${total} solicitud(es)`, loading: 'Cargando solicitudes', empty: 'Sin solicitudes', error: 'No se pudo cargar la columna.',
}

function RequestCard({ row, onOpen }: { row: InboxRow; onOpen: (id: number) => void }) {
  const payment = paymentBadge(row.payment.status)
  const { user } = useAuth()
  const assign = useAssignRequest()
  const take = () => user && assign.mutate({ id: row.id, userId: user.id }, {
    onError: (error) => toastManager.add({ type: 'error', title: 'No se pudo tomar la solicitud', description: apiErrorMessage(error, 'Intenta de nuevo.'), timeout: 8000 }),
  })
  return (
    <BoardCard
      dragId={`request-${row.id}`}
      row={row}
      draggable={row.status !== 'anulada'}
      label={`Solicitud ${row.id} de ${row.full_name}`}
      handleLabel={`Mover la solicitud ${row.id} de ${row.full_name}. Espacio para levantarla, flechas para elegir la columna y Espacio para soltarla.`}
      accent={{ className: PAYMENT_ACCENT[row.payment.status], title: payment.label }}
      number={`#${row.id}`}
      chip={<>Sem. {row.target_semester} · {row.main_group_code}</>}
      title={row.full_name}
      subtitle={row.document_number}
      onOpen={() => onOpen(row.id)}
      badges={<>
        <Badge variant={payment.variant} size="sm" title={row.payment.reasons.join('; ') || undefined}>{payment.label}</Badge>
        {planReviewBadge(row) && <Badge variant="warning" size="sm" title={row.review_reason ?? undefined}>{planReviewBadge(row)?.label}</Badge>}
        {row.status === 'anulada' && row.released_at && <Badge variant="outline" size="sm">Lugar liberado</Badge>}
        {row.is_foreign && <Badge variant="warning" size="sm">Extranjero</Badge>}
        {row.is_foreign && row.migration_regularizado === false && (row.status === 'pendiente' || row.status === 'observada') && <Badge variant="outline" size="sm">Migración pendiente</Badge>}
        {row.recursado_count > 0 && <Badge variant="error" size="sm">Recursado ({row.recursado_count})</Badge>}
        {row.unscheduled_count > 0 && row.status !== 'anulada' && <Badge variant="warning" size="sm">Horario por asignar ({row.unscheduled_count})</Badge>}
      </>}
      assignee={row.assignee}
      take={(row.status === 'pendiente' || row.status === 'observada') && row.assignee === null && user
        ? { label: `Tomar la solicitud ${row.id} de ${row.full_name}`, pending: assign.isPending, onTake: take }
        : null}
      time={{ dateTime: row.submitted_at, text: formatImportTime(row.submitted_at) }}
    />
  )
}

function RequestColumn({ windowId, status, filters, onOpen }: {
  windowId: number; status: RequestStatusValue; filters: InboxFilters; onOpen: (id: number) => void
}) {
  const column = useBoardColumn(windowId, status, filters)
  return (
    <BoardColumn<InboxRow> id={status} label={requestStatus(status).label} dot={COLUMN_DOT[status]} words={WORDS} query={column}>
      {(row) => <RequestCard key={row.id} row={row} onOpen={onOpen} />}
    </BoardColumn>
  )
}

/** One column per status; dropping a card runs the same transition as the request sheet. */
export function RequestBoard({ windowId, filters, showCancelled = true, onOpen }: {
  windowId: number
  filters: InboxFilters
  /** «Anulada» (the student's own cancellations) is a column only when asked for. */
  showCancelled?: boolean
  /** ``observe`` opens the sheet with the observation form already shown. */
  onOpen: (id: number, observe?: boolean) => void
}) {
  const handle = useHandleRequest()
  const taken = useTakenFrom()
  const columns = boardColumns(showCancelled)

  const move = (row: InboxRow, action: 'complete' | 'reopen', done: string, say: BoardFeedback) => {
    handle.mutate({ id: row.id, action }, {
      onSuccess: () => say.done([done, taken.note(row.assignee)].filter(Boolean).join('. ')),
      onError: (error) => say.refuse('No se pudo mover la solicitud', apiErrorMessage(error, 'Intenta de nuevo.')),
    })
  }

  const drop = (row: InboxRow, target: RequestStatusValue, say: BoardFeedback) => {
    const action = dropAction(row.status, target)
    if (action.kind === 'none') return say.announce('La solicitud sigue en la misma columna.')
    if (action.kind === 'refuse') return say.refuse('No se puede mover', action.reason)
    if (action.kind === 'observe') return onOpen(row.id, true)
    if (action.kind === 'reopen') return move(row, 'reopen', `Solicitud #${row.id} reabierta como pendiente`, say)
    const block = boardCompleteBlock(row)
    if (block) return say.refuse(`La solicitud #${row.id} no se puede marcar como realizada`, block)
    move(row, 'complete', `Solicitud #${row.id} marcada como realizada`, say)
  }

  return (
    <TicketBoard<InboxRow, RequestStatusValue>
      label="Tablero de solicitudes"
      columns={columns}
      moving={(row) => `Moviendo la solicitud ${row.id} de ${row.full_name}.`}
      preview={(row) => <>#{row.id} · {row.full_name}</>}
      onDrop={drop}
    >
      {columns.map((status) => <RequestColumn key={status} windowId={windowId} status={status} filters={filters} onOpen={onOpen} />)}
    </TicketBoard>
  )
}
