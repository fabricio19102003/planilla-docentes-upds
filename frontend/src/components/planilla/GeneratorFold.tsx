import { ChevronDown } from 'lucide-react'
import type { ReactNode } from 'react'

import { Button } from '@/components/ui/button'
import { Card, CardDescription, CardHeader, CardTitle, CardAction } from '@/components/ui/card'
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@/components/ui/collapsible'
import { cn } from '@/lib/utils'

import { HEADER_ACTION, MONTH_NAMES } from './planilla-constants'

interface GeneratorFoldProps {
  month: number
  year: number
  /** The month already has a planilla: the generator is folded away until it is asked for again. */
  planillaExists: boolean
  totalTeachers: number | null
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The generator card itself. */
  children: ReactNode
}

/** Once the month has a planilla the generator has done its job: a line says so and the form comes back on demand. */
export function GeneratorFold({ month, year, planillaExists, totalTeachers, open, onOpenChange, children }: GeneratorFoldProps) {
  if (!planillaExists) return <>{children}</>
  return (
    <Collapsible open={open} onOpenChange={onOpenChange} className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="col-start-1 text-base">Generar Planilla de Pagos</CardTitle>
          <CardDescription className="col-start-1">
            La planilla de {MONTH_NAMES[month]} {year} ya está generada{totalTeachers ? ` (${totalTeachers} docentes)` : ''}. Genérala de nuevo solo si cambiaron los datos.
          </CardDescription>
          <CardAction className={HEADER_ACTION}>
            <CollapsibleTrigger render={<Button variant="outline" size="sm" />}>
              Generar de nuevo
              <ChevronDown aria-hidden="true" className={cn('size-4 transition-transform', open && 'rotate-180')} />
            </CollapsibleTrigger>
          </CardAction>
        </CardHeader>
      </Card>
      <CollapsiblePanel>{children}</CollapsiblePanel>
    </Collapsible>
  )
}
