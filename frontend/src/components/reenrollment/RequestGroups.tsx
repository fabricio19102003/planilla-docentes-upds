import { Star } from 'lucide-react'

import { useRequestGroups } from '@/api/hooks/useReenrollment'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { groupCodeShift, orderRequestGroups, requestGroupsSummary } from '@/lib/reenrollmentState'
import { apiErrorMessage } from '@/lib/userCredentials'
import { cn } from '@/lib/utils'

import { CapacityBar, TONES } from './TicketParts'

/** The groups of the request's target semester with their places; the main group the student chose is highlighted. */
export function SemesterGroups({ requestId }: { requestId: number }) {
  const groups = useRequestGroups(requestId)
  if (groups.isError) return <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(groups.error, 'No se pudieron cargar los grupos del semestre.')}</AlertTitle></Alert>
  if (!groups.data) return <p role="status" className="text-sm text-muted-foreground">Cargando grupos del semestre…</p>
  const { groups: list, main_group_id: mainId, target_semester: semester } = groups.data
  return (
    <div className="space-y-3">
      <p className="text-sm font-semibold text-foreground">Semestre {semester} · <span className="font-normal text-muted-foreground">{requestGroupsSummary(list)}</span></p>
      <ul className="grid gap-3 sm:grid-cols-2" aria-label="Grupos del semestre">
        {orderRequestGroups(list, mainId).map(({ group, isMain }) => (
          <li
            key={group.id}
            aria-current={isMain ? 'true' : undefined}
            data-main={isMain ? '' : undefined}
            className={cn(
              'space-y-2.5 rounded-xl border p-3',
              isMain ? cn('ring-2 ring-info/40', TONES.info.tint) : 'bg-card',
            )}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-base font-bold text-foreground">{groupCodeShift(group)}</p>
              {isMain && <Badge variant="info" size="sm" className="font-semibold"><Star aria-hidden className="fill-current" />Grupo principal</Badge>}
            </div>
            <CapacityBar group={group} />
          </li>
        ))}
      </ul>
    </div>
  )
}
