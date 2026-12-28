import { ArrowRight } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'

import { usePaymentImports, useSavePaymentConfig } from '@/api/hooks/useReenrollment'
import { ConfirmAlertDialog } from '@/components/shared/ConfirmAlertDialog'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { mappingConflict, paymentPeriodChangeSummary } from '@/lib/payments'
import {
  formatImportTime,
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
  const conflict = mappingConflict(save.error)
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
        <Label htmlFor="payment-period">Período</Label>
        <Input id="payment-period" value={period} inputMode="numeric" maxLength={1} placeholder="2"
          onChange={(event) => setPeriod(event.target.value)} />
      </div>
      <p className="text-xs text-muted-foreground sm:col-span-2">
        Son las columnas «Año» y «Período» del reporte. Se completan solas con la gestión de la ventana; cámbialas solo si
        Finanzas numera distinto.
      </p>
      {!payload && <p role="alert" className="text-sm text-destructive sm:col-span-2">Indica un año de 4 dígitos y un período del 1 al 9, o deja ambos vacíos.</p>}
      <div className="flex items-center gap-3 sm:col-span-2">
        <Button type="submit" disabled={save.isPending || !payload}>Guardar período</Button>
        {save.isSuccess && <span role="status" className="text-sm text-muted-foreground">Período guardado.</span>}
      </div>
      {save.isError && !conflict && (
        <Alert variant="error" role="alert" className="sm:col-span-2"><AlertTitle>{apiErrorMessage(save.error, 'No se pudo guardar el período.')}</AlertTitle></Alert>
      )}
      <ConfirmAlertDialog
        summary={conflict ? paymentPeriodChangeSummary(conflict.affected) : null}
        pending={save.isPending}
        onConfirm={() => { if (save.variables) save.mutate({ ...save.variables, confirm: true }) }}
        onCancel={() => save.reset()}
      />
    </form>
  )
}

function paymentsPath({ payment_config: config }: ReenrollmentWindow): string {
  return config?.year != null && config.period != null ? `/payments?year=${config.year}&period=${config.period}` : '/payments'
}

/** Payment control of the selected window: its payment period, the way to «Pagos» and the latest imports. */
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
          <Alert variant="warning"><AlertTitle>Indica el período de pago: sin él no se puede completar ninguna rematrícula.</AlertTitle></Alert>
        )}
        <ConfigForm key={`${window.id}-${JSON.stringify(window.payment_config ?? null)}`} window={window} />
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3">
          <p className="min-w-0 flex-1 basis-64 text-sm text-muted-foreground">
            Los reportes del portal de pagos se importan en «Pagos», junto con las plantillas y los precios del período.
          </p>
          <Button variant="outline" size="sm" render={<Link to={paymentsPath(window)} />}>Ir a Pagos<ArrowRight aria-hidden="true" /></Button>
        </div>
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
