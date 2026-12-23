import { CheckCircle2, Undo2 } from 'lucide-react'
import { useRef } from 'react'

import { useUndoTeacherChange } from '@/api/hooks/useTeacherChange'
import type { DesignationChangeHistoryItem } from '@/api/types'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { AlertDialog, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogPanel, AlertDialogPopup, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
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
  const cancelRef = useRef<HTMLButtonElement>(null)
  const close = (next: boolean) => {
    if (!next) undo.reset()
    onOpenChange(next)
  }
  const done = undo.data
  const sentence = done ? regenerateSentence(done.regenerate) : ''
  return (
    <AlertDialog open={open} onOpenChange={close}>
      <AlertDialogPopup initialFocus={cancelRef}>
        <AlertDialogHeader>
          <AlertDialogTitle>¿Deshacer el cambio #{changeId}?</AlertDialogTitle>
          <AlertDialogDescription>
            {summary}. Se restauran las designaciones del docente saliente, se quitan las del entrante y los bloques publicados vuelven a su nombre.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogPanel className="flex flex-col gap-3 text-sm text-muted-foreground">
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
        </AlertDialogPanel>
        <AlertDialogFooter>
          <Button ref={cancelRef} type="button" variant="outline" onClick={() => close(false)}>{done ? 'Cerrar' : 'Cancelar'}</Button>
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
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  )
}
