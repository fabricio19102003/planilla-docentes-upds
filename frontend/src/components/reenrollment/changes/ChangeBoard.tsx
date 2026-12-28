import { ArrowRightLeft, MinusCircle } from 'lucide-react'

import { useAssignChange, useChangeColumn } from '@/api/hooks/useEnrollmentChanges'
import { BoardCard, BoardColumn, TicketBoard, type BoardFeedback, type BoardWords } from '@/components/shared/TicketBoard'
import { Badge } from '@/components/ui/badge'
import { toastManager } from '@/components/ui/toast'
import { useAuth } from '@/context/AuthContext'
import type { ChangeKind, ChangeStatus } from '@/lib/enrollmentChanges'
import {
  CHANGE_KIND_LABELS, CHANGE_KIND_VARIANTS, CHANGE_STATUS, changeColumns, changeDropAction, changeLines,
  type ChangeFilters, type ChangeRow,
} from '@/lib/enrollmentChangeStaff'
import { formatImportTime } from '@/lib/reenrollmentState'
import { apiErrorMessage } from '@/lib/userCredentials'

const COLUMN_DOT: Record<ChangeStatus, string> = {
  pendiente: 'bg-warning', realizado: 'bg-success', rechazado: 'bg-destructive', cancelado: 'bg-muted-foreground/50',
}
const ACCENT: Record<ChangeKind, string> = { cambio_grupo: 'bg-info', retiro_materia: 'bg-destructive' }
const WORDS: BoardWords = {
  count: (total) => `${total} cambio(s)`, loading: 'Cargando cambios', empty: 'Sin cambios', error: 'No se pudo cargar la columna.',
}

/** A group change and a withdrawal differ in colour, icon and words. */
export function ChangeKindBadge({ kind }: { kind: ChangeKind }) {
  const Icon = kind === 'cambio_grupo' ? ArrowRightLeft : MinusCircle
  return <Badge variant={CHANGE_KIND_VARIANTS[kind]} size="sm"><Icon aria-hidden="true" />{CHANGE_KIND_LABELS[kind]}</Badge>
}

function ChangeCard({ change, onOpen }: { change: ChangeRow; onOpen: (id: number) => void }) {
  const { user } = useAuth()
  const assign = useAssignChange()
  const name = change.student.full_name
  const take = () => user && assign.mutate({ id: change.id, userId: user.id }, {
    onError: (error) => toastManager.add({ type: 'error', title: 'No se pudo tomar el cambio', description: apiErrorMessage(error, 'Intenta de nuevo.'), timeout: 8000 }),
  })
  return (
    <BoardCard
      dragId={`change-${change.id}`}
      row={change}
      draggable={change.status === 'pendiente'}
      label={`Cambio ${change.id} de ${name}`}
      handleLabel={`Mover el cambio ${change.id} de ${name}. Espacio para levantarlo, flechas para elegir la columna y Espacio para soltarlo.`}
      accent={{ className: ACCENT[change.kind], title: CHANGE_KIND_LABELS[change.kind] }}
      number={`#${change.id}`}
      chip={`Solicitud #${change.request_id}`}
      title={name}
      subtitle={change.student.document_number}
      onOpen={() => onOpen(change.id)}
      badges={<>
        <ChangeKindBadge kind={change.kind} />
        <ul className="w-full space-y-0.5 text-xs font-semibold text-foreground">
          {changeLines(change).map((line) => <li key={line} className="wrap-anywhere">{line}</li>)}
        </ul>
      </>}
      assignee={change.assignee}
      take={change.status === 'pendiente' && change.assignee === null && user
        ? { label: `Tomar el cambio ${change.id} de ${name}`, pending: assign.isPending, onTake: take }
        : null}
      time={{ dateTime: change.created_at, text: formatImportTime(change.created_at) }}
    />
  )
}

function ChangeColumn({ windowId, status, filters, onOpen }: {
  windowId: number; status: ChangeStatus; filters: ChangeFilters; onOpen: (id: number) => void
}) {
  const query = useChangeColumn(windowId, status, filters)
  return (
    <BoardColumn<ChangeRow> id={status} label={CHANGE_STATUS[status].label} dot={COLUMN_DOT[status]} words={WORDS} query={query}>
      {(change) => <ChangeCard key={change.id} change={change} onOpen={onOpen} />}
    </BoardColumn>
  )
}

/** A drop never applies a change: it opens the sheet, where Registro confirms or writes the reason. */
export function ChangeBoard({ windowId, filters, showCancelled, onOpen }: {
  windowId: number
  filters: ChangeFilters
  showCancelled: boolean
  /** `reject` opens the sheet with the refusal form already shown. */
  onOpen: (id: number, reject?: boolean) => void
}) {
  const columns = changeColumns(showCancelled)
  const drop = (change: ChangeRow, target: ChangeStatus, say: BoardFeedback) => {
    const action = changeDropAction(change.status, target)
    if (action.kind === 'none') return say.announce('El cambio sigue en la misma columna.')
    if (action.kind === 'refuse') return say.refuse('No se puede mover', action.reason)
    say.announce(action.kind === 'complete'
      ? `Se abrió el cambio ${change.id}: confírmalo para marcarlo como realizado.`
      : `Se abrió el cambio ${change.id}: escribe el motivo para rechazarlo.`)
    onOpen(change.id, action.kind === 'reject')
  }
  return (
    <TicketBoard<ChangeRow, ChangeStatus>
      label="Tablero de cambios"
      columns={columns}
      moving={(change) => `Moviendo el cambio ${change.id} de ${change.student.full_name}.`}
      preview={(change) => <>#{change.id} · {change.student.full_name}</>}
      onDrop={drop}
    >
      {columns.map((status) => <ChangeColumn key={status} windowId={windowId} status={status} filters={filters} onOpen={onOpen} />)}
    </TicketBoard>
  )
}
