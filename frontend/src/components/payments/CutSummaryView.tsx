import { CircleAlert, CircleCheck, TicketCheck, TicketPlus, TriangleAlert } from 'lucide-react'

import { Link } from 'react-router-dom'

import { useMapPlantilla, usePlantillas } from '@/api/hooks/usePayments'
import { ConceptSelect } from '@/components/payments/ConceptSelect'
import { ConceptSuggestion } from '@/components/payments/ConceptSuggestion'
import { MappingConfirm } from '@/components/payments/MappingConfirm'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import {
  conceptLabel, destructiveWarning, effectLines, effectTiles, mappingConflict, nothingMapped, paymentPeriodName, periodCompleteness, plantillasPath, suggestedConcept, type CutPeriod, type CutSummary, type EffectTone,
} from '@/lib/payments'
import { mappingWaitText } from '@/lib/reenrollmentWaiting'
import { apiErrorMessage } from '@/lib/userCredentials'
import { cn } from '@/lib/utils'

const DESTRUCTIVE_TILES = ['liberados', 'anulados']

const LINE_ICONS: Record<EffectTone, { icon: typeof CircleAlert; tone: string }> = {
  destructive: { icon: TriangleAlert, tone: 'text-destructive-foreground' },
  warning: { icon: TicketPlus, tone: 'text-warning-foreground' },
  success: { icon: CircleCheck, tone: 'text-success-foreground' },
  info: { icon: TicketCheck, tone: 'text-info-foreground' },
}

function Effects({ summary }: { summary: CutSummary }) {
  const lines = effectLines(summary.effects)
  return (
    <section aria-label="Efectos del corte" className="space-y-3">
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
        {effectTiles(summary.effects).map((tile) => {
          const alarm = tile.value > 0 && DESTRUCTIVE_TILES.includes(tile.id)
          return (
            <li key={tile.id} className={cn('rounded-xl border px-3 py-2', alarm && 'border-destructive/40 bg-destructive/8 dark:bg-destructive/16')}>
              <span className={cn('block text-xs font-medium text-muted-foreground', alarm && 'text-destructive-foreground')}>{tile.label}</span>
              <span className={cn('block text-2xl font-bold tabular-nums text-foreground', alarm && 'text-destructive-foreground')}>{tile.value}</span>
            </li>
          )
        })}
      </ul>
      {lines.length === 0 ? (
        <p className="text-sm text-muted-foreground">No cambia solicitudes, cupos, tickets ni inscripciones.</p>
      ) : (
        <ul className="space-y-1 text-sm">
          {lines.map((line) => {
            const { icon: Icon, tone } = LINE_ICONS[line.tone]
            return (
              <li key={line.id} className="flex items-start gap-2">
                <Icon aria-hidden="true" className={cn('mt-0.5 size-4 shrink-0', tone)} />
                <span className={line.tone === 'destructive' ? 'font-semibold text-destructive-foreground' : 'text-foreground'}>{line.text}</span>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

/** An unmapped plantilla of the preview, mapped on the spot: the preview is then asked again. */
function Unmapped({ period, plantilla, onMapped }: { period: CutPeriod; plantilla: string; onMapped?: () => void }) {
  const map = useMapPlantilla()
  const suggestion = suggestedConcept(period, plantilla)
  const save = (concept: string | null) => map.mutate({ year: period.year, period: period.period, plantilla, concept }, { onSuccess: onMapped })
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
      <span className="min-w-0 text-sm font-medium text-foreground wrap-anywhere">{plantilla}</span>
      {onMapped && (
        <div className="flex flex-wrap items-center gap-2">
          <ConceptSelect label={`Concepto de ${plantilla}`} value={null} disabled={map.isPending} onChange={save} />
          {suggestion && <ConceptSuggestion concept={suggestion} disabled={map.isPending} onAccept={save} />}
        </div>
      )}
      {map.isError && !mappingConflict(map.error) && <p role="alert" className="w-full text-sm text-destructive-foreground">{apiErrorMessage(map.error, 'No se pudo guardar el concepto.')}</p>}
      <MappingConfirm map={map} onSaved={onMapped} />
    </li>
  )
}

/** No plantilla of the period has a concept: whatever was paid, no request is sent. */
function NothingMapped({ period }: { period: CutPeriod }) {
  const plantillas = usePlantillas({ year: period.year, period: period.period })
  if (!plantillas.data || !nothingMapped(plantillas.data.items)) return null
  return (
    <Alert variant="error">
      <TriangleAlert aria-hidden="true" />
      <AlertTitle>No se enviará ninguna rematrícula</AlertTitle>
      <AlertDescription>
        <span>Ninguna plantilla de {paymentPeriodName(period)} tiene concepto asignado, así que no se envía ninguna solicitud aunque esté pagada.</span>
        <Link to={plantillasPath(period)} className="font-medium text-info-foreground underline underline-offset-4">Ir a «Plantillas»</Link>
      </AlertDescription>
    </Alert>
  )
}

function Period({ period, onMapped }: { period: CutPeriod; onMapped?: () => void }) {
  const state = periodCompleteness(period)
  const mappingWait = mappingWaitText(period.waiting_mapping)
  return (
    <section aria-label={state.title} className="space-y-2">
      <NothingMapped period={period} />
      {mappingWait && (
        <Alert variant="warning" role="status">
          <TriangleAlert aria-hidden="true" />
          <AlertTitle>{mappingWait}</AlertTitle>
          <AlertDescription>
            <Link to={plantillasPath(period)} className="font-medium text-info-foreground underline underline-offset-4">Ir a «Plantillas»</Link>
          </AlertDescription>
        </Alert>
      )}
      <Alert variant={period.is_complete ? 'success' : 'warning'} role="status">
        {period.is_complete ? <CircleCheck aria-hidden="true" /> : <CircleAlert aria-hidden="true" />}
        <AlertTitle>{state.title}</AlertTitle>
        <AlertDescription>{state.detail}</AlertDescription>
      </Alert>
      {period.missing_plantillas.length > 0 && (
        <div className="rounded-lg border">
          <p className="border-b px-3 py-2 text-sm font-semibold text-foreground">Plantillas que faltan en este corte</p>
          <ul className="divide-y text-sm">
            {period.missing_plantillas.map((item) => (
              <li key={item.plantilla} className="flex flex-wrap justify-between gap-2 px-3 py-2">
                <span className="font-medium text-foreground">{item.plantilla}</span>
                <span className="text-muted-foreground">{conceptLabel(item.concept)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {period.unmapped_plantillas.length > 0 && (
        <div className="rounded-lg border border-warning/40">
          <p className="border-b px-3 py-2 text-sm font-semibold text-foreground">Plantillas sin concepto: asígnalo para que cuenten</p>
          <ul className="divide-y">
            {period.unmapped_plantillas.map((plantilla) => <Unmapped key={plantilla} period={period} plantilla={plantilla} onMapped={onMapped} />)}
          </ul>
        </div>
      )}
    </section>
  )
}

function Totals({ summary }: { summary: CutSummary }) {
  const facts: [string, number][] = [
    ['Filas', summary.rows], ['Nuevas', summary.new], ['Actualizadas', summary.updated], ['Recién pagadas', summary.newly_paid],
    ['Documentos no reconocidos', summary.unknown_documents_count],
  ]
  return (
    <section aria-label="Archivos y filas" className="space-y-2">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-5">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="text-lg font-semibold tabular-nums text-foreground">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="rounded-lg border">
        <Table aria-label="Filas por archivo">
          <TableHeader><TableRow><TableHead className="px-3">Archivo</TableHead><TableHead className="px-3 text-right">Filas</TableHead></TableRow></TableHeader>
          <TableBody>
            {summary.files.map((file) => (
              <TableRow key={file.name}><TableCell className="px-3 py-2 wrap-anywhere">{file.name}</TableCell><TableCell className="px-3 py-2 text-right tabular-nums">{file.rows}</TableCell></TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {summary.unknown_documents.length > 0 && (
        <div className="rounded-lg border px-3 py-2 text-sm">
          <p className="font-medium text-foreground">Documentos que no son de ningún estudiante</p>
          <p className="max-h-24 overflow-y-auto text-muted-foreground wrap-anywhere">{summary.unknown_documents.join(', ')}</p>
        </div>
      )}
      {summary.alerts.length > 0 && (
        <div className="rounded-lg border border-warning/40 px-3 py-2 text-sm">
          <p className="font-medium text-foreground">Cuotas ya pagadas que el portal ahora informa con otro estado (siguen pagadas)</p>
          <ul className="max-h-32 list-disc overflow-y-auto pl-5 text-muted-foreground">
            {summary.alerts.map((alert) => <li key={alert.codigo_cuota}>{alert.documento} · {alert.codigo_cuota} · {alert.estado}</li>)}
          </ul>
        </div>
      )}
    </section>
  )
}

/** What a cut will do (the preview, before confirming) or did (after). */
export function CutSummaryView({ summary, preview = false, onMapped }: { summary: CutSummary; preview?: boolean; onMapped?: () => void }) {
  const warning = preview ? destructiveWarning(summary.effects) : null
  return (
    <div className="space-y-5">
      {preview && summary.older_than_last_cut && (
        <Alert variant="warning">
          <TriangleAlert aria-hidden="true" />
          <AlertTitle>Estos archivos son más antiguos que el último corte importado</AlertTitle>
          <AlertDescription>Confirmarlos puede volver a abrir tickets que ya se habían cerrado. Revisa los archivos y la fecha de exportación antes de confirmar.</AlertDescription>
        </Alert>
      )}
      {warning && (
        <Alert variant="error">
          <TriangleAlert aria-hidden="true" />
          <AlertTitle>Antes de confirmar</AlertTitle>
          <AlertDescription className="font-medium text-destructive-foreground">{warning}</AlertDescription>
        </Alert>
      )}
      <Effects summary={summary} />
      {summary.periods.map((period) => <Period key={`${period.year}-${period.period}`} period={period} onMapped={onMapped} />)}
      <Totals summary={summary} />
    </div>
  )
}
