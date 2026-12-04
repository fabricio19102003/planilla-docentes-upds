import { Upload } from 'lucide-react'
import { useState } from 'react'

import { useApplyPrerequisites, usePreviewPrerequisites, usePrerequisites } from '@/api/hooks/usePrerequisites'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { apiErrorMessage } from '@/lib/userCredentials'
import { appliedSummary, canApplyPrerequisites, hiddenErrors, previewSummary } from './prerequisites-view'

/** Import the plan's prerequisites from a CSV or XLSX (columns Materia and Requisito): review first, then apply. */
export function PrerequisitesDialog({ planId, open, onOpenChange }: { planId: number; open: boolean; onOpenChange: (open: boolean) => void }) {
  const [file, setFile] = useState<File | null>(null)
  const current = usePrerequisites(planId)
  const preview = usePreviewPrerequisites(planId)
  const apply = useApplyPrerequisites(planId)
  const reviewed = preview.data ?? null

  const choose = (next: File | null) => { setFile(next); preview.reset(); apply.reset() }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Correlatividades</DialogTitle>
          <DialogDescription>
            Cargá un CSV o XLSX con las columnas «Materia» y «Requisito» (códigos de materia, una fila por correlatividad).
            Reemplaza todas las de la malla. Una materia con requisitos sin aprobar no se ofrece en la rematrícula.
            {current.data && ` Hoy hay ${current.data.count} cargada(s).`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-3">
          <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); if (file) preview.mutate(file) }}>
            <div className="min-w-0 flex-1">
              <Label htmlFor="prerequisites-file">Archivo</Label>
              <Input id="prerequisites-file" type="file" accept=".csv,.xlsx" onChange={(event) => choose(event.target.files?.[0] ?? null)} />
            </div>
            <Button type="submit" variant="outline" loading={preview.isPending} disabled={!file}>Revisar archivo</Button>
          </form>
          {preview.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(preview.error, 'No se pudo revisar el archivo.')}</AlertTitle></Alert>}
          {reviewed && (
            <Alert variant={canApplyPrerequisites(reviewed) ? 'success' : 'error'} role="status">
              <AlertTitle>{previewSummary(reviewed)}</AlertTitle>
              {reviewed.errors.length > 0 && (
                <AlertDescription>
                  <ul className="mt-1 max-h-56 list-disc space-y-0.5 overflow-y-auto pl-5" aria-label="Errores del archivo">
                    {reviewed.errors.map((error) => <li key={error.row}>{error.message}</li>)}
                  </ul>
                  {hiddenErrors(reviewed) > 0 && <p className="mt-1">…y {hiddenErrors(reviewed)} más.</p>}
                </AlertDescription>
              )}
            </Alert>
          )}
          {apply.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(apply.error, 'No se pudieron cargar las correlatividades.')}</AlertTitle></Alert>}
          {apply.data && <Alert variant="success" role="status"><AlertTitle>{appliedSummary(apply.data)}</AlertTitle></Alert>}
        </DialogPanel>
        <DialogFooter>
          <DialogClose render={<Button type="button" variant="outline" />}>Cerrar</DialogClose>
          <Button type="button" loading={apply.isPending} disabled={!file || !canApplyPrerequisites(reviewed) || apply.isSuccess}
            onClick={() => file && reviewed && apply.mutate({ file, sha256: reviewed.file_sha256 })}>
            <Upload aria-hidden="true" />Cargar correlatividades
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  )
}
