import { useState } from 'react'

import { useResolveGroup } from '@/api/hooks/useSupport'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { AlertDialog, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogPanel, AlertDialogPopup, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { SUPPORT_BODY_MAX } from '@/lib/support'
import { BULK_LIMIT } from '@/lib/supportStaff'
import { apiErrorMessage } from '@/lib/userCredentials'

/** Closes the chosen public questions with one text, and says which ones stayed open and why. */
export function GroupResolve({ chosen, onClear }: { chosen: ReadonlyMap<number, number>; onClear: () => void }) {
  const resolve = useResolveGroup()
  const [open, setOpen] = useState(false)
  const [body, setBody] = useState('')
  const result = resolve.data
  const count = chosen.size
  const send = () => resolve.mutate({ body: body.trim(), chosen }, {
    onSuccess: () => { setOpen(false); setBody(''); onClear() },
  })
  return (
    <>
      {count > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-card px-4 py-3">
          <p role="status" className="mr-auto text-sm font-medium text-foreground">{count} elegida(s), máximo {BULK_LIMIT}</p>
          <Button type="button" variant="ghost" onClick={onClear}>Quitar selección</Button>
          <Button type="button" onClick={() => { resolve.reset(); setOpen(true) }}>Resolver elegidas</Button>
        </div>
      )}
      {result && (
        <Alert variant={result.refused.length > 0 ? 'warning' : 'success'} role="status">
          <AlertTitle>Se resolvieron {result.resolved.length} consulta(s).{result.refused.length > 0 && ` ${result.refused.length} siguen como estaban.`}</AlertTitle>
          {result.refused.length > 0 && (
            <AlertDescription>
              <ul className="list-none p-0">{result.refused.map(({ id, detail }) => <li key={id}>#{id}: {detail}</li>)}</ul>
            </AlertDescription>
          )}
        </Alert>
      )}
      <AlertDialog open={open} onOpenChange={(next) => { if (!resolve.isPending) setOpen(next) }}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>Resolver {count} consulta(s) sin sesión</AlertDialogTitle>
            <AlertDialogDescription>Cada persona leerá este mismo texto cuando consulte con su código.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogPanel className="flex flex-col gap-2">
            <Label htmlFor="support-group-text">Texto de cierre</Label>
            <Textarea id="support-group-text" rows={4} value={body} maxLength={SUPPORT_BODY_MAX} onChange={(event) => setBody(event.target.value)} />
            {resolve.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(resolve.error, 'No se pudieron resolver.')}</AlertTitle></Alert>}
          </AlertDialogPanel>
          <AlertDialogFooter>
            <Button type="button" variant="outline" disabled={resolve.isPending} onClick={() => setOpen(false)}>Cancelar</Button>
            <Button type="button" disabled={!body.trim() || count === 0} loading={resolve.isPending} onClick={send}>Resolver</Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  )
}
