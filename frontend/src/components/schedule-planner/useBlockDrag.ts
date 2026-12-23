import { useRef, useState } from 'react'
import type { RefObject } from 'react'
import type { DragEndEvent, DragMoveEvent, DragStartEvent } from '@dnd-kit/react'

import type { AcademicScheduleBlock } from '@/api/types'
import { dragShift, moveRefusal, plannerErrorMessage, previewMoves, refusalLead, resizeSlot, shiftSlot } from '@/lib/schedulePlannerBulk'
import type { BlockPreview, Slot } from '@/lib/schedulePlannerBulk'

import { CELL_HEIGHT_PX, contextOf, markDragEnd } from './plannerUi'
import type { BlockActions, GhostBox, PlannerData } from './plannerUi'
import type { BulkActions } from './useBulkActions'

interface DragState {
  ids: number[]
  columnWidth: number
  origin: { x: number; y: number; scrollX: number; scrollY: number }
}

/**
 * Moving and resizing blocks with the pointer. While the pointer moves it computes, on every step, where the blocks
 * would land and whether that place is free (the ghost boxes and the status line); on drop it applies the move only
 * when the place is free, and otherwise says why and what to do.
 */
export function useBlockDrag({
  data,
  selection,
  gridRef,
  bulk,
  onError,
  onAnnounce,
}: {
  data: PlannerData | null
  selection: number[]
  gridRef: RefObject<HTMLDivElement | null>
  bulk: Pick<BulkActions, 'moveBlocks'>
  onError: (message: string | null) => void
  onAnnounce: (message: string) => void
}) {
  const [preview, setPreview] = useState<BlockPreview[] | null>(null)
  const [draggingIds, setDraggingIds] = useState<number[]>([])
  const dragRef = useRef<DragState | null>(null)
  const lastPreviewRef = useRef<BlockPreview[] | null>(null)

  // How far the content has scrolled (the grid has its own scrollbars and the page can scroll too), so a drag that autoscrolls still lands right.
  const scrollOffset = () => ({
    scrollX: (gridRef.current?.scrollLeft ?? 0) + window.scrollX,
    scrollY: (gridRef.current?.scrollTop ?? 0) + window.scrollY,
  })

  const previewFor = (ids: number[], slotFor: (block: AcademicScheduleBlock) => Slot) => {
    if (!data) return null
    const changes = ids.flatMap((id) => {
      const block = data.blocks.find((item) => item.id === id)
      return block ? [{ block, target: slotFor(block) }] : []
    })
    return previewMoves(changes, contextOf(data))
  }

  // Applies a drop or a resize. Nothing is sent when the preview already knows the place is not free.
  const commit = async (previews: BlockPreview[]) => {
    const changed = previews.filter((item) => item.changed)
    if (!changed.length) return
    const blocked = changed.filter((item) => !item.ok)
    if (blocked.length) {
      onError(moveRefusal(blocked, data?.blocks))
      onAnnounce(`${refusalLead(blocked, data?.blocks)}: ese horario no está libre.`)
      return
    }
    onError(null)
    try {
      await bulk.moveBlocks(changed)
      onAnnounce('Bloque movido. Puedes deshacerlo desde el aviso.')
    } catch (caught) { onError(plannerErrorMessage(caught)) }
  }

  const finish = () => {
    dragRef.current = null
    lastPreviewRef.current = null
    setPreview(null)
    setDraggingIds([])
    markDragEnd()
  }

  return {
    preview,
    draggingIds,
    ghosts: (preview ?? []).filter((item) => item.changed).map((item): GhostBox => ({
      key: `ghost-${item.blockId}`, blockId: item.blockId, target: item.target, ok: item.ok, problems: item.problems,
    })),

    /** Each handler returns true when the event was about a block (otherwise it is an offering being dragged). */
    onDragStart(event: DragStartEvent) {
      const source = event.operation.source?.data as { blockId?: number } | undefined
      if (source?.blockId === undefined) return false
      const ids = selection.includes(source.blockId) ? selection : [source.blockId]
      const cell = gridRef.current?.querySelector('td[data-weekday]')
      // The block does not follow the pointer by itself (no feedback element), so the pointer's own movement is measured here.
      const activator = event.operation.activatorEvent as { clientX?: number; clientY?: number } | null
      dragRef.current = {
        ids,
        columnWidth: cell?.getBoundingClientRect().width ?? 160,
        origin: { x: activator?.clientX ?? 0, y: activator?.clientY ?? 0, ...scrollOffset() },
      }
      lastPreviewRef.current = null
      setDraggingIds(ids)
      onAnnounce('Moviendo el bloque. Suéltalo en el horario nuevo; sin mouse, usa “Mover o cambiar horario” del menú del bloque.')
      return true
    },

    onDragMove(event: DragMoveEvent) {
      const drag = dragRef.current
      if (!drag) return false
      if (!event.to) return true
      const now = scrollOffset()
      const shift = dragShift(
        event.to.x - drag.origin.x + (now.scrollX - drag.origin.scrollX),
        event.to.y - drag.origin.y + (now.scrollY - drag.origin.scrollY),
        { columnWidth: drag.columnWidth, rowHeight: CELL_HEIGHT_PX },
      )
      const previews = previewFor(drag.ids, (block) => shiftSlot(block, shift))
      lastPreviewRef.current = previews
      setPreview(previews)
      return true
    },

    onDragEnd(event: DragEndEvent) {
      if (!dragRef.current) return false
      const previews = lastPreviewRef.current
      finish()
      if (event.canceled || !previews) onAnnounce('Movimiento cancelado.')
      else void commit(previews)
      return true
    },

    /** The bottom-edge handle of a block: only the end moves. */
    onResize(block: AcademicScheduleBlock, dy: number, phase: Parameters<BlockActions['onResize']>[2]) {
      if (phase === 'start') { setDraggingIds([block.id]); return }
      if (phase === 'cancel') { setDraggingIds([]); setPreview(null); return }
      const previews = previewFor([block.id], () => resizeSlot(block, dy, CELL_HEIGHT_PX))
      if (phase === 'move') { setPreview(previews); return }
      finish()
      if (previews) void commit(previews)
    },
  }
}
