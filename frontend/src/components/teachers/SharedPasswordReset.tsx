import { KeyRound } from 'lucide-react'
import { useState } from 'react'

import { useResetSharedPasswords, useSharedPasswordPreview } from '@/api/hooks/useUsers'
import { resetConfirmSummary, resetDoneMessage } from '@/components/teachers/sharedPasswordResetCopy'
import { ConfirmAlertDialog } from '@/components/shared/ConfirmAlertDialog'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { apiErrorMessage } from '@/lib/userCredentials'

/** Admin action: a new temporary password per teacher who never logged in, handed over once as a CSV. */
export function SharedPasswordReset() {
  const [open, setOpen] = useState(false)
  const [done, setDone] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const preview = useSharedPasswordPreview(open)
  const reset = useResetSharedPasswords()
  const count = preview.data?.count

  const close = () => setOpen(false)
  const start = () => {
    setDone(null)
    setError(null)
    if (open) void preview.refetch()
    else setOpen(true)
  }
  const confirm = async () => {
    setError(null)
    try {
      setDone(Math.max(await reset.mutateAsync(), count ?? 0))
      close()
    } catch (err) {
      setError(apiErrorMessage(err, 'No se pudieron generar las claves temporales.'))
      close()
    }
  }

  return (
    <Card render={<section aria-label="Claves temporales de docentes" />} className="space-y-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="max-w-2xl space-y-1">
          <h2 className="text-sm font-semibold text-foreground">Claves temporales de docentes</h2>
          <p className="text-sm text-muted-foreground">
            Para los docentes que aún no ingresaron: les generas una clave temporal distinta a cada uno, la compartida
            deja de funcionar y descargas un CSV una sola vez para entregárselas.
          </p>
        </div>
        <Button type="button" variant="outline" onClick={start}>
          <KeyRound aria-hidden="true" />
          Generar claves temporales
        </Button>
      </div>

      <ConfirmAlertDialog
        summary={open && count !== undefined && count > 0 ? resetConfirmSummary(count) : null}
        pending={reset.isPending}
        onConfirm={() => void confirm()}
        onCancel={close}
      />

      <div role="status" aria-live="polite" className="empty:hidden">
        {open && count === 0 && (
          <Alert variant="info">
            <AlertDescription>No hay docentes pendientes: todos ya ingresaron o cambiaron su clave.</AlertDescription>
          </Alert>
        )}
        {open && preview.isError && (
          <Alert variant="error">
            <AlertDescription>No pudimos contar a los docentes pendientes. Intenta nuevamente.</AlertDescription>
          </Alert>
        )}
        {done !== null && (
          <Alert variant="success">
            <AlertDescription>{resetDoneMessage(done)}</AlertDescription>
          </Alert>
        )}
        {error && (
          <Alert variant="error">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
      </div>
    </Card>
  )
}
