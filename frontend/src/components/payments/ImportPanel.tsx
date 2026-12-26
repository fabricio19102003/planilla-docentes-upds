import { CircleCheck, TriangleAlert } from 'lucide-react'
import { useState } from 'react'

import { useConfirmCut, usePreviewCut } from '@/api/hooks/usePayments'
import { CutSummaryView } from '@/components/payments/CutSummaryView'
import { ReportFilesDrop } from '@/components/payments/ReportFilesDrop'
import { ConfirmAlertDialog } from '@/components/shared/ConfirmAlertDialog'
import { DisabledReason } from '@/components/shared/DisabledReason'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getTodayInBolivia } from '@/lib/boliviaDates'
import { cutChanges, cutConflict, cutRefusal, destructiveWarning, importBlockReason, type CutPreview } from '@/lib/payments'
import { apiErrorMessage } from '@/lib/userCredentials'

function Failure({ error, fallback }: { error: unknown; fallback: string }) {
  const refusal = cutRefusal(error)
  return (
    <Alert variant="error">
      <TriangleAlert aria-hidden="true" />
      <AlertTitle>{refusal?.message ?? apiErrorMessage(error, fallback)}</AlertTitle>
      <AlertDescription>
        <span>No se guardó nada.</span>
        {refusal && refusal.files.length > 0 && (
          <div className="max-h-56 space-y-2 overflow-y-auto" aria-label="Errores por archivo">
            {refusal.files.map((file) => (
              <div key={file.file}>
                <p className="font-medium text-foreground wrap-anywhere">{file.file}</p>
                <ul className="list-disc pl-5">{file.errors.map((message, index) => <li key={index}>{message}</li>)}</ul>
              </div>
            ))}
          </div>
        )}
      </AlertDescription>
    </Alert>
  )
}

/** The joint import: choose the files and the export date, review what will happen, then confirm. */
export function ImportPanel() {
  const today = getTodayInBolivia()
  const [files, setFiles] = useState<File[]>([])
  const [date, setDate] = useState(today)
  const [preview, setPreview] = useState<CutPreview | null>(null)
  const [changed, setChanged] = useState<{ message: string; lines: string[] } | null>(null)
  const [confirming, setConfirming] = useState(false)
  const review = usePreviewCut()
  const confirm = useConfirmCut()
  const blockReason = importBlockReason(files, date, today)
  const busy = review.isPending || confirm.isPending
  const warning = preview ? destructiveWarning(preview.effects) : null
  const result = confirm.data

  // A preview only speaks for the files and the date it was asked with.
  const discard = () => {
    setPreview(null)
    setChanged(null)
    review.reset()
    confirm.reset()
  }
  const ask = () => {
    if (blockReason) return
    confirm.reset()
    setChanged(null)
    review.mutate({ files, reportDate: date }, { onSuccess: setPreview, onError: () => setPreview(null) })
  }
  const apply = () => {
    if (!preview) return
    confirm.mutate({ files, reportDate: date, digest: preview.digest }, {
      onSuccess: () => { setPreview(null); setChanged(null); setFiles([]) },
      onError: (error) => {
        const conflict = cutConflict(error)
        if (conflict) {
          setPreview(conflict.preview)
          setChanged({ message: conflict.message, lines: cutChanges(preview.effects, conflict.preview.effects) })
        }
      },
      onSettled: () => setConfirming(false),
    })
  }

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Importar reportes del portal de pagos</CardTitle>
          <CardDescription>
            Sube juntos los reportes de todas las plantillas. Primero ves lo que pasará, sin guardar nada; después confirmas.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <ReportFilesDrop files={files} disabled={busy} onChange={(next) => { setFiles(next); discard() }} />
          <div className="grid max-w-md justify-items-start gap-1">
            <Label htmlFor="report-date">Fecha en que exportaste los archivos</Label>
            <Input id="report-date" type="date" className="w-48" max={today} value={date} disabled={busy}
              aria-describedby="report-date-hint" onChange={(event) => { setDate(event.target.value); discard() }} />
            <p id="report-date-hint" className="text-xs text-muted-foreground">
              Un cupo solo se libera si ese día ya había vencido el plazo de pago y el reporte no muestra el pago. Con una fecha equivocada se puede liberar el cupo de quien sí pagó.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" disabled={blockReason !== null || confirm.isPending} loading={review.isPending}
              aria-describedby={blockReason ? 'import-block-reason' : undefined} onClick={ask}>
              Ver qué pasará
            </Button>
            <DisabledReason id="import-block-reason">{blockReason}</DisabledReason>
          </div>
          {review.isError && <Failure error={review.error} fallback="No se pudieron revisar los archivos." />}
        </CardContent>
      </Card>

      {preview && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Lo que pasará al confirmar</CardTitle>
            <CardDescription>Todavía no se guardó nada.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            {changed && (
              <Alert variant="warning">
                <TriangleAlert aria-hidden="true" />
                <AlertTitle>{changed.message}</AlertTitle>
                <AlertDescription>
                  <span>Qué cambió (no se aplicó nada):</span>
                  <ul aria-label="Qué cambió" className="list-disc pl-5">{changed.lines.map((line) => <li key={line}>{line}</li>)}</ul>
                </AlertDescription>
              </Alert>
            )}
            <CutSummaryView summary={preview} preview onMapped={ask} />
            {confirm.isError && !cutConflict(confirm.error) && <Failure error={confirm.error} fallback="No se pudo confirmar la importación." />}
            <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
              <Button type="button" variant="outline" disabled={busy} onClick={discard}>Descartar</Button>
              <Button type="button" variant={warning ? 'destructive' : 'default'} disabled={busy} loading={confirm.isPending}
                onClick={() => (warning ? setConfirming(true) : apply())}>
                Confirmar importación
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {result && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base" role="status">
              <CircleCheck aria-hidden="true" className="size-5 text-success-foreground" />
              {result.already_applied ? 'Ese corte ya estaba importado' : 'Importación confirmada'}
            </CardTitle>
            <CardDescription>Esto es lo que hizo el corte.</CardDescription>
          </CardHeader>
          <CardContent><CutSummaryView summary={result} /></CardContent>
        </Card>
      )}

      <ConfirmAlertDialog
        summary={confirming && preview && warning ? {
          title: 'Confirmar importación', confirmLabel: 'Confirmar importación', tone: 'destructive',
          rows: [
            { label: 'Archivos', value: String(preview.files.length) },
            { label: 'Exportados el', value: date.split('-').reverse().join('/') },
            { label: 'Cupos liberados', value: String(preview.effects.cupos_liberados ?? 0) },
            { label: 'Plazos que decide Registro', value: String(preview.effects.cupos_a_registro ?? 0) },
            { label: 'Solicitudes de cursos anuladas', value: String(preview.effects.intensivo_anulados ?? 0) },
          ],
          consequence: warning,
        } : null}
        pending={confirm.isPending}
        onConfirm={apply}
        onCancel={() => setConfirming(false)}
      />
    </div>
  )
}
