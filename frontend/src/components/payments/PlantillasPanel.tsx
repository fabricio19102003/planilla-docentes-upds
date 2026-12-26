import { FileSpreadsheet } from 'lucide-react'
import { useState } from 'react'

import { useMapPlantilla, usePlantillas } from '@/api/hooks/usePayments'
import { ConceptSelect } from '@/components/payments/ConceptSelect'
import { ConceptSuggestion } from '@/components/payments/ConceptSuggestion'
import { MappingConfirm } from '@/components/payments/MappingConfirm'
import { EmptyState } from '@/components/shared/EmptyState'
import { TableCard } from '@/components/shared/TableCard'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { mappingConflict, mappingSummary, type PaymentPeriod, type PlantillaItem } from '@/lib/payments'
import { apiErrorMessage } from '@/lib/userCredentials'

function Row({ item, period }: { item: PlantillaItem; period: PaymentPeriod }) {
  const map = useMapPlantilla()
  const save = (concept: string | null) => map.mutate({ ...period, plantilla: item.plantilla, concept })
  const failed = map.isError && !mappingConflict(map.error)
  return (
    <TableRow>
      <TableCell className="px-4 py-3 whitespace-normal">
        <span className="font-medium text-foreground wrap-anywhere">{item.plantilla}</span>
        <span className="block text-xs text-muted-foreground sm:hidden">{item.rows} en el reporte</span>
      </TableCell>
      <TableCell className="px-4 py-3 tabular-nums max-sm:hidden">{item.rows}</TableCell>
      <TableCell className="px-4 py-3 whitespace-normal">
        {item.intensive ? <Badge variant="info">Curso intensivo</Badge> : (
          <div className="flex flex-wrap items-center gap-2">
            <ConceptSelect label={`Concepto de ${item.plantilla}`} value={item.concept} disabled={map.isPending} onChange={save} />
            {item.concept === null && item.suggestion && <ConceptSuggestion concept={item.suggestion} disabled={map.isPending} onAccept={save} />}
            {failed && <p role="alert" className="w-full text-xs whitespace-normal text-destructive-foreground">{apiErrorMessage(map.error, 'No se pudo guardar el concepto.')}</p>}
            <MappingConfirm map={map} />
          </div>
        )}
      </TableCell>
    </TableRow>
  )
}

/** A plantilla can be mapped before any report brings it. */
function AddForm({ period }: { period: PaymentPeriod }) {
  const map = useMapPlantilla()
  const [plantilla, setPlantilla] = useState('')
  const [concept, setConcept] = useState<string | null>(null)
  const failed = map.isError && !mappingConflict(map.error)
  const clear = () => { setPlantilla(''); setConcept(null) }
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (plantilla.trim() && concept) map.mutate({ ...period, plantilla, concept }, { onSuccess: clear })
      }}
    >
      <div className="min-w-64 flex-1">
        <Label htmlFor="new-plantilla">Nombre exacto de la plantilla</Label>
        <Input id="new-plantilla" maxLength={80} value={plantilla} placeholder="Ej: MED SIN BECA" aria-invalid={failed}
          aria-describedby={failed ? 'new-plantilla-error' : undefined} onChange={(event) => { map.reset(); setPlantilla(event.target.value) }} />
        {failed && <p id="new-plantilla-error" role="alert" className="mt-1 text-xs text-destructive-foreground">{apiErrorMessage(map.error, 'No se pudo agregar la plantilla.')}</p>}
      </div>
      <ConceptSelect label="Concepto de la plantilla nueva" value={concept} onChange={setConcept} />
      <Button type="submit" variant="outline" disabled={!plantilla.trim() || !concept || map.isPending}>Agregar plantilla</Button>
      <MappingConfirm map={map} onSaved={clear} />
    </form>
  )
}

export function PlantillasPanel({ period }: { period: PaymentPeriod }) {
  const query = usePlantillas(period)
  const items = query.data?.items
  return (
    <div className="space-y-4">
      {query.isError && <Alert variant="error"><AlertTitle>{apiErrorMessage(query.error, 'No se pudieron cargar las plantillas.')}</AlertTitle></Alert>}
      {!items && !query.isError && <p role="status" className="text-sm text-muted-foreground">Cargando plantillas…</p>}
      {items && items.length === 0 && (
        <EmptyState icon={FileSpreadsheet} title="Todavía no hay plantillas en este período" description="Aparecen al importar los reportes, o puedes agregarlas abajo." />
      )}
      {items && items.length > 0 && (
        <TableCard title="Qué cobra cada plantilla" description={mappingSummary(items)} tableClassName="sm:min-w-[640px]">
          <TableHeader>
            <TableRow className="bg-muted/40 hover:bg-muted/40">
              <TableHead className="px-4">Plantilla</TableHead>
              <TableHead className="px-4 max-sm:hidden">Cuotas en el reporte</TableHead>
              <TableHead className="px-4">Concepto</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>{items.map((item) => <Row key={item.plantilla} item={item} period={period} />)}</TableBody>
        </TableCard>
      )}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Agregar una plantilla</CardTitle>
          <CardDescription>Se compara por el concepto, nunca por el monto: dos conceptos pueden costar lo mismo.</CardDescription>
        </CardHeader>
        <CardContent><AddForm period={period} /></CardContent>
      </Card>
    </div>
  )
}
