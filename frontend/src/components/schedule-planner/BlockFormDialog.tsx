import { useState } from 'react'
import type { FormEvent } from 'react'

import { useAppSettings } from '@/api/hooks/useAppSettings'
import { useSaveScheduleBlock } from '@/api/hooks/useSchedulePlanner'
import type { AcademicScheduleBlock, ScheduleActivityType, ScheduleWeekday } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Dialog, DialogDescription, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { plannerErrorMessage } from '@/lib/schedulePlannerBulk'
import {
  addMinutes,
  blockDurationMinutes,
  blockDurationPresets,
  blockTimeError,
  defaultAcademicHours,
  lastClassroomForGroup,
  legacyPaidHours,
  SCHEDULE_WEEKDAYS,
  scheduleBlockPayload,
} from '@/lib/schedulePlannerState'
import type { ScheduleBlockForm } from '@/lib/schedulePlannerState'
import { classroomChoices } from '@/lib/schedulePlannerView'

import type { PlannerData } from './plannerUi'

const ACTIVITY_ITEMS = [{ value: 'theory', label: 'Teoría' }, { value: 'practice', label: 'Práctica' }]

interface BlockFormDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  data: PlannerData
  /** The block being edited, or null when adding one. */
  editingBlock: AcademicScheduleBlock | null
  initialForm: ScheduleBlockForm
}

export function BlockFormDialog({ open, onOpenChange, ...rest }: BlockFormDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="sm:max-w-xl">
        <BlockFormBody {...rest} onClose={() => onOpenChange(false)} />
      </DialogPopup>
    </Dialog>
  )
}

// Mounted only while the dialog is open, so the form starts from `initialForm` every time.
function BlockFormBody({ data, editingBlock, initialForm, onClose }: Omit<BlockFormDialogProps, 'open' | 'onOpenChange'> & { onClose: () => void }) {
  const saveBlock = useSaveScheduleBlock(data.draft.id)
  const appSettings = useAppSettings()
  const academicHourMinutes = appSettings.data?.academic_hour_minutes ?? 45
  const [blockForm, setBlockForm] = useState<ScheduleBlockForm>(initialForm)
  // The room follows the group (its last class) until the person picks one.
  const [roomChosen, setRoomChosen] = useState(Boolean(editingBlock))
  const [error, setError] = useState<string | null>(null)
  const blockFormError = blockTimeError(blockForm.start_time, blockForm.end_time)
  const keepsLegacyHours = Boolean(editingBlock && editingBlock.academic_hours === null)
  const prefilledHours = blockFormError
    ? null
    : keepsLegacyHours
      ? legacyPaidHours(blockForm.start_time, blockForm.end_time)
      : defaultAcademicHours(blockForm.start_time, blockForm.end_time, academicHourMinutes)

  const offeringItems = data.offerings.map((item) => ({ value: String(item.id), label: `${item.subject.code} · ${item.subject.name}` }))
  const groupItems = data.groups.map((item) => ({ value: String(item.id), label: `${item.code} · Semestre ${item.semester}` }))
  const selectedGroup = data.groups.find((item) => String(item.id) === blockForm.group_id)
  const classroomItems = classroomChoices(data.classrooms, selectedGroup?.expected_size ?? null)
  const durationMinutes = blockFormError ? null : blockDurationMinutes(blockForm.start_time, blockForm.end_time)
  const chooseGroup = (groupId: string) => setBlockForm((value) => ({
    ...value,
    group_id: groupId,
    classroom_id: roomChosen || !groupId ? value.classroom_id : lastClassroomForGroup(data.blocks.filter((block) => block.id !== editingBlock?.id), Number(groupId)),
  }))

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    if (blockFormError) {
      setError(blockFormError)
      return
    }
    // A Base UI select is not a native required field, so the empty ones are caught here.
    const missing = [
      !blockForm.offering_id && 'la oferta académica',
      !blockForm.group_id && 'el grupo',
      !blockForm.classroom_id && 'el aula',
    ].filter(Boolean)
    if (missing.length) {
      setError(`Elige ${missing.join(', ')} antes de guardar.`)
      return
    }
    try {
      await saveBlock.mutateAsync({ id: editingBlock?.id, payload: scheduleBlockPayload(blockForm), referenceDate: data.referenceDate })
      onClose()
    } catch (caught) { setError(plannerErrorMessage(caught)) }
  }

  return (
    <>
      <DialogHeader><DialogTitle>{editingBlock ? 'Editar bloque' : 'Agregar bloque'}</DialogTitle><DialogDescription>Cualquier horario entre 06:00 y 23:30 en pasos de 5 minutos (de 15 minutos a 6 horas).</DialogDescription></DialogHeader>
      <DialogPanel>
        <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2"><Label htmlFor="block-offering">Oferta académica</Label><Select value={blockForm.offering_id || null} items={offeringItems} onValueChange={(selected) => setBlockForm((value) => ({ ...value, offering_id: selected ?? '' }))}><SelectTrigger id="block-offering" className="mt-1"><SelectValue placeholder="Elige…" /></SelectTrigger><SelectPopup>{offeringItems.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectPopup></Select></div>
          <div><Label htmlFor="block-group">Grupo</Label><Select value={blockForm.group_id || null} items={groupItems} onValueChange={(selected) => chooseGroup(selected ?? '')}><SelectTrigger id="block-group" className="mt-1"><SelectValue placeholder="Elige…" /></SelectTrigger><SelectPopup>{groupItems.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectPopup></Select></div>
          <div><Label htmlFor="block-classroom">Aula</Label><Select value={blockForm.classroom_id || null} items={classroomItems} onValueChange={(selected) => { setRoomChosen(true); setBlockForm((value) => ({ ...value, classroom_id: selected ?? '' })) }}><SelectTrigger id="block-classroom" className="mt-1"><SelectValue placeholder="Elige…" /></SelectTrigger><SelectPopup>{classroomItems.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectPopup></Select></div>
          <div><Label htmlFor="block-activity">Actividad</Label><Select value={blockForm.activity_type} items={ACTIVITY_ITEMS} onValueChange={(selected) => setBlockForm((value) => ({ ...value, activity_type: (selected ?? 'theory') as ScheduleActivityType }))}><SelectTrigger id="block-activity" className="mt-1"><SelectValue /></SelectTrigger><SelectPopup>{ACTIVITY_ITEMS.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectPopup></Select></div>
          <div><Label htmlFor="block-day">Día</Label><Select value={blockForm.weekday} items={SCHEDULE_WEEKDAYS} onValueChange={(selected) => setBlockForm((value) => ({ ...value, weekday: (selected ?? value.weekday) as ScheduleWeekday }))}><SelectTrigger id="block-day" className="mt-1"><SelectValue /></SelectTrigger><SelectPopup>{SCHEDULE_WEEKDAYS.map((day) => <SelectItem key={day.value} value={day.value}>{day.label}</SelectItem>)}</SelectPopup></Select></div>
          <div><Label htmlFor="block-start">Inicio</Label><Input id="block-start" type="time" step={300} min="06:00" max="23:30" required value={blockForm.start_time} onChange={(event) => setBlockForm((value) => ({ ...value, start_time: event.target.value }))} className="mt-1" /></div>
          <div><Label htmlFor="block-end">Fin</Label><Input id="block-end" type="time" step={300} min="06:00" max="23:30" required value={blockForm.end_time} aria-invalid={Boolean(blockFormError)} aria-describedby="block-time-help" onChange={(event) => setBlockForm((value) => ({ ...value, end_time: event.target.value }))} className="mt-1" /></div>
          <div className="sm:col-span-2 flex flex-wrap items-center gap-2" role="group" aria-label="Duración rápida">
            <span className="text-sm text-muted-foreground">Duración:</span>
            {blockDurationPresets(academicHourMinutes).map((minutes) => (
              <Button key={minutes} type="button" size="sm" variant="outline" aria-pressed={durationMinutes === minutes} className="aria-pressed:border-primary aria-pressed:bg-primary/8" onClick={() => setBlockForm((value) => ({ ...value, end_time: addMinutes(value.start_time, minutes) }))}>{minutes} min</Button>
            ))}
          </div>
          <p id="block-time-help" className={`sm:col-span-2 text-xs ${blockFormError ? 'text-destructive-foreground' : 'text-muted-foreground'}`}>{blockFormError || `Duración: ${blockDurationMinutes(blockForm.start_time, blockForm.end_time)} minutos.`}</p>
          <div className="sm:col-span-2"><Label htmlFor="block-hours">Horas académicas que se pagan</Label><Input id="block-hours" type="number" min={1} max={12} step={1} placeholder={prefilledHours ? String(prefilledHours) : ''} value={blockForm.academic_hours} onChange={(event) => setBlockForm((value) => ({ ...value, academic_hours: event.target.value }))} aria-describedby="block-hours-help" className="mt-1" />
            <p id="block-hours-help" className="mt-1 text-xs text-muted-foreground">
              {blockForm.academic_hours.trim()
                ? `Se pagarán ${blockForm.academic_hours} hora(s) académica(s) por clase.`
                : prefilledHours && keepsLegacyHours
                  ? `Vacío = mantiene lo que paga hoy: ${prefilledHours} hora(s) académica(s) (regla anterior, minutos ÷ 45). Escribe un valor para fijarlo.`
                  : prefilledHours
                  ? `Vacío = ${prefilledHours} hora(s) académica(s) (duración ÷ ${academicHourMinutes} min). Puedes corregirlo.`
                  : 'Se calculan a partir de la duración.'}
            </p>
          </div>
          {error && <p role="alert" className="sm:col-span-2 rounded-md border border-destructive/32 bg-destructive/4 p-3 text-sm text-destructive-foreground">{error}</p>}
          <div className="flex justify-end gap-2 sm:col-span-2"><Button type="button" variant="outline" onClick={onClose}>Cancelar</Button><Button type="submit" disabled={saveBlock.isPending}>{saveBlock.isPending ? 'Guardando…' : 'Guardar bloque'}</Button></div>
        </form>
      </DialogPanel>
    </>
  )
}
