import { KeyRound, RotateCcw } from 'lucide-react'
import { useState } from 'react'

import { useIssueTemporaryPassword, useResetToBirthDate, useSetAccountActive } from '@/api/hooks/useReenrollment'
import { ConfirmAlertDialog, type ConfirmAlertSummary } from '@/components/shared/ConfirmAlertDialog'
import { CredentialsDialog } from '@/components/students/CredentialsDialog'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { accountStatus, accountSummaryText, type PortalAccount, type TemporaryCredential } from '@/lib/reenrollmentState'
import { apiErrorMessage } from '@/lib/userCredentials'
import { formatDateTimeInBolivia } from '@/lib/boliviaDates'

export function PortalAccountCard({ studentId, account, birthDateAvailable }: {
  studentId: number; account: PortalAccount | null; birthDateAvailable: boolean
}) {
  const issue = useIssueTemporaryPassword()
  const setActive = useSetAccountActive()
  const [credentials, setCredentials] = useState<TemporaryCredential[]>([])
  const [confirm, setConfirm] = useState<ConfirmAlertSummary | null>(null)
  const reset = useResetToBirthDate()
  const [confirmReset, setConfirmReset] = useState<ConfirmAlertSummary | null>(null)
  const status = accountStatus(account)
  const error = issue.error ?? setActive.error ?? reset.error

  const issuePassword = () => issue.mutate(studentId, {
    onSuccess: (credential) => { setConfirm(null); setCredentials([credential]) },
  })

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          Portal del estudiante <Badge variant={status.variant}>{status.label}</Badge>
        </CardTitle>
        <CardDescription>
          {accountSummaryText(account, birthDateAvailable, formatDateTimeInBolivia)}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap gap-2">
        {error && <Alert variant="error" role="alert" className="w-full"><AlertTitle>{apiErrorMessage(error, 'No se pudo actualizar la cuenta.')}</AlertTitle></Alert>}
        <Button
          disabled={issue.isPending}
          onClick={() => account
            ? setConfirm({
                title: 'Generar una nueva clave temporal',
                rows: [{ label: 'Cuenta', value: status.label }],
                consequence: 'La clave actual deja de funcionar y se cierran sus sesiones abiertas.',
                confirmLabel: 'Generar clave',
              })
            : issuePassword()}
        >
          <KeyRound aria-hidden="true" />{account ? 'Generar nueva clave temporal' : 'Generar clave temporal'}
        </Button>
        {birthDateAvailable && (
          <Button
            variant="outline"
            disabled={reset.isPending}
            onClick={() => setConfirmReset({
              title: 'Restablecer el acceso con la fecha de nacimiento',
              rows: [{ label: 'Cuenta', value: status.label }],
              consequence: 'Confirma antes quién es. Vuelve a entrar con su fecha de nacimiento y elige una contraseña nueva; '
                + 'se cierran sus sesiones abiertas y se levanta el bloqueo por intentos errados.',
              confirmLabel: 'Restablecer acceso',
            })}
          >
            <RotateCcw aria-hidden="true" />Restablecer acceso
          </Button>
        )}
        {account && (
          <Button
            variant="outline"
            disabled={setActive.isPending}
            onClick={() => setActive.mutate({ studentId, active: !account.is_active })}
          >
            {account.is_active ? 'Deshabilitar cuenta' : 'Habilitar cuenta'}
          </Button>
        )}
      </CardContent>
      <ConfirmAlertDialog summary={confirm} pending={issue.isPending} onConfirm={issuePassword} onCancel={() => setConfirm(null)} />
      <ConfirmAlertDialog summary={confirmReset} pending={reset.isPending} onCancel={() => setConfirmReset(null)}
        onConfirm={() => reset.mutate(studentId, { onSettled: () => setConfirmReset(null) })} />
      <CredentialsDialog credentials={credentials} onClose={() => setCredentials([])} />
    </Card>
  )
}
