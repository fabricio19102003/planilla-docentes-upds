import { ArrowRightLeft, Check, Star } from 'lucide-react'
import { useState } from 'react'

import { useChangeMainGroup, useRequestGroups, type RequestDetail } from '@/api/hooks/useReenrollment'
import { ConfirmAlertDialog } from '@/components/shared/ConfirmAlertDialog'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  MAIN_GROUP_REASON_MAX, canChangeMainGroup, groupCodeShift, groupPickState, mainGroupChangeNotice, mainGroupChangeProblem,
  mainGroupChangeSummary, orderRequestGroups, requestGroupsSummary, type RequestGroup,
} from '@/lib/reenrollmentState'
import { apiErrorMessage } from '@/lib/userCredentials'
import { cn } from '@/lib/utils'

import { CapacityBar, TONES } from './TicketParts'

/** One group of the semester: its code and shift, the badge of the main group and its places. */
function GroupCard({ group, isMain }: { group: RequestGroup; isMain: boolean }) {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-base font-bold text-foreground">{groupCodeShift(group)}</p>
        {isMain && <Badge variant="info" size="sm" className="font-semibold"><Star aria-hidden className="fill-current" />Grupo principal</Badge>}
      </div>
      <CapacityBar group={group} />
    </>
  )
}

/**
 * The groups of the request's target semester with their places; the main group the student chose is highlighted.
 * Registro can change the main group of a pendiente, observada or realizada request: «Cambiar grupo» turns the tiles into
 * a choice (full groups stay disabled), asks the reason the student will read and confirms before calling the server.
 */
export function SemesterGroups({ request }: { request: Pick<RequestDetail, 'id' | 'status' | 'main_group' | 'items' | 'student'> }) {
  const groups = useRequestGroups(request.id)
  const change = useChangeMainGroup()
  const [changing, setChanging] = useState(false)
  const [picked, setPicked] = useState<number | null>(null)
  const [reason, setReason] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  if (groups.isError) return <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(groups.error, 'No se pudieron cargar los grupos del semestre.')}</AlertTitle></Alert>
  if (!groups.data) return <p role="status" className="text-sm text-muted-foreground">Cargando grupos del semestre…</p>
  const { groups: list, main_group_id: mainId, target_semester: semester } = groups.data
  const currentId = mainId ?? request.main_group.id
  // A group that filled up while the form was open can no longer be the choice.
  const target = list.find((group) => group.id === picked && groupPickState(group, currentId).selectable) ?? null
  const problem = mainGroupChangeProblem({ groupId: target?.id ?? null, currentGroupId: currentId, reason })
  const editable = canChangeMainGroup(request.status)

  const close = () => { setChanging(false); setPicked(null); setReason(''); setConfirming(false); change.reset() }
  const submit = () => {
    if (!target || problem) return
    change.mutate({ id: request.id, groupId: target.id, reason: reason.trim() }, {
      onSuccess: (result) => { setNotice(mainGroupChangeNotice(target.code, result.unassigned_items ?? [])); close() },
      onError: () => setConfirming(false),
    })
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold text-foreground">Semestre {semester} · <span className="font-normal text-muted-foreground">{requestGroupsSummary(list)}</span></p>
        {editable && !changing && (
          <Button size="sm" variant="outline" onClick={() => { setNotice(null); setChanging(true) }}>
            <ArrowRightLeft aria-hidden="true" />Cambiar grupo
          </Button>
        )}
      </div>
      {notice && <Alert variant="success" role="status"><AlertTitle>{notice}</AlertTitle></Alert>}
      <div role={changing ? 'radiogroup' : undefined} aria-label={changing ? 'Grupo nuevo' : undefined}>
        <ul className="grid gap-3 sm:grid-cols-2" aria-label="Grupos del semestre">
          {orderRequestGroups(list, mainId).map(({ group, isMain }) => {
            const pick = groupPickState(group, currentId)
            const chosen = target?.id === group.id
            return (
              <li
                key={group.id}
                aria-current={isMain ? 'true' : undefined}
                data-main={isMain ? '' : undefined}
                className={cn(
                  'rounded-xl border transition-[box-shadow,transform,border-color] duration-150 motion-reduce:transition-none',
                  isMain ? cn('ring-2 ring-info/40', TONES.info.tint) : 'bg-card',
                  changing && pick.selectable && 'hover:-translate-y-px hover:border-foreground/25 hover:shadow-md/8 motion-reduce:hover:translate-y-0',
                  chosen && 'border-primary/60 ring-2 ring-primary/40',
                )}
              >
                {changing ? (
                  <label
                    className={cn('relative block space-y-2.5 rounded-xl p-3 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-info/50', pick.selectable ? 'cursor-pointer' : 'cursor-not-allowed opacity-70')}
                    title={pick.reason ?? undefined}
                  >
                    <input
                      type="radio" name="main-group" className="peer sr-only" value={group.id}
                      checked={chosen} disabled={!pick.selectable} onChange={() => setPicked(group.id)}
                    />
                    <GroupCard group={group} isMain={isMain} />
                    {chosen && <Badge variant="success" size="sm" className="font-semibold"><Check aria-hidden />Grupo nuevo</Badge>}
                  </label>
                ) : (
                  <div className="space-y-2.5 p-3"><GroupCard group={group} isMain={isMain} /></div>
                )}
              </li>
            )
          })}
        </ul>
      </div>
      {changing && (
        <div className="space-y-3 rounded-xl border border-primary/25 bg-primary/5 p-3" role="group" aria-label="Cambiar el grupo principal">
          <p className="text-sm text-muted-foreground">
            Elige el grupo nuevo entre los que tienen cupos libres y escribe por qué lo cambias. El estudiante verá el motivo en su rematrícula.
          </p>
          <div className="space-y-1.5">
            <Label htmlFor="main-group-reason">Motivo del cambio</Label>
            <Textarea
              id="main-group-reason" value={reason} maxLength={MAIN_GROUP_REASON_MAX} aria-required="true" disabled={change.isPending}
              placeholder="Ej: El grupo T-02 se quedó sin cupos."
              onChange={(event) => setReason(event.target.value)}
            />
            <p className="flex justify-between gap-2 text-xs text-muted-foreground">
              <span>{problem ?? 'Todo listo para revisar el cambio.'}</span>
              <span className="tabular-nums">{reason.trim().length} / {MAIN_GROUP_REASON_MAX}</span>
            </p>
          </div>
          {change.isError && !confirming && (
            <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(change.error, 'No se pudo cambiar el grupo.')}</AlertTitle>
              <AlertDescription>Revisa los cupos y prueba de nuevo.</AlertDescription>
            </Alert>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" size="sm" onClick={close}>Cancelar</Button>
            <Button size="sm" disabled={problem !== null || change.isPending} onClick={() => { change.reset(); setConfirming(true) }}>Revisar cambio</Button>
          </div>
        </div>
      )}
      <ConfirmAlertDialog
        summary={confirming && target ? mainGroupChangeSummary({
          studentName: request.student.full_name, status: request.status, from: request.main_group, to: target, reason, items: request.items,
        }) : null}
        description="Revisa el cambio antes de confirmarlo."
        pending={change.isPending}
        onConfirm={submit}
        onCancel={() => setConfirming(false)}
      />
    </div>
  )
}
