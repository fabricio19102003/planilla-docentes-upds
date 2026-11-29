import { useDroppable } from '@dnd-kit/react'
import { Check, TriangleAlert } from 'lucide-react'

import type { AcademicScheduleAssignment, AcademicScheduleBlock, ClashKind, ScheduleWeekday } from '@/api/types'
import { slotPlacement, WEEKDAY_NAMES } from '@/lib/schedulePlannerBulk'
import { scheduleCellId, SCHEDULE_WEEKDAYS } from '@/lib/schedulePlannerState'
import type { BlockLayout } from '@/lib/schedulePlannerState'
import { cn } from '@/lib/utils'

import { BlockChip } from './BlockChip'
import { CELL_HEIGHT_PX } from './plannerUi'
import type { BlockActions, GhostBox } from './plannerUi'

/** One 30-minute drop cell. Blocks that start inside it are drawn here, as are the landing boxes of a drag. */
export function ScheduleCell({
  weekday,
  time,
  blocks,
  ghosts,
  disabled,
  dropDisabled,
  currentAssignments,
  layouts,
  clashKinds,
  selectedIds,
  showCheckboxes,
  draggingIds,
  actions,
}: {
  weekday: ScheduleWeekday
  time: string
  blocks: AcademicScheduleBlock[]
  ghosts: GhostBox[]
  disabled: boolean
  /** True while a block (not an offering) is being dragged: cells must not light up as drop targets. */
  dropDisabled: boolean
  currentAssignments: Record<number, AcademicScheduleAssignment | null>
  layouts: Record<number, BlockLayout>
  clashKinds: Record<number, ClashKind[]>
  selectedIds: number[]
  showCheckboxes: boolean
  draggingIds: number[]
  actions: BlockActions
}) {
  const { ref, isDropTarget } = useDroppable({ id: scheduleCellId(weekday, time), disabled: disabled || dropDisabled })
  return (
    <td
      ref={ref}
      data-weekday={weekday}
      className={`relative h-12 min-w-40 border-l border-t p-1 align-top transition-colors ${isDropTarget ? 'bg-info/8 ring-2 ring-inset ring-info/32' : 'bg-card'}`}
      aria-label={`${SCHEDULE_WEEKDAYS.find((day) => day.value === weekday)?.label}, ${time}`}
    >
      {blocks.map((block) => (
        <BlockChip
          key={block.id}
          block={block}
          teacherName={currentAssignments[block.id]?.teacher_name}
          kinds={clashKinds[block.id] ?? []}
          layout={layouts[block.id] ?? { offsetMinutes: 0, durationMinutes: 30, lane: 0, lanes: 1 }}
          selected={selectedIds.includes(block.id)}
          showCheckbox={showCheckboxes}
          dragging={draggingIds.includes(block.id)}
          editable={!disabled}
          actions={actions}
        />
      ))}
      {ghosts.map((ghost) => {
        const { offsetMinutes, durationMinutes } = slotPlacement(ghost.target)
        return (
          <div
            key={ghost.key}
            aria-hidden="true"
            style={{
              top: `${(offsetMinutes / 30) * CELL_HEIGHT_PX}px`,
              height: `${Math.max((durationMinutes / 30) * CELL_HEIGHT_PX - 2, 20)}px`,
            }}
            className={cn(
              'pointer-events-none absolute inset-x-0.5 z-[5] flex items-start gap-1 overflow-hidden rounded-md border-2 border-dashed px-1.5 py-1 text-xs font-semibold tabular-nums',
              ghost.ok ? 'border-success bg-success/10 text-success-foreground' : 'border-destructive bg-destructive/10 text-destructive-foreground',
            )}
          >
            {ghost.ok ? <Check size={14} className="mt-px shrink-0" /> : <TriangleAlert size={14} className="mt-px shrink-0" />}
            <span className="truncate">{WEEKDAY_NAMES[ghost.target.weekday]} {ghost.target.start_time}–{ghost.target.end_time}</span>
          </div>
        )
      })}
    </td>
  )
}
