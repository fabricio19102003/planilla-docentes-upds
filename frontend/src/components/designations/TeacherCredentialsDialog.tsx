import { Copy, Download, KeyRound } from 'lucide-react'
import { useState } from 'react'

import type { DesignationTeacherCredential } from '@/api/types'
import { teacherCredentialsCsv } from '@/components/designations/teacherCredentials'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from '@/components/ui/dialog'
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'

function saveCsv(content: string, filename: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}

/** Shows the temporary passwords of the teacher accounts just created, once; they are never retrievable again. */
export function TeacherCredentialsDialog({ credentials, onClose }: {
  credentials: DesignationTeacherCredential[]
  onClose: () => void
}) {
  const [copied, setCopied] = useState(false)
  const text = credentials.map((c) => `${c.full_name} (${c.ci}): ${c.temporary_password}`).join('\n')

  return (
    <Dialog open={credentials.length > 0} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogPopup className="max-w-2xl">
        <DialogHeader>
          <div className="flex items-center gap-3">
            <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10">
              <KeyRound size={20} className="text-primary" aria-hidden="true" />
            </div>
            <div className="flex flex-col gap-1">
              <DialogTitle>{credentials.length === 1 ? 'Clave temporal del docente' : `${credentials.length} claves temporales de docentes`}</DialogTitle>
              <DialogDescription>Entrégalas a cada docente. Entra con su CI y cambia la clave la primera vez.</DialogDescription>
            </div>
          </div>
        </DialogHeader>
        <DialogPanel className="space-y-4">
          <Alert variant="warning">
            <AlertDescription>Cópialas ahora: esta es la única vez que se muestran y no se pueden recuperar. Si se pierde una, restablece la contraseña del usuario.</AlertDescription>
          </Alert>
          <div className="max-h-80 overflow-auto rounded-lg border">
            <table className="w-full text-sm">
              <TableHeader>
                <TableRow><TableHead className="px-3">Docente</TableHead><TableHead className="px-3">Clave temporal</TableHead></TableRow>
              </TableHeader>
              <TableBody>
                {credentials.map((c) => (
                  <TableRow key={c.ci}>
                    <TableCell className="px-3 py-2">{c.full_name}<p className="text-xs text-muted-foreground">{c.ci}</p></TableCell>
                    <TableCell className="px-3 py-2 font-mono">{c.temporary_password}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </table>
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true))}>
            <Copy aria-hidden="true" />{copied ? 'Copiadas' : 'Copiar claves'}
          </Button>
          <Button variant="outline" onClick={() => saveCsv(teacherCredentialsCsv(credentials), 'claves-temporales-docentes.csv')}>
            <Download aria-hidden="true" />Descargar CSV
          </Button>
          <Button onClick={onClose}>Listo</Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  )
}
