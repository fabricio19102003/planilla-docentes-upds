import type { RefObject } from 'react'
import { useEffect, useMemo, useState } from 'react'

import type { AcademicScheduleAssignment, AcademicScheduleBlock, ClashKind } from '@/api/types'
import { slotPlacement } from '@/lib/schedulePlannerBulk'
import { Button } from '@/components/ui/button'
import { cellForStart, SCHEDULE_TIMES, SCHEDULE_WEEKDAYS } from '@/lib/schedulePlannerState'
import type { BlockLayout } from '@/lib/schedulePlannerState'

import { ScheduleCell } from './ScheduleCell'
import type { BlockActions, GhostBox } from './plannerUi'

/** The weekly grid: Monday to Saturday in 30-minute rows from 06:00, with blocks placed by their exact times.
 * Six days fit in 41 rem; on a narrower screen an arrow names the first day out of view. */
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
  // First day whose column is cut off at the right edge of the scroll area, if any.
  const [hiddenDay, setHiddenDay] = useState<string | null>(null)
  useEffect(() => {
    const scroller = containerRef.current
    if (!scroller) return
    const update = () => {
      const edge = scroller.getBoundingClientRect().right
      const cut = [...scroller.querySelectorAll<HTMLElement>('th[data-day]')].find((header) => header.getBoundingClientRect().right > edge + 1)
      setHiddenDay(cut?.dataset.day ?? null)
    }
    scroller.addEventListener('scroll', update, { passive: true })
    const observer = new ResizeObserver(update)
    observer.observe(scroller)
    return () => { scroller.removeEventListener('scroll', update); observer.disconnect() }
  }, [containerRef])
  const ghostsByCell = useMemo(() => {
    const grouped = new Map<string, GhostBox[]>()
    for (const ghost of ghosts) {
      const key = `${ghost.target.weekday}|${slotPlacement(ghost.target).cell}`
      grouped.set(key, [...(grouped.get(key) ?? []), ghost])
    }
    return grouped
  }, [ghosts])
  return (
    <div className="relative">
    <div ref={containerRef} className="max-h-[calc(100dvh-9rem)] min-h-96 overflow-auto rounded-xl border bg-card">
      <table className="w-full min-w-[41rem] table-fixed border-collapse text-left text-sm">
        <thead className="sticky top-0 z-10 bg-muted text-foreground">
          <tr><th scope="col" className="w-14 p-2">Hora</th>{SCHEDULE_WEEKDAYS.map((day) => <th key={day.value} scope="col" data-day={day.label} className="border-l p-2">{day.label}</th>)}</tr>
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
    {hiddenDay && (
      <>
        <span aria-hidden="true" className="pointer-events-none absolute inset-y-px right-px w-10 rounded-r-xl bg-gradient-to-l from-card via-card/80 to-transparent" />
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="absolute right-2 top-2 z-20 shadow-sm"
          aria-label={`Ver más días: ${hiddenDay}`}
          onClick={() => containerRef.current?.scrollBy({ left: Math.max(containerRef.current.clientWidth * 0.7, 160), behavior: 'smooth' })}
        >
          {hiddenDay} →
        </Button>
      </>
    )}
    </div>
  )
}
