import { Send } from 'lucide-react'

import { AlertDialog, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogPopup, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import type { confirmSubmitSummary } from './reenrollment-view'

interface ConfirmSendDialogProps {
  /** Open while set; null closes it. */
  summary: ReturnType<typeof confirmSubmitSummary> | null
  description: string
  cancelLabel: string
  onConfirm: () => void
  onCancel: () => void
}

/**
 * The confirmation before sending, in the portal's own style (violet accent, student font, sheet rows) rather than the
 * staff dialog. It is portaled, so it carries `student-scope` itself. Lists the recursado line when there is one.
 */
export function ConfirmSendDialog({ summary, description, cancelLabel, onConfirm, onCancel }: ConfirmSendDialogProps) {
  return (
    <AlertDialog open={summary !== null} onOpenChange={(open) => { if (!open) onCancel() }}>
      <AlertDialogPopup className="student-scope rm-confirm max-w-md">
        {summary && (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle className="rm-confirm-title">{summary.title}</AlertDialogTitle>
              <AlertDialogDescription>{description}</AlertDialogDescription>
            </AlertDialogHeader>
            <div className="rm-confirm-body">
              <dl className="rm-confirm-rows">
                {summary.rows.map((row) => (
                  <div key={row.label}>
                    <dt>{row.label}</dt>
                    <dd>{row.value}</dd>
                  </div>
                ))}
              </dl>
              <p className="rm-confirm-note">{summary.consequence}</p>
            </div>
            <AlertDialogFooter>
              <Button type="button" variant="outline" size="lg" onClick={onCancel}>{cancelLabel}</Button>
              <Button type="button" size="lg" onClick={onConfirm}><Send aria-hidden="true" />{summary.confirmLabel}</Button>
            </AlertDialogFooter>
          </>
        )}
      </AlertDialogPopup>
    </AlertDialog>
  )
}
