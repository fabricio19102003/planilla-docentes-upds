import { useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { Check, Minus, Plus, TriangleAlert } from 'lucide-react'

import type { ScheduleWeekday } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Dialog, DialogDescription, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { formatMinutes, plannerErrorMessage, previewMove, previewMoves, shiftSlot, WEEKDAY_NAMES } from '@/lib/schedulePlannerBulk'
import { BLOCK_DURATION_PRESETS, SCHEDULE_WEEKDAYS } from '@/lib/schedulePlannerState'

import { contextOf } from './plannerUi'
import type { PlannerData } from './plannerUi'
import type { BulkActions } from './useBulkActions'

interface MoveBlocksDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  data: PlannerData
  blockIds: number[]
  actions: Pick<BulkActions, 'moveBlocks'>
  onDone: () => void
}

/**
 * The keyboard and touch way to move blocks: pick the day and the times (one block) or shift several together,
 * see right away whether the new place is free, and apply.
 */
export function MoveBlocksDialog({ open, onOpenChange, ...rest }: MoveBlocksDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="sm:max-w-lg">
        <MoveBody {...rest} onClose={() => onOpenChange(false)} />
      </DialogPopup>
    </Dialog>
  )
}

function Stepper({ label, value, onLess, onMore, lessLabel, moreLabel }: { label: string; value: ReactNode; onLess: () => void; onMore: () => void; lessLabel: string; moreLabel: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-sm font-medium">{label}</span>
      <div className="flex items-center gap-2">
        <Button type="button" variant="outline" size="icon" aria-label={lessLabel} onClick={onLess}><Minus aria-hidden="true" /></Button>
        <span className="min-w-24 text-center text-sm font-semibold tabular-nums" aria-live="polite">{value}</span>
        <Button type="button" variant="outline" size="icon" aria-label={moreLabel} onClick={onMore}><Plus aria-hidden="true" /></Button>
      </div>
    </div>
  )
}

function MoveBody({ data, blockIds, actions, onDone, onClose }: Omit<MoveBlocksDialogProps, 'open' | 'onOpenChange'> & { onClose: () => void }) {
  const blocks = useMemo(() => data.blocks.filter((block) => blockIds.includes(block.id)), [data.blocks, blockIds])
  const single = blocks.length === 1 ? blocks[0] : null
  const context = useMemo(() => contextOf(data), [data])
  const [form, setForm] = useState(() => ({
    weekday: (single?.weekday ?? 'monday') as ScheduleWeekday,
    start: single?.start_time.slice(0, 5) ?? '',
    end: single?.end_time.slice(0, 5) ?? '',
    dayDelta: 0,
    minuteDelta: 0,
  }))
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const previews = useMemo(() => {
    if (single) return [previewMove(single, { weekday: form.weekday, start_time: form.start, end_time: form.end }, context)]
    return previewMoves(blocks.map((block) => ({ block, target: shiftSlot(block, form) })), context)
  }, [blocks, single, form, context])
  const changed = previews.filter((preview) => preview.changed)
  const problems = [...new Set(previews.flatMap((preview) => preview.problems.map((problem) => problem.message)))]
  const canApply = changed.length > 0 && problems.length === 0 && !busy

  const submit = async () => {
    setError(null)
    setBusy(true)
    try {
      await actions.moveBlocks(previews)
      onDone()
      onClose()
    } catch (caught) { setError(plannerErrorMessage(caught)) } finally { setBusy(false) }
  }

  const signed = (value: number, unit: string) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value)} ${unit}`

  return (
    <>
      <DialogHeader>
        <DialogTitle>{single ? 'Mover o cambiar el horario' : `Mover ${blocks.length} bloques`}</DialogTitle>
        <DialogDescription>
          {single
            ? `${single.offering.subject.name} · ${single.group.code} · ahora ${WEEKDAY_NAMES[single.weekday]} de ${single.start_time.slice(0, 5)} a ${single.end_time.slice(0, 5)}`
            : 'Se mueven todos juntos y mantienen su hora relativa.'}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="flex flex-col gap-4">
          {single ? (
            <>
              <div>
                <Label htmlFor="move-day">Día</Label>
                <Select value={form.weekday} items={SCHEDULE_WEEKDAYS} onValueChange={(selected) => setForm((value) => ({ ...value, weekday: (selected ?? value.weekday) as ScheduleWeekday }))}>
                  <SelectTrigger id="move-day" className="mt-1"><SelectValue /></SelectTrigger>
                  <SelectPopup>
                    {SCHEDULE_WEEKDAYS.map((day) => <SelectItem key={day.value} value={day.value}>{day.label}</SelectItem>)}
                  </SelectPopup>
                </Select>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div><Label htmlFor="move-start">Empieza</Label><Input id="move-start" type="time" step={300} min="06:00" max="23:30" required value={form.start} onChange={(event) => setForm((value) => ({ ...value, start: event.target.value }))} className="mt-1" /></div>
                <div><Label htmlFor="move-end">Termina</Label><Input id="move-end" type="time" step={300} min="06:00" max="23:30" required value={form.end} onChange={(event) => setForm((value) => ({ ...value, end: event.target.value }))} className="mt-1" /></div>
              </div>
              <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Duración rápida">
                <span className="text-sm text-muted-foreground">Duración:</span>
                {BLOCK_DURATION_PRESETS.map((minutes) => (
                  <Button key={minutes} type="button" size="sm" variant="outline" onClick={() => {
                    const [hours, mins] = form.start.split(':').map(Number)
                    const end = Math.min(hours * 60 + mins + minutes, 23 * 60 + 30)
                    setForm((value) => ({ ...value, end: `${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}` }))
                  }}>{formatMinutes(minutes)}</Button>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">Los horarios van de 5 en 5 minutos. Las horas que se pagan no cambian.</p>
            </>
          ) : (
            <>
              <Stepper
                label="Días"
                value={form.dayDelta === 0 ? 'Mismo día' : signed(form.dayDelta, Math.abs(form.dayDelta) === 1 ? 'día' : 'días')}
                lessLabel="Un día antes" moreLabel="Un día después"
                onLess={() => setForm((value) => ({ ...value, dayDelta: value.dayDelta - 1 }))}
                onMore={() => setForm((value) => ({ ...value, dayDelta: value.dayDelta + 1 }))}
              />
              <Stepper
                label="Hora"
                value={form.minuteDelta === 0 ? 'Misma hora' : signed(form.minuteDelta, 'min')}
                lessLabel="Quince minutos antes" moreLabel="Quince minutos después"
                onLess={() => setForm((value) => ({ ...value, minuteDelta: value.minuteDelta - 15 }))}
                onMore={() => setForm((value) => ({ ...value, minuteDelta: value.minuteDelta + 15 }))}
              />
            </>
          )}
          <div aria-live="polite" className="rounded-lg bg-muted p-3 text-sm">
            {changed.length === 0 && problems.length === 0 ? (
              <p className="text-muted-foreground">{single ? 'Cambia el día o la hora para poder mover el bloque.' : 'Mueves los bloques con los botones de arriba.'}</p>
            ) : problems.length === 0 ? (
              <p className="flex items-center gap-1.5 font-medium text-success-foreground"><Check size={16} aria-hidden="true" />Sin choques de horario. Al guardar se revisa la disponibilidad del docente.</p>
            ) : (
              <div className="text-destructive-foreground">
                <p className="flex items-center gap-1.5 font-medium"><TriangleAlert size={16} aria-hidden="true" />{problems.length === 1 ? 'Ese horario no se puede usar:' : 'Ese horario no se puede usar, por estos motivos:'}</p>
                <ul className="mt-1 list-disc pl-6">{problems.map((message) => <li key={message}>{message}</li>)}</ul>
                <p className="mt-2 text-foreground">Elige otro horario para continuar.</p>
              </div>
            )}
          </div>
          {error && <p role="alert" className="rounded-md border border-destructive/32 bg-destructive/4 p-3 text-sm text-destructive-foreground">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>Cancelar</Button>
            <Button type="button" disabled={!canApply} onClick={() => void submit()}>{busy ? 'Moviendo…' : single ? 'Mover bloque' : `Mover ${blocks.length} bloques`}</Button>
          </div>
        </div>
      </DialogPanel>
    </>
  )
}
