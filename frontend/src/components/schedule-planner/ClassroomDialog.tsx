import { useMemo, useState } from 'react'
import { Check, TriangleAlert } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogDescription, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from '@/components/ui/dialog'
import { plannerErrorMessage, previewClassroom, WEEKDAY_NAMES } from '@/lib/schedulePlannerBulk'
import { cn } from '@/lib/utils'

import { contextOf } from './plannerUi'
import type { PlannerData } from './plannerUi'
import type { BulkActions } from './useBulkActions'

interface ClassroomDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  data: PlannerData
  blockIds: number[]
  actions: Pick<BulkActions, 'changeClassroom'>
  onDone: () => void
}

/** Moves the selected blocks to another room; every room says right away whether it is free at those hours. */
export function ClassroomDialog({ open, onOpenChange, ...rest }: ClassroomDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="sm:max-w-lg">
        <ClassroomBody {...rest} onClose={() => onOpenChange(false)} />
      </DialogPopup>
    </Dialog>
  )
}

function ClassroomBody({ data, blockIds, actions, onDone, onClose }: Omit<ClassroomDialogProps, 'open' | 'onOpenChange'> & { onClose: () => void }) {
  const blocks = useMemo(() => data.blocks.filter((block) => blockIds.includes(block.id)), [data.blocks, blockIds])
  const context = useMemo(() => contextOf(data), [data])
  const [picked, setPicked] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const options = useMemo(() => data.classrooms.map((room) => {
    const previews = previewClassroom(blocks, room.id, context)
    const current = blocks.every((block) => block.classroom_id === room.id)
    return { room, previews, current, problems: [...new Set(previews.flatMap((preview) => preview.problems.map((problem) => problem.message)))] }
  }), [data.classrooms, blocks, context])
  const chosen = options.find((option) => option.room.id === picked)

  const submit = async () => {
    if (!chosen) return
    setError(null)
    setBusy(true)
    try {
      await actions.changeClassroom(chosen.previews, chosen.room.code)
      onDone()
      onClose()
    } catch (caught) { setError(plannerErrorMessage(caught)) } finally { setBusy(false) }
  }

  const first = blocks[0]
  return (
    <>
      <DialogHeader>
        <DialogTitle>Cambiar aula</DialogTitle>
        <DialogDescription>
          {blocks.length === 1 && first
            ? `${first.offering.subject.name} · ${first.group.code} · ${WEEKDAY_NAMES[first.weekday]} ${first.start_time.slice(0, 5)}–${first.end_time.slice(0, 5)}`
            : `${blocks.length} bloques seleccionados`}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="flex flex-col gap-4">
          <div role="radiogroup" aria-label="Aula" className="grid gap-2">
            {options.map(({ room, current, problems }) => (
              <label
                key={room.id}
                className={cn(
                  'flex cursor-pointer items-start gap-3 rounded-lg border bg-popover p-3',
                  picked === room.id && 'border-primary ring-1 ring-primary',
                  current && 'cursor-not-allowed opacity-60',
                )}
              >
                <input
                  type="radio"
                  name="classroom"
                  className="mt-1 size-4"
                  checked={picked === room.id}
                  disabled={current}
                  onChange={() => setPicked(room.id)}
                />
                <span className="min-w-0 text-sm">
                  <span className="block font-semibold">{room.code}{current ? ' · actual' : ''}</span>
                  {!current && (problems.length === 0 ? (
                    <span className="flex items-center gap-1 text-success-foreground"><Check size={14} aria-hidden="true" />{blocks.length === 1 ? 'Libre en ese horario' : `Libre en los ${blocks.length} horarios`}</span>
                  ) : (
                    <span className="block text-destructive-foreground">
                      <span className="flex items-center gap-1"><TriangleAlert size={14} aria-hidden="true" />No se puede usar:</span>
                      {problems.slice(0, 2).map((message) => <span key={message} className="block">{message}</span>)}
                      {problems.length > 2 && <span className="block">y {problems.length - 2} más.</span>}
                    </span>
                  ))}
                </span>
              </label>
            ))}
          </div>
          {chosen && chosen.problems.length > 0 && <p className="text-sm text-muted-foreground">Elegí un aula libre para continuar.</p>}
          {error && <p role="alert" className="rounded-md border border-destructive/32 bg-destructive/4 p-3 text-sm text-destructive-foreground">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>Cancelar</Button>
            <Button type="button" disabled={!chosen || chosen.problems.length > 0 || busy} onClick={() => void submit()}>
              {busy ? 'Guardando…' : chosen ? `Asignar ${chosen.room.code}` : 'Elegí un aula'}
            </Button>
          </div>
        </div>
      </DialogPanel>
    </>
  )
}
