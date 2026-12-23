import { useMemo, useState } from 'react'
import { TriangleAlert } from 'lucide-react'

import { useBatchBlocksPreview } from '@/api/hooks/useSchedulePlanner'
import type { ScheduleWeekday } from '@/api/types'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogDescription, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  buildCopyEntries,
  copyAvailability,
  copyBatch,
  copyDayLabel,
  copyTargetGroups,
  entriesToCreate,
  firstFreeClassroom,
  plannerErrorMessage,
  previewCopies,
  resolveCopyChecks,
  retryEntries,
  WEEKDAY_NAMES,
  withoutTeacherReason,
} from '@/lib/schedulePlannerBulk'
import type { CopyEntry, CopyMode, CopyResolution } from '@/lib/schedulePlannerBulk'
import { SCHEDULE_WEEKDAYS } from '@/lib/schedulePlannerState'
import { cn } from '@/lib/utils'

import { contextOf } from './plannerUi'
import type { PlannerData } from './plannerUi'
import type { BulkActions } from './useBulkActions'

interface CopyBlocksDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  data: PlannerData
  blockIds: number[]
  /** `after` duplicates each block right after itself; `days` copies it to the days the person picks. */
  mode: 'after' | 'days'
  actions: Pick<BulkActions, 'copyBlocks'>
  /** The alternative offered when the activity has no hours left: move the blocks instead of copying them. */
  onMoveInstead: (blockIds: number[]) => void
  onDone: () => void
}

export function CopyBlocksDialog({ open, onOpenChange, ...rest }: CopyBlocksDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="sm:max-w-xl">
        <CopyBody {...rest} onClose={() => onOpenChange(false)} />
      </DialogPopup>
    </Dialog>
  )
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

function entryLabel(entry: CopyEntry, several: boolean, otherGroup: boolean) {
  const parts = [`${capitalize(WEEKDAY_NAMES[entry.weekday])} ${entry.start_time}–${entry.end_time}`]
  if (several) parts.push(`${entry.source.offering.subject.name} · ${entry.source.group.code}`)
  if (otherGroup) parts.push(`grupo ${entry.group.code}`)
  return parts.join(' · ')
}

function CopyBody({ data, blockIds, mode, actions, onMoveInstead, onDone, onClose }: Omit<CopyBlocksDialogProps, 'open' | 'onOpenChange'> & { onClose: () => void }) {
  const sources = useMemo(() => data.blocks.filter((block) => blockIds.includes(block.id)), [data.blocks, blockIds])
  const single = sources.length === 1 ? sources[0] : null
  const context = useMemo(() => contextOf(data), [data])
  const [target, setTarget] = useState<'same' | 'other'>('same')
  const [groupId, setGroupId] = useState<number | null>(null)
  const [weekdays, setWeekdays] = useState<ScheduleWeekday[]>([])
  // What the person picked in the classroom list; until then the default is the block's own room, or (for another group) a free one.
  const [pickedRoom, setPickedRoom] = useState<number | null>(null)
  const [keepTeacher, setKeepTeacher] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const availability = useMemo(() => copyAvailability(sources, data.blocks), [sources, data.blocks])
  const sameGroup = sources.length > 0 && sources.every((block) => block.group_id === sources[0].group_id)
  const otherGroups = useMemo(
    () => (sameGroup ? copyTargetGroups(sources[0], data.groups) : []),
    [sameGroup, sources, data.groups],
  )
  const groupAvailability = useMemo(() => Object.fromEntries(otherGroups.map((group) => [
    group.id,
    copyAvailability(sources.map((block) => ({ ...block, group_id: group.id, group })), data.blocks),
  ])), [otherGroups, sources, data.blocks])
  const hasTeacher = sources.some((block) => data.currentAssignments[block.id])

  const sourceDay = single?.weekday
  const freeRoom = useMemo(() => {
    if (!single || target !== 'other' || groupId === null) return null
    const days = weekdays.length || !sourceDay ? weekdays : [sourceDay]
    return firstFreeClassroom({ source: single, weekdays: days, groupId, classrooms: data.classrooms, groups: data.groups, context })
  }, [single, target, groupId, weekdays, sourceDay, data.classrooms, data.groups, context])
  // The block's own room always clashes with the block when copying to another group on the same day, so that default is never offered.
  const classroomId = pickedRoom ?? (target === 'other' ? freeRoom : single?.classroom_id ?? null)

  const explain = target === 'same' && !availability.canCopy
  const pickingDays = mode === 'days' || target === 'other'
  const ready = !explain && (target === 'same' || (groupId !== null && groupAvailability[groupId]?.canCopy))
  const needsRoom = pickingDays && single !== null && classroomId === null
  const roomItems = data.classrooms.map((room) => ({ value: String(room.id), label: `${room.code}${room.id === single?.classroom_id ? ' (la del bloque)' : ''}` }))
  const { assignmentsByBlock, referenceDate, groups, classrooms } = data
  const entries = useMemo(() => {
    if (!ready || needsRoom) return []
    const copyMode: CopyMode = !pickingDays
      ? { kind: 'after' }
      : {
        kind: 'days',
        weekdays,
        groupId: target === 'other' && groupId !== null ? groupId : undefined,
        classroomId: single && classroomId !== null && classroomId !== single.classroom_id ? classroomId : undefined,
      }
    return buildCopyEntries({ sources, mode: copyMode, keepTeacher, assignmentsByBlock, referenceDate, groups, classrooms })
  }, [ready, needsRoom, pickingDays, weekdays, target, groupId, single, classroomId, sources, keepTeacher, assignmentsByBlock, referenceDate, groups, classrooms])
  const clientChecks = useMemo(() => previewCopies(entries, context), [entries, context])

  const first = useBatchBlocksPreview(data.draft.id, entries.length ? copyBatch(entries, referenceDate, true) : null)
  const retry = useMemo(() => (first.data ? retryEntries(entries, first.data) : null), [first.data, entries])
  const second = useBatchBlocksPreview(data.draft.id, retry?.indexes.length ? copyBatch(retry.entries, referenceDate, true) : null)
  const checkFailed = first.isError || second.isError
  const resolutions: CopyResolution[] | null = first.data && !checkFailed
    ? resolveCopyChecks(entries, first.data, retry?.indexes.length && second.data ? { indexes: retry.indexes, result: second.data } : undefined, clientChecks)
    : null
  const toCreate = resolutions ? entriesToCreate(resolutions) : []
  const failed = resolutions?.filter((item) => item.status === 'failed') ?? []
  const withoutTeacher = resolutions?.filter((item) => item.status === 'ok_without_teacher') ?? []
  const checking = !checkFailed && (first.isFetching || second.isFetching || resolutions?.some((item) => item.status === 'checking'))

  const submit = async () => {
    setError(null)
    setBusy(true)
    try {
      const day = copyDayLabel
      const reasons = withoutTeacher.map((item) => withoutTeacherReason(item.message ?? ''))
      // With a single copy the toast title already carries the reason.
      const detailWithoutTeacher = withoutTeacher.length && toCreate.length > 1
      const description = [
        `Quedaron en: ${toCreate.map(day).join(', ')}.`,
        detailWithoutTeacher ? `Sin docente: ${withoutTeacher.map((item) => `${day(item.entry)} (${withoutTeacherReason(item.message ?? '')})`).join('; ')}.` : '',
        failed.length ? `No se crearon: ${failed.map((item) => `${day(item.entry)} (${item.message})`).join('; ')}.` : '',
      ].filter(Boolean).join(' ')
      await actions.copyBlocks(toCreate, description, reasons)
      onDone()
      onClose()
    } catch (caught) { setError(plannerErrorMessage(caught)) } finally { setBusy(false) }
  }

  const title = mode === 'after' ? (single ? 'Duplicar bloque' : `Duplicar ${sources.length} bloques`) : 'Copiar a otro día'
  const subject = single ? `${single.offering.subject.name} · ${single.group.code} · ${single.start_time.slice(0, 5)}–${single.end_time.slice(0, 5)}` : `${sources.length} bloques seleccionados`

  return (
    <>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{subject}</DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="flex flex-col gap-4">
          {explain ? (
            <>
              <Alert variant="warning">
                <TriangleAlert aria-hidden="true" />
                <AlertTitle>No se puede copiar en este grupo</AlertTitle>
                <AlertDescription>
                  <ul className="list-disc pl-4">
                    {availability.blocked.map((item) => <li key={item.blockId}>{item.message}</li>)}
                  </ul>
                </AlertDescription>
              </Alert>
              <p className="text-sm text-muted-foreground">
                {otherGroups.length
                  ? 'Puedes copiarlo a otro grupo del mismo semestre, o moverlo en vez de copiarlo.'
                  : 'No hay otro grupo del mismo semestre para copiarlo. Puedes moverlo en vez de copiarlo.'}
              </p>
              <div className="flex flex-wrap justify-end gap-2">
                <Button type="button" variant="outline" onClick={onClose}>Cancelar</Button>
                <Button type="button" variant="outline" onClick={() => onMoveInstead(blockIds)}>Mover en vez de copiar</Button>
                <Button
                  type="button"
                  disabled={!otherGroups.length}
                  onClick={() => {
                    setTarget('other')
                    setWeekdays([...new Set(sources.map((block) => block.weekday))])
                  }}
                >
                  Copiar a otro grupo
                </Button>
              </div>
            </>
          ) : (
            <>
              {target === 'other' && (
                <fieldset className="flex flex-col gap-2">
                  <legend className="mb-1 text-sm font-medium">Grupo al que se copia</legend>
                  {otherGroups.map((group) => {
                    const state = groupAvailability[group.id]
                    return (
                      <label key={group.id} className={cn('flex cursor-pointer items-start gap-3 rounded-lg border bg-popover p-3', groupId === group.id && 'border-primary ring-1 ring-primary', !state?.canCopy && 'cursor-not-allowed opacity-70')}>
                        <input type="radio" name="copy-group" className="mt-1 size-4" checked={groupId === group.id} disabled={!state?.canCopy} onChange={() => setGroupId(group.id)} />
                        <span className="text-sm">
                          <span className="block font-semibold">Grupo {group.code}</span>
                          {state?.canCopy
                            ? <span className="text-muted-foreground">Tiene horas libres para este bloque.</span>
                            : <span className="text-destructive-foreground">{state?.blocked[0]?.message}</span>}
                        </span>
                      </label>
                    )
                  })}
                </fieldset>
              )}
              {pickingDays && (
                <fieldset>
                  <legend className="mb-1 text-sm font-medium">{target === 'other' ? 'Días' : 'Copiar a'}</legend>
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                    {SCHEDULE_WEEKDAYS.map((day) => {
                      const own = target === 'same' && sources.every((block) => block.weekday === day.value)
                      const on = weekdays.includes(day.value)
                      return (
                        <Button
                          key={day.value}
                          type="button"
                          variant="outline"
                          aria-pressed={on}
                          disabled={own}
                          title={own ? 'Es el día del bloque original' : undefined}
                          className={cn('max-lg:min-h-11', on && 'border-primary bg-primary/10 text-tone-primary-foreground')}
                          onClick={() => setWeekdays((current) => (on ? current.filter((item) => item !== day.value) : [...current, day.value]))}
                        >
                          {day.label.slice(0, 3)}
                        </Button>
                      )
                    })}
                  </div>
                </fieldset>
              )}
              {pickingDays && single && (
                <div>
                  <Label htmlFor="copy-classroom">Aula de las copias</Label>
                  <Select value={classroomId === null ? null : String(classroomId)} items={roomItems} onValueChange={(value) => { if (value) setPickedRoom(Number(value)) }}>
                    <SelectTrigger id="copy-classroom" className="mt-1"><SelectValue placeholder="Elige un aula libre" /></SelectTrigger>
                    <SelectPopup>
                      {roomItems.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
                    </SelectPopup>
                  </Select>
                </div>
              )}
              {hasTeacher && (
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={keepTeacher} onCheckedChange={(checked) => setKeepTeacher(Boolean(checked))} />
                  Mantener al docente en las copias
                </label>
              )}
              {entries.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {needsRoom
                    ? 'Ningún aula está libre en ese horario. Elige un aula libre para ver si se puede copiar.'
                    : target === 'other' && groupId === null ? 'Elige el grupo y uno o más días para ver si el horario está libre.' : 'Elige uno o más días para ver si el horario está libre.'}
                </p>
              ) : (
                <ul aria-live="polite" className="divide-y rounded-lg border text-sm">
                  {entries.map((entry, index) => {
                    const resolution = resolutions?.[index]
                    const client = clientChecks[index]
                    return (
                      <li key={entry.key} className="flex flex-col gap-1 p-3">
                        <span className="font-semibold">{entryLabel(entry, sources.length > 1, target === 'other')}</span>
                        {resolution?.status === 'ok' && (
                          <span className="flex flex-wrap items-center gap-2"><StatusBadge tone="success">Libre</StatusBadge>{entry.teacher ? `Con ${entry.teacher.teacher_name}` : 'Sin docente, como el original'}</span>
                        )}
                        {resolution?.status === 'ok_without_teacher' && (
                          <span className="flex flex-wrap items-center gap-2">
                            <StatusBadge tone="warning">Se crea sin docente</StatusBadge>
                            <span className="text-muted-foreground">{withoutTeacherReason(resolution.message ?? '')}</span>
                          </span>
                        )}
                        {resolution?.status === 'failed' && (
                          <>
                            <span className="flex flex-wrap items-center gap-2"><StatusBadge tone="destructive">No se puede crear</StatusBadge>Se omite esta copia.</span>
                            <span className="text-destructive-foreground">{resolution.message}</span>
                          </>
                        )}
                        {(!resolution || resolution.status === 'checking') && (
                          client && !client.ok
                            ? <span className="text-destructive-foreground">{client.problems.map((problem) => problem.message).join(' ')}</span>
                            : <span className="text-muted-foreground">Comprobando…</span>
                        )}
                      </li>
                    )
                  })}
                </ul>
              )}
              {checkFailed && <p role="alert" className="rounded-md border border-destructive/32 bg-destructive/4 p-3 text-sm text-destructive-foreground">{plannerErrorMessage(first.error ?? second.error)} No se pudo comprobar el horario; prueba de nuevo.</p>}
              {error && <p role="alert" className="rounded-md border border-destructive/32 bg-destructive/4 p-3 text-sm text-destructive-foreground">{error}</p>}
              <div className="flex flex-wrap items-center justify-end gap-2">
                {failed.length > 0 && <span className="mr-auto text-xs text-muted-foreground">{failed.length === 1 ? '1 copia no se puede crear y se omite.' : `${failed.length} copias no se pueden crear y se omiten.`}</span>}
                <Button type="button" variant="outline" onClick={onClose}>Cancelar</Button>
                <Button type="button" disabled={!resolutions || checking || toCreate.length === 0 || busy} onClick={() => void submit()}>
                  {busy ? 'Creando…' : toCreate.length === 1 ? 'Crear 1 copia' : toCreate.length > 1 ? `Crear ${toCreate.length} copias` : 'Crear copias'}
                </Button>
              </div>
            </>
          )}
        </div>
      </DialogPanel>
    </>
  )
}
