import type { ConfirmSummary } from '@/lib/planillaGenerationGuard'

import { ConfirmAlertDialog } from './ConfirmAlertDialog'

interface ConfirmActionDialogProps {
  summary: ConfirmSummary | null
  pending?: boolean
  onConfirm: () => void
  onCancel: () => void
}

/** The confirmation of a guarded action (generate, approve, send): an alert dialog with focus on «Cancelar». */
export function ConfirmActionDialog({ summary, pending = false, onConfirm, onCancel }: ConfirmActionDialogProps) {
  return <ConfirmAlertDialog summary={summary} pending={pending} onConfirm={onConfirm} onCancel={onCancel} />
}
