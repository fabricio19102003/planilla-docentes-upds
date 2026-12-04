import { Upload } from 'lucide-react'
import { useRef, useState } from 'react'

import { useImportPayments, usePaymentImports, useSavePaymentConfig } from '@/api/hooks/useReenrollment'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  formatImportTime,
  importRefusal,
  importSummary,
  lastImportLabel,
  paymentConfigPayload,
  plantillasText,
  type ReenrollmentWindow,
} from '@/lib/reenrollmentState'
import { apiErrorMessage } from '@/lib/userCredentials'

function ConfigForm({ window }: { window: ReenrollmentWindow }) {
  const save = useSavePaymentConfig(window.id)
  const [newPlantilla, setNewPlantilla] = useState(window.payment_config?.new_plantilla ?? '')
  const [previous, setPrevious] = useState(plantillasText(window.payment_config?.previous_plantillas ?? []))
  return (
    <form
      className="grid gap-3 sm:grid-cols-2"
      onSubmit={(event) => { event.preventDefault(); save.mutate(paymentConfigPayload(newPlantilla, previous)) }}
    >
      <div>
        <Label htmlFor="payment-new">Plantilla de la gestión nueva ({window.term_code})</Label>
        <Input id="payment-new" value={newPlantilla} maxLength={80} placeholder="Nombre exacto de la plantilla en el reporte"
          onChange={(event) => setNewPlantilla(event.target.value)} />
        <p className="mt-1 text-xs text-muted-foreground">La cuota 1 de esta plantilla debe estar pagada.</p>
      </div>
      <div>
        <Label htmlFor="payment-previous">Plantillas de gestiones anteriores</Label>
        <Textarea id="payment-previous" value={previous} rows={3} placeholder="Una por línea"
          onChange={(event) => setPrevious(event.target.value)} />
        <p className="mt-1 text-xs text-muted-foreground">Una cuota vencida en cualquiera de ellas cuenta como deuda.</p>
      </div>
      <div className="flex items-center gap-3 sm:col-span-2">
        <Button type="submit" disabled={save.isPending}>Guardar plantillas</Button>
        {save.isSuccess && <span role="status" className="text-sm text-muted-foreground">Plantillas guardadas.</span>}
      </div>
      {save.isError && (
        <Alert variant="error" role="alert" className="sm:col-span-2"><AlertTitle>{apiErrorMessage(save.error, 'No se pudieron guardar las plantillas.')}</AlertTitle></Alert>
      )}
    </form>
  )
}

function ImportReport() {
  const importer = useImportPayments()
  const input = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const refusal = importer.isError ? importRefusal(importer.error) : null
  const result = importer.data
  return (
    <div className="space-y-3">
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault()
          if (!file) return
          importer.mutate(file, { onSuccess: () => { setFile(null); if (input.current) input.current.value = '' } })
        }}
      >
        <div className="min-w-64 flex-1">
          <Label htmlFor="payment-file">Reporte del portal de pagos (.xlsx)</Label>
          <Input id="payment-file" ref={input} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(event) => { importer.reset(); setFile(event.target.files?.[0] ?? null) }} />
        </div>
        <Button type="submit" disabled={!file || importer.isPending}><Upload aria-hidden="true" />Importar reporte</Button>
      </form>
      {importer.isError && (
        <Alert variant="error" role="alert">
          <AlertTitle>{refusal?.message ?? apiErrorMessage(importer.error, 'No se pudo importar el reporte.')}</AlertTitle>
          {refusal && refusal.errors.length > 0 && (
            <AlertDescription>
              <ul className="mt-1 max-h-48 list-disc space-y-0.5 overflow-y-auto pl-5" aria-label="Filas con errores">
                {refusal.errors.map((error) => <li key={`${error.row}-${error.message}`}>Fila {error.row}: {error.message}</li>)}
              </ul>
            </AlertDescription>
          )}
        </Alert>
      )}
      {result && (
        <Alert variant="success" role="status">
          <AlertTitle>Reporte importado. {importSummary(result)}</AlertTitle>
          <AlertDescription className="space-y-2">
            {result.alertas.length > 0 && (
              <div>
                <p className="font-medium">Cuotas ya pagadas que el portal ahora informa con otro estado (siguen pagadas):</p>
                <ul className="list-disc pl-5">
                  {result.alertas.map((alert) => <li key={alert.codigo_cuota}>{alert.documento} · {alert.codigo_cuota} · {alert.estado}</li>)}
                </ul>
              </div>
            )}
            {result.documentos_no_reconocidos.length > 0 && (
              <div>
                <p className="font-medium">Documentos que no son de ningún estudiante ({result.documentos_no_reconocidos.length}):</p>
                <p className="max-h-24 overflow-y-auto">{result.documentos_no_reconocidos.join(', ')}</p>
              </div>
            )}
          </AlertDescription>
        </Alert>
      )}
    </div>
  )
}

/** Payment control of the selected window: its plantillas, the report import and the latest imports. */
export function PaymentCard({ window }: { window: ReenrollmentWindow }) {
  const imports = usePaymentImports()
  const latest = imports.data?.[0]?.imported_at ?? null
  const configured = Boolean(window.payment_config?.new_plantilla)
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Control de pagos de {window.term_code}</CardTitle>
        <CardDescription>
          Una rematrícula solo se puede marcar como realizada con la cuota 1 de la plantilla nueva pagada y sin cuotas vencidas
          en las plantillas anteriores. {lastImportLabel(latest)}.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {!configured && (
          <Alert variant="warning"><AlertTitle>Indicá la plantilla de la gestión nueva: sin ella no se puede completar ninguna rematrícula.</AlertTitle></Alert>
        )}
        <ConfigForm key={`${window.id}-${JSON.stringify(window.payment_config ?? null)}`} window={window} />
        <ImportReport />
        {imports.data && imports.data.length > 0 && (
          <ul className="divide-y rounded-lg border text-sm" aria-label="Últimas importaciones">
            {imports.data.map((receipt) => (
              <li key={receipt.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
                <span className="font-medium text-foreground">{receipt.file_name ?? 'Sin nombre'}</span>
                <span className="text-xs text-muted-foreground">
                  {formatImportTime(receipt.imported_at)}{receipt.user ? ` · ${receipt.user}` : ''} · {receipt.counts.nuevas} nueva(s) · {receipt.counts.actualizadas} actualizada(s) · {receipt.counts.alertas} alerta(s)
                </span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
