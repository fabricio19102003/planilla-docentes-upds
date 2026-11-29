import { CalendarPlus, Copy, DoorOpen, Move, UserRoundCog, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { formatHours } from '@/lib/displayFormat'
import type { selectionSummary } from '@/lib/schedulePlannerBulk'
import { cn } from '@/lib/utils'

type Summary = ReturnType<typeof selectionSummary>

// Buttons sit on the dark brand surface: a white primary action and translucent secondary ones, 44 px high on tablets.
const SECONDARY = 'max-lg:min-h-11 border-brand-foreground/30 bg-brand-foreground/10 text-brand-foreground hover:bg-brand-foreground/20 dark:bg-brand-foreground/10'
const PRIMARY = 'max-lg:min-h-11 border-brand-foreground bg-brand-foreground text-brand hover:bg-brand-foreground/90 dark:bg-brand-foreground'

/**
 * The bar that replaces the toolbar while blocks are selected (stuck to the bottom of the screen on tablets).
 * One obvious primary action, every other action named in plain words.
 */
export function SelectionActionBar({
  placement,
  summary,
  onClear,
  onReplace,
  onClassroom,
  onDuplicate,
  onCopyToDays,
  onMove,
}: {
  /** `top` replaces the toolbar on wide screens; `bottom` is the tablet one, stuck to the bottom edge. */
  placement: 'top' | 'bottom'
  summary: Summary
  onClear: () => void
  onReplace: () => void
  onClassroom: () => void
  onDuplicate: () => void
  onCopyToDays: () => void
  onMove: () => void
}) {
  const details = [
    summary.teachers.join(', '),
    summary.withoutTeacher ? `${summary.withoutTeacher} sin docente` : '',
    summary.classrooms.join(', '),
    formatHours(summary.paidHours),
  ].filter(Boolean).join(' · ')
  return (
    <div
      role="toolbar"
      aria-label="Acciones sobre los bloques seleccionados"
      className={cn(
        'flex-wrap items-center gap-3 rounded-xl bg-brand-surface px-3 py-2 text-brand-foreground shadow-md',
        placement === 'top' ? 'hidden lg:flex' : 'sticky bottom-3 z-40 flex shadow-lg lg:hidden',
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        <Button type="button" size="icon" variant="ghost" aria-label="Quitar selección" className="text-brand-foreground hover:bg-brand-foreground/15 max-lg:min-h-11 max-lg:min-w-11" onClick={onClear}>
          <X aria-hidden="true" />
        </Button>
        <div className="min-w-0 leading-tight">
          <p className="text-sm font-semibold" aria-live="polite">{summary.count === 1 ? '1 bloque seleccionado' : `${summary.count} bloques seleccionados`}</p>
          <p className="truncate text-xs text-brand-foreground/80">{details}</p>
        </div>
      </div>
      <div className="ml-auto flex flex-wrap items-center gap-2">
        <Button type="button" className={PRIMARY} onClick={onReplace}><UserRoundCog aria-hidden="true" />Reemplazar docente</Button>
        <Button type="button" variant="outline" className={SECONDARY} onClick={onClassroom}><DoorOpen aria-hidden="true" />Cambiar aula</Button>
        <Button type="button" variant="outline" className={SECONDARY} onClick={onDuplicate}><Copy aria-hidden="true" />Duplicar</Button>
        <Button type="button" variant="outline" className={SECONDARY} onClick={onCopyToDays}><CalendarPlus aria-hidden="true" />Copiar a otro día</Button>
        <Button type="button" variant="outline" className={SECONDARY} onClick={onMove}><Move aria-hidden="true" />Mover</Button>
        <Button type="button" variant="outline" className={SECONDARY} onClick={onClear}>Quitar selección</Button>
      </div>
    </div>
  )
}
