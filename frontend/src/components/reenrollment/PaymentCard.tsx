import { Upload } from 'lucide-react'
import { useRef, useState } from 'react'

import { useImportPayments, usePaymentImports, useSavePaymentConfig } from '@/api/hooks/useReenrollment'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  formatImportTime,
  importRefusal,
  importSummary,
  lastImportLabel,
  paymentPeriodLabel,
  paymentPeriodPayload,
  type ReenrollmentWindow,
} from '@/lib/reenrollmentState'
import { apiErrorMessage } from '@/lib/userCredentials'

function ConfigForm({ window }: { window: ReenrollmentWindow }) {
  const save = useSavePaymentConfig(window.id)
  const [year, setYear] = useState(window.payment_config?.year?.toString() ?? '')
  const [period, setPeriod] = useState(window.payment_config?.period?.toString() ?? '')
  const payload = paymentPeriodPayload(year, period)
  return (
    <form
      className="grid gap-3 sm:grid-cols-2"
      onSubmit={(event) => { event.preventDefault(); if (payload) save.mutate(payload) }}
    >
      <div>
        <Label htmlFor="payment-year">Año</Label>
        <Input id="payment-year" value={year} inputMode="numeric" maxLength={4} placeholder="2026"
          onChange={(event) => setYear(event.target.value)} />
      </div>
      <div>
        <Label htmlFor="payment-period">Periodo</Label>
        <Input id="payment-period" value={period} inputMode="numeric" maxLength={1} placeholder="2"
          onChange={(event) => setPeriod(event.target.value)} />
      </div>
      <p className="text-xs text-muted-foreground sm:col-span-2">
        Son las columnas «Año» y «Periodo» del reporte. Se completan solas con la gestión de la ventana; cambialas solo si
        Finanzas numera distinto.
      </p>
      {!payload && <p role="alert" className="text-sm text-destructive sm:col-span-2">Indicá un año de 4 dígitos y un periodo del 1 al 9, o dejá ambos vacíos.</p>}
      <div className="flex items-center gap-3 sm:col-span-2">
        <Button type="submit" disabled={save.isPending || !payload}>Guardar período</Button>
        {save.isSuccess && <span role="status" className="text-sm text-muted-foreground">Período guardado.</span>}
      </div>
      {save.isError && (
        <Alert variant="error" role="alert" className="sm:col-span-2"><AlertTitle>{apiErrorMessage(save.error, 'No se pudo guardar el período.')}</AlertTitle></Alert>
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

/** Payment control of the selected window: its payment period, the report import and the latest imports. */
export function PaymentCard({ window }: { window: ReenrollmentWindow }) {
  const imports = usePaymentImports()
  const latest = imports.data?.[0]?.imported_at ?? null
  const configured = window.payment_config?.year != null && window.payment_config?.period != null
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Control de pagos de {window.term_code}</CardTitle>
        <CardDescription>
          Una rematrícula solo se puede marcar como realizada cuando el estudiante tiene pagada la Cuota 1 de cada plantilla
          de {paymentPeriodLabel(window.payment_config)} en la que tiene cuotas (colegiatura, recursado y rotación) y no debe
          cuotas vencidas de períodos anteriores. {lastImportLabel(latest)}.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {!configured && (
          <Alert variant="warning"><AlertTitle>Indicá el período de pago: sin él no se puede completar ninguna rematrícula.</AlertTitle></Alert>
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
