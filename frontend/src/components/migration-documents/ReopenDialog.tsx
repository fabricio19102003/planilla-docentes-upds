import { useRef, useState } from 'react'

import { useReopenSubmission } from '@/api/hooks/useMigrationDocuments'
import { ConfirmSummaryDetails } from '@/components/shared/ConfirmSummaryDetails'
import {
  AlertDialog,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import type { ReviewQueueItem } from '@/lib/migrationReviewQueue'
import { MAX_REASON_LENGTH, MIN_REASON_LENGTH, reasonProblem } from '@/lib/migrationSubmissions'
import { apiErrorMessage } from '@/lib/userCredentials'

export interface ReopenDialogProps {
  /** The decided document to reopen; the dialog is open while it is set. */
  item: ReviewQueueItem | null
  onClose: () => void
  onReopened: (item: ReviewQueueItem) => void
}

/** Confirms returning a decided document to review, with the reason that stays on its ticket. */
export function ReopenDialog({ item, onClose, onReopened }: ReopenDialogProps) {
  const reopen = useReopenSubmission()
  const [reason, setReason] = useState('')
  const reasonRef = useRef<HTMLTextAreaElement>(null)
  const problem = reasonProblem(reason)
  const shown = reason !== '' ? problem : null
  const reset = () => {
    setReason('')
    reopen.reset()
  }
  const close = () => {
    reset()
    onClose()
  }
  return (
    <AlertDialog open={item !== null} onOpenChange={(open) => { if (!open && !reopen.isPending) close() }}>
      <AlertDialogPopup className="max-w-md" initialFocus={reasonRef}>
        {item && (
          <form
            className="flex min-h-0 flex-col"
            onSubmit={(event) => {
              event.preventDefault()
              if (problem || reopen.isPending) return
              reopen.mutate({ id: item.id, reason }, { onSuccess: () => { reset(); onReopened(item) } })
            }}
          >
            <AlertDialogHeader>
              <AlertDialogTitle>Reabrir revisión</AlertDialogTitle>
              <AlertDialogDescription>El documento de {item.student.full_name} vuelve a «En revisión» con un ticket.</AlertDialogDescription>
            </AlertDialogHeader>
            <div className="grid min-h-0 gap-3 overflow-y-auto px-6 pb-6">
              <ConfirmSummaryDetails consequence="El estudiante pierde la habilitación hasta que haya una nueva decisión. Una rematrícula ya realizada no cambia." />
              <div>
                <label htmlFor="reopen-reason" className="mb-1 block text-sm font-medium">Motivo de la reapertura</label>
                <Textarea
                  id="reopen-reason"
                  ref={reasonRef}
                  value={reason}
                  maxLength={MAX_REASON_LENGTH + 50}
                  aria-invalid={shown !== null}
                  aria-describedby="reopen-hint"
                  inputClassName="min-h-20"
                  disabled={reopen.isPending}
                  onChange={(event) => setReason(event.target.value)}
                />
                <div className="mt-1 flex justify-between gap-2 text-xs text-muted-foreground">
                  <span id="reopen-hint">Mínimo {MIN_REASON_LENGTH} caracteres. Queda en el ticket.</span>
                  <span className="tabular-nums">{reason.trim().length}/{MAX_REASON_LENGTH}</span>
                </div>
                {shown && <p role="alert" className="mt-1 text-xs text-destructive-foreground">{shown}</p>}
              </div>
              {reopen.isError && <p role="alert" className="m-0 text-sm text-destructive-foreground">{apiErrorMessage(reopen.error, 'No se pudo reabrir la revisión.')}</p>}
            </div>
            <AlertDialogFooter>
              <Button type="button" variant="outline" onClick={close} disabled={reopen.isPending}>Cancelar</Button>
              <Button type="submit" variant="destructive" loading={reopen.isPending} disabled={problem !== null}>Reabrir revisión</Button>
            </AlertDialogFooter>
          </form>
        )}
      </AlertDialogPopup>
    </AlertDialog>
  )
}
