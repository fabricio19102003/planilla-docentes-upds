import { useDraggable } from '@dnd-kit/react'
import { GripVertical } from 'lucide-react'

import type { ScheduleActivityType, SubjectOffering } from '@/api/types'
import { Button } from '@/components/ui/button'

import type { OfferingDragData } from './plannerUi'

export function OfferingCard({
  offering,
  activityType,
  disabled,
  onAdd,
}: {
  offering: SubjectOffering
  activityType: ScheduleActivityType
  disabled: boolean
  onAdd: () => void
}) {
  const label = `${offering.subject.code} · ${activityType === 'theory' ? 'Teoría' : 'Práctica'}`
  const { ref, isDragging } = useDraggable<OfferingDragData>({
    id: `offering-${offering.id}-${activityType}`,
    data: { offeringId: offering.id, activityType, label },
    disabled,
  })
  return (
    <article className={`rounded-lg border bg-card p-3 ${isDragging ? 'opacity-40' : ''}`}>
      <div className="flex items-start gap-2">
        <button
          ref={ref}
          type="button"
          disabled={disabled}
          className="mt-0.5 rounded p-1 text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/32 disabled:cursor-not-allowed disabled:opacity-40"
          aria-label={`Arrastrar ${label} al horario`}
        >
          <GripVertical aria-hidden="true" size={18} />
        </button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-foreground">{offering.subject.name}</p>
          <p className="text-xs text-muted-foreground">{label} · Semestre {offering.semester}</p>
        </div>
      </div>
      <Button type="button" variant="outline" size="sm" className="mt-3 w-full" disabled={disabled} onClick={onAdd}>
        Agregar al horario
      </Button>
    </article>
  )
}
