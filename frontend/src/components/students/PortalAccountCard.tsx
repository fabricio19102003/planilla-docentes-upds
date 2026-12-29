import { KeyRound, LockOpen, RotateCcw } from 'lucide-react'
import { useState } from 'react'

import { useIssueTemporaryPassword, useResetToBirthDate, useSetAccountActive, useUnblockFirstAccess } from '@/api/hooks/useReenrollment'
import { ConfirmAlertDialog, type ConfirmAlertSummary } from '@/components/shared/ConfirmAlertDialog'
import { CredentialsDialog } from '@/components/students/CredentialsDialog'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { accountStatus, accountSummaryText, type PortalAccount, type TemporaryCredential } from '@/lib/reenrollmentState'
import { apiErrorMessage } from '@/lib/userCredentials'
import { formatDateTimeInBolivia } from '@/lib/boliviaDates'

export function PortalAccountCard({ studentId, account, birthDateAvailable, closedUntil }: {
  studentId: number; account: PortalAccount | null; birthDateAvailable: boolean; closedUntil: string | null
}) {
  const issue = useIssueTemporaryPassword()
  const setActive = useSetAccountActive()
  const [credentials, setCredentials] = useState<TemporaryCredential[]>([])
  const [confirm, setConfirm] = useState<ConfirmAlertSummary | null>(null)
  const reset = useResetToBirthDate()
  const [confirmReset, setConfirmReset] = useState<ConfirmAlertSummary | null>(null)
  const unblock = useUnblockFirstAccess()
  const status = accountStatus(account)
  const error = issue.error ?? setActive.error ?? reset.error ?? unblock.error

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
        {closedUntil && (
          <Alert variant="warning" role="status" className="basis-full">
            <AlertTitle className="flex flex-wrap items-center justify-between gap-2">
              Ingreso cerrado por intentos errados hasta el {formatDateTimeInBolivia(closedUntil)}
              <Button size="sm" variant="outline" loading={unblock.isPending} onClick={() => unblock.mutate(studentId)}>
                <LockOpen aria-hidden="true" />Abrir el acceso ahora
              </Button>
            </AlertTitle>
          </Alert>
        )}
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
        {account && birthDateAvailable && (
          <Button
            variant="outline"
            disabled={reset.isPending}
            onClick={() => setConfirmReset({
              title: 'Restablecer el acceso con la fecha de nacimiento',
              rows: [{ label: 'Cuenta', value: status.label }],
              consequence: 'Confirma la identidad del estudiante. Volverá a entrar con su fecha de nacimiento.',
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
