import { Button } from '@/components/ui/button'
import { conceptLabel } from '@/lib/payments'

/** A concept guessed from the plantilla's name: nothing is stored until the person accepts it. */
export function ConceptSuggestion({ concept, disabled, onAccept }: { concept: string; disabled?: boolean; onAccept: (concept: string) => void }) {
  return (
    <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
      Sugerencia por el nombre, sin guardar:
      <Button type="button" size="xs" variant="outline" disabled={disabled} onClick={() => onAccept(concept)}>
        Usar «{conceptLabel(concept)}»
      </Button>
    </span>
  )
}
