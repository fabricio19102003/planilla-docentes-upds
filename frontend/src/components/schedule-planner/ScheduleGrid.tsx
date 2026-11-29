import type { RefObject } from 'react'
import { useMemo } from 'react'

import type { AcademicScheduleAssignment, AcademicScheduleBlock, ClashKind } from '@/api/types'
import { slotPlacement } from '@/lib/schedulePlannerBulk'
import { cellForStart, SCHEDULE_TIMES, SCHEDULE_WEEKDAYS } from '@/lib/schedulePlannerState'
import type { BlockLayout } from '@/lib/schedulePlannerState'

import { ScheduleCell } from './ScheduleCell'
import type { BlockActions, GhostBox } from './plannerUi'

/** The weekly grid: Monday to Saturday in 30-minute rows from 06:00, with blocks placed by their exact times. */
export function ScheduleGrid({
  blocks,
  ghosts,
  editable,
  blockDragActive,
  currentAssignments,
  layouts,
  clashKinds,
  selectedIds,
  showCheckboxes,
  draggingIds,
  actions,
  containerRef,
}: {
  blocks: AcademicScheduleBlock[]
  ghosts: GhostBox[]
  editable: boolean
  blockDragActive: boolean
  currentAssignments: Record<number, AcademicScheduleAssignment | null>
  layouts: Record<number, BlockLayout>
  clashKinds: Record<number, ClashKind[]>
  selectedIds: number[]
  showCheckboxes: boolean
  draggingIds: number[]
  actions: BlockActions
  containerRef: RefObject<HTMLDivElement | null>
}) {
  const blocksByCell = useMemo(() => {
    const grouped = new Map<string, AcademicScheduleBlock[]>()
    for (const block of blocks) {
      const key = `${block.weekday}|${cellForStart(block.start_time.slice(0, 5))}`
      grouped.set(key, [...(grouped.get(key) ?? []), block])
    }
    return grouped
  }, [blocks])
  const ghostsByCell = useMemo(() => {
    const grouped = new Map<string, GhostBox[]>()
    for (const ghost of ghosts) {
      const key = `${ghost.target.weekday}|${slotPlacement(ghost.target).cell}`
      grouped.set(key, [...(grouped.get(key) ?? []), ghost])
    }
    return grouped
  }, [ghosts])
  return (
    <div ref={containerRef} className="max-h-[70vh] overflow-auto rounded-xl border bg-card">
      <table className="w-full border-collapse text-left text-sm">
        <thead className="sticky top-0 z-10 bg-muted text-foreground">
          <tr><th scope="col" className="min-w-20 p-3">Hora</th>{SCHEDULE_WEEKDAYS.map((day) => <th key={day.value} scope="col" className="min-w-40 border-l p-3">{day.label}</th>)}</tr>
        </thead>
        <tbody>
          {SCHEDULE_TIMES.map((time) => <tr key={time}>
            <th scope="row" className="border-t bg-muted/40 px-2 py-1 align-top text-xs tabular-nums font-medium text-muted-foreground">{time}</th>
            {SCHEDULE_WEEKDAYS.map((day) => (
              <ScheduleCell
                key={day.value}
                weekday={day.value}
                time={time}
                disabled={!editable}
                dropDisabled={blockDragActive}
                blocks={blocksByCell.get(`${day.value}|${time}`) ?? []}
                ghosts={ghostsByCell.get(`${day.value}|${time}`) ?? []}
                currentAssignments={currentAssignments}
                layouts={layouts}
                clashKinds={clashKinds}
                selectedIds={selectedIds}
                showCheckboxes={showCheckboxes}
                draggingIds={draggingIds}
                actions={actions}
              />
            ))}
          </tr>)}
        </tbody>
      </table>
    </div>
  )
}
