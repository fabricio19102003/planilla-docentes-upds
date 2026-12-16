import { AlertTriangle } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { DISCOUNT_MODE_LABELS, type DiscountMode } from '@/lib/planillaGenerationGuard'
import { cn } from '@/lib/utils'

interface DiscountModeSectionProps {
  effectiveDiscountMode: DiscountMode | null
  onSelectMode: (mode: DiscountMode) => void
}

export function DiscountModeSection({ effectiveDiscountMode, onSelectMode }: DiscountModeSectionProps) {
  return (
    <section className="space-y-3 border-t pt-5">
      <h3 id="discount-mode-label" className="text-sm font-semibold text-foreground">Modo de cálculo</h3>
      <div role="radiogroup" aria-labelledby="discount-mode-label" className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {(['attendance', 'full'] as const).map((option) => {
          const selected = effectiveDiscountMode === option
          return (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onSelectMode(option)}
              className={cn(
                'rounded-xl border px-4 py-3 text-left text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
                selected
                  ? 'border-primary bg-primary text-primary-foreground shadow-xs'
                  : 'border-input bg-background text-foreground hover:bg-accent/50',
              )}
            >
              {DISCOUNT_MODE_LABELS[option]}
            </button>
          )
        })}
      </div>
      <p className="text-xs text-muted-foreground">
        {effectiveDiscountMode === 'attendance'
          ? 'Se aplican descuentos por ausencias registradas en el biométrico'
          : effectiveDiscountMode === 'full'
            ? 'Todos los docentes cobran el 100% de sus horas asignadas (sin descuentos)'
            : 'Elegí el modo de cálculo para este período.'}
      </p>
      {effectiveDiscountMode === 'full' && (
        <Alert variant="warning">
          <AlertTriangle />
          <AlertDescription>
            <strong>Atención:</strong> En este modo no se aplicarán descuentos por ausencias.
            Todos los docentes recibirán el monto total correspondiente a sus horas asignadas.
          </AlertDescription>
        </Alert>
      )}
    </section>
  )
}
