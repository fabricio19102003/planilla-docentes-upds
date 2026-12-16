import { AlertTriangle, Info } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

import type { BiometricRange } from './planilla-types'

interface CutoffPeriodSectionProps {
  bioRange: BiometricRange
  startDate: string
  endDate: string
  setStartDate: (value: string) => void
  setEndDate: (value: string) => void
  setDatesManuallySet: (value: boolean) => void
}

export function CutoffPeriodSection({ bioRange, startDate, endDate, setStartDate, setEndDate, setDatesManuallySet }: CutoffPeriodSectionProps) {
  const bioExtendsRange = Boolean(
    bioRange?.has_data && startDate && endDate
    && (startDate < (bioRange.suggested_start ?? '') || endDate > (bioRange.suggested_end ?? '')),
  )

  return (
    <section className="space-y-3 border-t pt-5">
      <h3 className="text-sm font-semibold text-foreground">Período de corte</h3>

      {/* Biometric coverage */}
      {bioRange && (
        bioRange.has_data ? (
          <Alert variant="info">
            <Info />
            <AlertTitle>Rango biométrico detectado</AlertTitle>
            <AlertDescription>
              <p>{bioRange.message}</p>
              <p>
                Las fechas de inicio y fin se han ajustado automáticamente al rango del biométrico.
                Puede modificarlas si lo necesita.
              </p>
            </AlertDescription>
          </Alert>
        ) : (
          <Alert variant="warning">
            <AlertTriangle />
            <AlertTitle>Sin datos biométricos</AlertTitle>
            <AlertDescription>{bioRange.message}</AlertDescription>
          </Alert>
        )
      )}

      <div className="flex flex-wrap items-end gap-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="cutoff-start">Fecha inicio</Label>
          <Input
            id="cutoff-start"
            type="date"
            value={startDate}
            onChange={(e) => { setStartDate(e.target.value); setDatesManuallySet(true) }}
            className="w-44"
            inputClassName="tabular-nums"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="cutoff-end">Fecha fin</Label>
          <Input
            id="cutoff-end"
            type="date"
            value={endDate}
            onChange={(e) => { setEndDate(e.target.value); setDatesManuallySet(true) }}
            className="w-44"
            inputClassName="tabular-nums"
          />
        </div>
        <p className="pb-2 text-xs text-muted-foreground">
          Estándar: del 21 del mes anterior al 20 del mes actual
        </p>
      </div>

      {/* Warning: dates extend beyond biometric coverage */}
      {bioExtendsRange && bioRange && (
        <Alert variant="warning">
          <AlertTriangle />
          <AlertTitle>Rango extendido más allá del biométrico</AlertTitle>
          <AlertDescription>
            El rango seleccionado ({startDate} — {endDate}) excede la cobertura del biométrico
            ({bioRange.suggested_start} — {bioRange.suggested_end}). Los días sin cobertura generarán
            ausencias para todos los docentes con biométrico.
          </AlertDescription>
        </Alert>
      )}
    </section>
  )
}
