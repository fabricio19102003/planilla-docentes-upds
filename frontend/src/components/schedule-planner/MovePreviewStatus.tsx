import { Check, TriangleAlert } from 'lucide-react'

import type { AcademicScheduleBlock } from '@/api/types'
import { WEEKDAY_NAMES } from '@/lib/schedulePlannerBulk'
import type { BlockPreview } from '@/lib/schedulePlannerBulk'
import { cn } from '@/lib/utils'

/**
 * The line above the grid. While a block is being dragged or resized it says in words whether the spot is free
 * and, if not, why; the rest of the time it tells how to move a block.
 */
export function MovePreviewStatus({ previews, blocks, editable }: { previews: BlockPreview[] | null; blocks: AcademicScheduleBlock[]; editable: boolean }) {
  const changed = previews?.filter((preview) => preview.changed) ?? []
  const problems = [...new Set(changed.flatMap((preview) => preview.problems.map((problem) => problem.message)))]
  const first = changed[0]
  const block = first ? blocks.find((item) => item.id === first.blockId) : undefined
  const where = first && block
    ? changed.length === 1
      ? `${block.offering.subject.name} · ${block.group.code} → ${WEEKDAY_NAMES[first.target.weekday]} ${first.target.start_time}–${first.target.end_time}`
      : `${changed.length} bloques`
    : ''
  return (
    <p aria-live="polite" className={cn('min-h-6 text-sm', problems.length ? 'text-destructive-foreground' : 'text-muted-foreground')}>
      {changed.length > 0 ? (
        <>
          {problems.length === 0 ? (
            <span className="inline-flex items-center gap-1.5 font-medium text-success-foreground"><Check size={14} aria-hidden="true" />Sin choques de horario. Al guardar se revisa la disponibilidad del docente.</span>
          ) : (
            <span className="inline-flex items-center gap-1.5 font-medium"><TriangleAlert size={14} aria-hidden="true" />{problems.length === 1 ? '1 problema' : `${problems.length} problemas`}</span>
          )}
          <span className="text-foreground"> · {where}</span>
          {problems.length > 0 && <span> — {problems.join(' ')}</span>}
        </>
      ) : editable ? (
        'Arrastrá un bloque para moverlo o su borde de abajo para cambiar la duración. Sin mouse, usá “Mover o cambiar horario” del menú del bloque.'
      ) : (
        'Este borrador no se puede modificar.'
      )}
    </p>
  )
}
