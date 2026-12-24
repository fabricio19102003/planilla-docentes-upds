import { useState } from 'react'

import { useAnnulRequest } from '@/api/hooks/useReenrollment'
import { ConfirmAlertDialog } from '@/components/shared/ConfirmAlertDialog'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { REASON_MAX, resolveProblem } from '@/lib/financialTickets'
import { ANNUL_CONSEQUENCE, annulmentSummary } from '@/lib/reenrollmentAnnulment'
import { apiErrorMessage } from '@/lib/userCredentials'

/** The reason of an annulment, its consequences and the confirmation before it happens. */
export function AnnulRequestForm({ request, onDone }: { request: { id: number; name: string; group: string }; onDone: () => void }) {
  const annul = useAnnulRequest()
  const [reason, setReason] = useState('')
  const [confirming, setConfirming] = useState(false)
  const problem = resolveProblem(reason)
  return (
    <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); if (!problem) { annul.reset(); setConfirming(true) } }}>
      <Alert variant="warning" role="note">
        <AlertTitle>Qué pasa al anular</AlertTitle>
        <AlertDescription>{ANNUL_CONSEQUENCE}</AlertDescription>
      </Alert>
      <div>
        <Label htmlFor="annul-reason">Motivo de la anulación</Label>
        <Textarea id="annul-reason" value={reason} maxLength={REASON_MAX} aria-describedby="annul-reason-hint"
          onChange={(event) => { annul.reset(); setReason(event.target.value) }} />
        <p id="annul-reason-hint" className="mt-1 text-xs text-muted-foreground">
          {reason && problem ? problem : 'Lo ve solo el personal; el estudiante no lo recibe.'}
        </p>
      </div>
      {annul.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(annul.error, 'No se pudo anular la solicitud.')}</AlertTitle></Alert>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" disabled={annul.isPending} onClick={onDone}>Volver</Button>
        <Button type="submit" variant="destructive" disabled={problem !== null}>Anular solicitud</Button>
      </div>
      <ConfirmAlertDialog
        summary={confirming ? annulmentSummary(request, reason) : null}
        pending={annul.isPending}
        onConfirm={() => annul.mutate({ id: request.id, reason: reason.trim() }, { onSuccess: onDone, onSettled: () => setConfirming(false) })}
        onCancel={() => setConfirming(false)}
      />
    </form>
  )
}
