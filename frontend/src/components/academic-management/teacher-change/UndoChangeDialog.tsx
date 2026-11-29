import { CheckCircle2, Undo2 } from 'lucide-react'

import { useUndoTeacherChange } from '@/api/hooks/useTeacherChange'
import type { DesignationChangeHistoryItem } from '@/api/types'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from '@/components/ui/dialog'
import { regenerateSentence, undoRefusalText } from '@/lib/teacherChangeState'

/** Confirms an undo; a refusal from the server (409 with blockers) stays visible in the dialog. */
export function UndoChangeDialog({
  changeId,
  summary,
  open,
  onOpenChange,
  onUndone,
}: {
  changeId: number
  /** Who changes for whom, to tell the admin what is being undone. */
  summary: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onUndone?: (item: DesignationChangeHistoryItem) => void
}) {
  const undo = useUndoTeacherChange()
  const close = (next: boolean) => {
    if (!next) undo.reset()
    onOpenChange(next)
  }
  const done = undo.data
  const sentence = done ? regenerateSentence(done.regenerate) : ''
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>¿Deshacer el cambio #{changeId}?</DialogTitle>
          <DialogDescription>
            {summary}. Se restauran las designaciones del docente saliente, se quitan las del entrante y los bloques publicados vuelven a su nombre.
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="flex flex-col gap-3 text-sm text-muted-foreground">
          {done && (
            <Alert variant="success" role="status">
              <CheckCircle2 aria-hidden="true" />
              <AlertDescription>Cambio deshecho.{sentence && ` ${sentence}`}</AlertDescription>
            </Alert>
          )}
          {undo.isError && (
            <Alert variant="error">
              <AlertDescription className="text-destructive-foreground">{undoRefusalText(undo.error, 'No se pudo deshacer el cambio.')}</AlertDescription>
            </Alert>
          )}
        </DialogPanel>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => close(false)}>{done ? 'Cerrar' : 'Cancelar'}</Button>
          {!done && (
            <Button
              type="button"
              variant="destructive"
              loading={undo.isPending}
              onClick={() => undo.mutate(changeId, { onSuccess: (item) => onUndone?.(item) })}
            >
              <Undo2 aria-hidden="true" />Deshacer cambio
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  )
}
