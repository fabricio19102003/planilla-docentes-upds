import { CalendarClock } from 'lucide-react'

import { useAssignItemGroup, useItemCandidates } from '@/api/hooks/useReenrollment'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  UNSCHEDULED_LABEL, blockLine, candidateDisabled, candidateLabel, groupCodeShift, itemGroupLabel, schedulingProgress,
  type ReenrollmentRequest, type RequestItem,
} from '@/lib/reenrollmentState'
import { apiErrorMessage } from '@/lib/userCredentials'

import { CapacityBadge, CapacityBar, CapacityMeter } from './TicketParts'

const NONE = 'none'

interface ItemRowProps {
  requestId: number
  item: RequestItem
  disabled: boolean
}

/** One recursado or pendiente subject: its assigned group (or «Por asignar») and a select of the groups Registro can give it. */
function ItemRow({ requestId, item, disabled }: ItemRowProps) {
  const candidates = useItemCandidates(requestId, item.id)
  const assign = useAssignItemGroup()
  const groups = candidates.data ?? []
  const options = [
    { value: NONE, label: UNSCHEDULED_LABEL },
    ...groups.map((group) => ({ value: String(group.id), label: candidateLabel(group) })),
  ]
  const selected = groups.find((group) => group.id === item.group?.id)
  const clash = groups.find((group) => group.selected)?.clash ?? null

  return (
    <li className="space-y-2.5 rounded-xl border bg-card p-3 shadow-xs/5" data-scheduled={item.group ? '' : undefined}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="font-bold text-foreground">{item.subject_name}</p>
          <p className="text-xs text-muted-foreground">
            {item.subject_code} · semestre {item.semester} · {item.kind === 'recursado' ? 'Recursado' : 'Pendiente'}
          </p>
        </div>
        <Badge variant={item.group ? 'success' : 'warning'}>{itemGroupLabel(item)}</Badge>
      </div>
      <Select<string> items={options} value={item.group ? String(item.group.id) : NONE}
        disabled={disabled || assign.isPending || candidates.isPending}
        onValueChange={(value) => {
          if (value === null) return
          assign.mutate({ requestId, itemId: item.id, groupId: value === NONE ? null : Number(value) })
        }}>
        <SelectTrigger aria-label={`Grupo de ${item.subject_name}`}>
          <SelectValue>
            {(value: string | null) => options.find((option) => option.value === value)?.label ?? UNSCHEDULED_LABEL}
          </SelectValue>
        </SelectTrigger>
        <SelectPopup>
          {options.map((option) => {
            const group = groups.find((entry) => String(entry.id) === option.value)
            return (
              <SelectItem key={option.value} value={option.value} disabled={group ? candidateDisabled(group) : false}>
                {group ? (
                  <span className="block w-full space-y-1.5">
                    <span className="flex items-center justify-between gap-3">
                      <span className="font-semibold">{groupCodeShift(group)}</span>
                      <CapacityBadge group={group} />
                    </span>
                    <CapacityMeter group={group} decorative />
                    {group.clash && <span className="block text-xs text-destructive-foreground">{group.clash}</span>}
                  </span>
                ) : option.label}
              </SelectItem>
            )
          })}
        </SelectPopup>
      </Select>
      {selected && <CapacityBar group={selected} label={`Cupos del grupo ${selected.code}`} />}
      {item.group && item.group.blocks.length > 0 && (
        <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <CalendarClock aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
          {(selected?.blocks ?? item.group.blocks).map(blockLine).join(' · ')}
        </p>
      )}
      {groups.length === 0 && !candidates.isPending && (
        <p className="text-xs text-muted-foreground">No hay grupos listos del semestre {item.semester} en este período.</p>
      )}
      {clash && <p className="text-xs text-destructive-foreground">{clash}</p>}
      {assign.isError && (
        <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(assign.error, 'No se pudo asignar el grupo.')}</AlertTitle></Alert>
      )}
    </li>
  )
}

interface RecursadoSchedulingProps {
  /** The request detail: only its id, status and items are read. */
  request: Pick<ReenrollmentRequest, 'id' | 'status' | 'items'>
}

/**
 * Registro assigns a group to every recursado and pendiente subject of the request; completing it needs all of them.
 * Standalone: mount it inside the request sheet. Read-only once the request is done or cancelled.
 */
export function RecursadoScheduling({ request }: RecursadoSchedulingProps) {
  if (request.items.length === 0) return null
  const closed = request.status === 'realizada' || request.status === 'anulada'
  return (
    <section aria-label="Materias de recursado y pendientes" className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold">Materias de recursado y pendientes</h3>
        <span className="text-xs text-muted-foreground">{schedulingProgress(request.items)}</span>
      </div>
      <ul className="space-y-2">
        {request.items.map((item) => <ItemRow key={item.id} requestId={request.id} item={item} disabled={closed} />)}
      </ul>
    </section>
  )
}
