import { Plus } from 'lucide-react'
import { useState } from 'react'

import { useCreateStaffChange, useStaffChangeOptions } from '@/api/hooks/useEnrollmentChanges'
import { DisabledReason } from '@/components/shared/DisabledReason'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  CHANGE_REASON_MAX, changeBody, draftProblem, draftTarget, emptyDraft, groupCode, groupPickBlock, paidRetakes, targetsOf,
  type Change, type ChangeDraft, type ChangeKind, type ChangeOptions,
} from '@/lib/enrollmentChanges'
import { CHANGE_KIND_LABELS, CHANGE_STATUS, STAFF_DRAFT_PROBLEMS, changeLines, createChangeBlock, staffStillPaid } from '@/lib/enrollmentChangeStaff'
import { formatImportTime, groupCodeShift } from '@/lib/reenrollmentState'
import { apiErrorMessage } from '@/lib/userCredentials'
import { cn } from '@/lib/utils'

import { ChangeKindBadge } from './ChangeBoard'

const KINDS = Object.keys(CHANGE_KIND_LABELS) as ChangeKind[]
const CHOICE = 'flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2 text-sm has-checked:border-primary has-checked:bg-primary/8 has-disabled:cursor-not-allowed has-disabled:opacity-70'
const RADIO = 'mt-0.5 size-4 shrink-0 accent-primary'

function Fields({ options, draft, onChange }: { options: ChangeOptions; draft: ChangeDraft; onChange: (patch: Partial<ChangeDraft>) => void }) {
  if (draft.kind === 'retiro_materia') {
    const toggle = (code: string, on: boolean) => onChange({ codes: on ? [...draft.codes, code] : draft.codes.filter((item) => item !== code) })
    const stillPaid = staffStillPaid(paidRetakes(draft, options))
    return (
      <fieldset className="space-y-1.5">
        <legend className="mb-1 text-sm font-medium text-foreground">Materias que se retiran</legend>
        {options.withdrawable.map((subject) => (
          <label key={subject.code} className={CHOICE}>
            <Checkbox checked={draft.codes.includes(subject.code)} onCheckedChange={(on) => toggle(subject.code, Boolean(on))} />
            <span className="min-w-0">{subject.name} <span className="text-muted-foreground">({subject.code})</span></span>
          </label>
        ))}
        {stillPaid && <Alert variant="info" role="note"><AlertTitle>{stillPaid}</AlertTitle></Alert>}
      </fieldset>
    )
  }
  const targets = targetsOf(options)
  const { target } = draftTarget(draft, options)
  return (
    <>
      {targets.length > 1 && (
        <fieldset className="space-y-1.5">
          <legend className="mb-1 text-sm font-medium text-foreground">Qué se cambia</legend>
          {targets.map((item) => (
            <label key={item.id} className={CHOICE}>
              <input type="radio" name="staff-change-target" className={RADIO} checked={item.id === target.id} onChange={() => onChange({ targetId: item.id, groupId: null })} />
              <span>{item.name ?? 'Grupo principal'} <span className="text-muted-foreground">· ahora {groupCode(item.current) ?? 'por asignar'}</span></span>
            </label>
          ))}
        </fieldset>
      )}
      <fieldset className="space-y-1.5">
        <legend className="mb-1 text-sm font-medium text-foreground">Grupo nuevo</legend>
        {target.groups.map((group) => {
          const block = groupPickBlock(group, target.current)
          return (
            <label key={group.id} className={CHOICE}>
              <input type="radio" name="staff-change-group" className={RADIO} disabled={block !== null} checked={draft.groupId === group.id}
                onChange={() => onChange({ groupId: group.id })} />
              <span className="min-w-0 flex-1">
                <span className="font-semibold text-foreground">{groupCodeShift(group)}</span>
                {block === 'current' && <span className="text-muted-foreground"> · grupo actual</span>}
                {group.clashes.map((clash) => <span key={clash} className="block text-xs text-destructive-foreground">{clash}</span>)}
              </span>
              {group.places !== null && (
                <Badge variant={group.places > 0 ? 'success' : 'error'} size="sm" className="font-semibold">
                  {group.places > 0 ? `${group.places} ${group.places === 1 ? 'cupo libre' : 'cupos libres'}` : 'Lleno'}
                </Badge>
              )}
            </label>
          )
        })}
      </fieldset>
    </>
  )
}

/** The mutation lives above the form: a refusal refreshes the request, which may close it, and its text must stay. */
function CreateForm({ requestId, create, onDone }: { requestId: number; create: ReturnType<typeof useCreateStaffChange>; onDone: () => void }) {
  const options = useStaffChangeOptions(requestId)
  const [draft, setDraft] = useState(() => emptyDraft('cambio_grupo'))
  const change = (patch: Partial<ChangeDraft>) => { create.reset(); setDraft((current) => ({ ...current, ...patch })) }
  const problem = options.data ? draftProblem(draft, options.data) : null
  return (
    <form className="space-y-3 rounded-xl border border-primary/25 bg-primary/5 p-3" aria-label="Crear cambio" onSubmit={(event) => {
      event.preventDefault()
      if (options.data && !problem) create.mutate({ request_id: requestId, ...changeBody(draft, options.data) }, { onSuccess: onDone })
    }}>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Tipo de cambio">
        {KINDS.map((kind) => (
          <Button key={kind} type="button" size="sm" variant={draft.kind === kind ? 'default' : 'outline'} aria-pressed={draft.kind === kind}
            onClick={() => { create.reset(); setDraft((current) => ({ ...emptyDraft(kind), reason: current.reason })) }}>
            {CHANGE_KIND_LABELS[kind]}
          </Button>
        ))}
      </div>
      {options.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(options.error, 'No se pudieron cargar las opciones.')}</AlertTitle></Alert>}
      {!options.data && !options.isError && <p role="status" className="text-sm text-muted-foreground">Cargando opciones…</p>}
      {options.data && <Fields options={options.data} draft={draft} onChange={change} />}
      <div>
        <Label htmlFor="staff-change-reason">Motivo</Label>
        <Textarea id="staff-change-reason" value={draft.reason} maxLength={CHANGE_REASON_MAX} onChange={(event) => change({ reason: event.target.value })}
          placeholder="Ej: Lo pidió en ventanilla porque trabaja por las mañanas." />
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <p id="staff-change-problem" role="status" className={cn('mr-auto text-xs', problem === 'all' ? 'text-destructive-foreground' : 'text-muted-foreground')}>
          {problem ? STAFF_DRAFT_PROBLEMS[problem] : ''}
        </p>
        <Button type="button" variant="outline" size="sm" onClick={onDone}>Volver</Button>
        <Button type="submit" size="sm" disabled={!options.data || problem !== null} loading={create.isPending} aria-describedby="staff-change-problem">Guardar cambio</Button>
      </div>
    </form>
  )
}

/** The changes of a completed request inside its sheet: how each one ended and «Crear cambio» (enrollment-changes C12). */
export function RequestChanges({ requestId, changes, canCreate, onOpen }: {
  requestId: number
  changes: Change[]
  canCreate: boolean
  onOpen: (changeId: number) => void
}) {
  const [creating, setCreating] = useState(false)
  const create = useCreateStaffChange()
  const blocked = createChangeBlock(changes)
  return (
    <div className="space-y-3">
      {changes.length === 0 && <p className="text-sm text-muted-foreground">Sin cambios después de realizada.</p>}
      {changes.length > 0 && (
        <ul className="divide-y overflow-hidden rounded-lg border" aria-label="Cambios de la solicitud">
          {changes.map((change) => (
            <li key={change.id} className="space-y-1.5 px-3 py-2.5 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={CHANGE_STATUS[change.status].variant} size="sm">{CHANGE_STATUS[change.status].label}</Badge>
                <ChangeKindBadge kind={change.kind} />
                <span className="text-xs text-muted-foreground">{formatImportTime(change.resolved_at ?? change.created_at)}</span>
                <Button type="button" size="xs" variant="outline" className="ml-auto" aria-label={`Abrir el cambio ${change.id}`} onClick={() => onOpen(change.id)}>Abrir</Button>
              </div>
              <p className="font-medium text-foreground wrap-anywhere">{changeLines(change).join(' · ')}</p>
              {change.resolution_reason && <p className="text-muted-foreground wrap-anywhere">{change.resolution_reason}</p>}
            </li>
          ))}
        </ul>
      )}
      {canCreate && !creating && (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" size="sm" disabled={blocked !== null} aria-describedby={blocked ? 'create-change-block' : undefined} onClick={() => { create.reset(); setCreating(true) }}>
            <Plus aria-hidden="true" />Crear cambio
          </Button>
          <DisabledReason id="create-change-block">{blocked}</DisabledReason>
        </div>
      )}
      {creating && !blocked && <CreateForm requestId={requestId} create={create} onDone={() => setCreating(false)} />}
      {create.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(create.error, 'No se pudo crear el cambio.')}</AlertTitle></Alert>}
    </div>
  )
}
