import { AlertCircle, AlertTriangle, CheckCircle, X } from 'lucide-react'

import { StatusBadge } from '@/components/shared/StatusBadge'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { describeEmailResult, type EmailSendResult as EmailSendCounts } from '@/lib/billingDelivery'

interface EmailSendResultProps {
  result: (EmailSendCounts & { selected: number }) | null
  /** Reason of the server when the whole send failed. */
  error: string | null
  onCloseResult: () => void
  onCloseError: () => void
}

/** Result of a billing e-mail send: sent / failed / skipped always shown, in a warning tone when it fell short. */
export function EmailSendResult({ result, error, onCloseResult, onCloseError }: EmailSendResultProps) {
  const described = result ? describeEmailResult(result, result.selected) : null
  return (
    <>
      {described && (
        <Alert variant={described.tone} role="status">
          {described.tone === 'success' ? <CheckCircle /> : <AlertTriangle />}
          <div className="flex items-start justify-between gap-3">
            <div className="flex flex-col gap-1.5">
              <AlertTitle>{described.title}</AlertTitle>
              <div className="flex flex-wrap gap-2">
                {described.figures.map((figure) => (
                  <StatusBadge key={figure.label} tone={figure.tone} className="tabular-nums">{figure.label}</StatusBadge>
                ))}
              </div>
              <AlertDescription>{described.note}</AlertDescription>
            </div>
            <Button variant="ghost" size="icon-xs" aria-label="Cerrar resultado de correos" onClick={onCloseResult}>
              <X />
            </Button>
          </div>
        </Alert>
      )}
      {error && (
        <Alert variant="error">
          <AlertCircle />
          <div className="flex items-start justify-between gap-3">
            <div>
              <AlertTitle>No se pudieron enviar los correos</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </div>
            <Button variant="ghost" size="icon-xs" aria-label="Cerrar error de correos" onClick={onCloseError}>
              <X />
            </Button>
          </div>
        </Alert>
      )}
    </>
  )
}
