import { useRef } from 'react'
import type { MouseEvent, PointerEvent } from 'react'
import { Feedback, PointerActivationConstraints, PointerSensor } from '@dnd-kit/dom'
import { useDraggable } from '@dnd-kit/react'
import { History, MoreVertical, Move, Pencil, Trash2, UserRoundPlus } from 'lucide-react'

import type { AcademicScheduleBlock, ClashKind } from '@/api/types'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { TONE_CHIP, TONE_DOT, TONE_TEXT } from '@/components/shared/tones'
import { Checkbox } from '@/components/ui/checkbox'
import { Menu, MenuItem, MenuPopup, MenuTrigger } from '@/components/ui/menu'
import { WEEKDAY_NAMES } from '@/lib/schedulePlannerBulk'
import type { BlockLayout } from '@/lib/schedulePlannerState'
import { clashLabel } from '@/lib/scheduleConflictsState'
import { blockTone } from '@/lib/schedulePlannerView'
import { cn } from '@/lib/utils'

import { CELL_HEIGHT_PX, justDragged } from './plannerUi'
import type { BlockActions, BlockDragData } from './plannerUi'

// The block stays where it is while dragging (a dashed box in the grid shows the landing spot), so no feedback element.
const BLOCK_PLUGINS = [Feedback.configure({ feedback: 'none' })]
// Mouse and pen start dragging after a few pixels; touch needs a long press so scrolling the grid keeps working.
const BLOCK_SENSORS = [
  PointerSensor.configure({
    activationConstraints: (event) => (
      event.pointerType === 'touch'
        ? [new PointerActivationConstraints.Delay({ value: 350, tolerance: 8 })]
        : [new PointerActivationConstraints.Distance({ value: 4 })]
    ),
    preventActivation: (event, source) => (
      (event.target instanceof Element && Boolean(event.target.closest('[data-resize-handle]')))
      || Boolean(PointerSensor.defaults.preventActivation?.(event, source))
    ),
  }),
]

/**
 * A block of the weekly grid: draggable to move, with a checkbox to select it, a handle on its bottom edge
 * to change the duration and a menu with the keyboard- and touch-friendly alternatives.
 */
export function BlockChip({
  block,
  teacherName,
  kinds,
  layout,
  selected,
  showCheckbox,
  dragging,
  editable,
  actions,
}: {
  block: AcademicScheduleBlock
  teacherName: string | undefined
  kinds: ClashKind[]
  layout: BlockLayout
  selected: boolean
  /** Selection mode: the checkbox is always visible (it also is on touch screens). */
  showCheckbox: boolean
  dragging: boolean
  editable: boolean
  actions: BlockActions
}) {
  const { tone, dashed } = blockTone(block)
  const { ref } = useDraggable<BlockDragData>({
    id: `block-${block.id}`,
    data: { blockId: block.id },
    disabled: !editable,
    sensors: BLOCK_SENSORS,
    plugins: BLOCK_PLUGINS,
  })
  const resizeFrom = useRef<number | null>(null)
  const { offsetMinutes, durationMinutes, lane, lanes } = layout
  const start = block.start_time.slice(0, 5)
  const end = block.end_time.slice(0, 5)
  const activity = block.activity_type === 'theory' ? 'teoría' : 'práctica'
  const description = [
    block.offering.subject.name, activity, `grupo ${block.group.code}`,
    `${WEEKDAY_NAMES[block.weekday]} de ${start} a ${end}`, `aula ${block.classroom.code}`, teacherName ?? 'sin docente',
  ].join(', ')

  const handleClick = (event: MouseEvent<HTMLDivElement>) => {
    // Clicks inside the menu popup bubble through the React tree too; only clicks on the block itself select it.
    if (!editable || justDragged() || !event.currentTarget.contains(event.target as Node)) return
    if ((event.target as Element).closest('[data-no-select]')) return
    actions.onSelect(block.id, event.ctrlKey || event.metaKey || event.shiftKey)
  }

  const resizeDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    resizeFrom.current = event.clientY
    actions.onResize(block, 0, 'start')
  }
  const resizeMove = (event: PointerEvent<HTMLDivElement>) => {
    if (resizeFrom.current !== null) actions.onResize(block, event.clientY - resizeFrom.current, 'move')
  }
  const resizeUp = (event: PointerEvent<HTMLDivElement>) => {
    if (resizeFrom.current === null) return
    const dy = event.clientY - resizeFrom.current
    resizeFrom.current = null
    actions.onResize(block, dy, 'end')
  }
  const resizeCancel = () => {
    if (resizeFrom.current === null) return
    resizeFrom.current = null
    actions.onResize(block, 0, 'cancel')
  }

  return (
    <div
      ref={ref}
      role="group"
      aria-label={`${description}${kinds.length ? `. Choque: ${kinds.map(clashLabel).join(', ')}` : ''}${selected ? '. Seleccionado' : ''}`}
      data-block-id={block.id}
      data-selected={selected || undefined}
      onClick={handleClick}
      onKeyDown={(event) => {
        // Optional shortcut from the block's checkbox or menu button; keys typed inside the menu popup (a portal) are not ours.
        if (editable && event.key.toLowerCase() === 'm' && !event.ctrlKey && !event.metaKey && !event.altKey && event.currentTarget.contains(event.target as Node)) {
          event.preventDefault()
          actions.onMove(block)
        }
      }}
      style={{
        top: `${(offsetMinutes / 30) * CELL_HEIGHT_PX}px`,
        height: `${Math.max((durationMinutes / 30) * CELL_HEIGHT_PX - 2, 20)}px`,
        left: `calc(${(lane / lanes) * 100}% + 2px)`,
        width: `calc(${100 / lanes}% - 4px)`,
      }}
      className={cn(
        'group/block absolute z-[1] select-none [-webkit-touch-callout:none] overflow-hidden rounded-md border py-1.5 pl-3 pr-1 text-xs',
        TONE_CHIP[tone],
        'text-foreground',
        dashed ? 'border-dashed border-foreground/40' : 'border-solid border-foreground/15',
        editable && 'cursor-grab',
        kinds.length > 0 && 'ring-2 ring-destructive',
        selected && 'z-[3] outline-2 outline-offset-1 outline-primary',
        dragging && 'opacity-40',
      )}
    >
      <span aria-hidden="true" className={cn('absolute inset-y-0 left-0 w-1', TONE_DOT[tone])} />
      {editable && (
        <span
          data-no-select
          className={cn(
            'absolute bottom-1 right-1 z-[2] inline-flex rounded bg-card/90 p-0.5 transition-opacity',
            selected || showCheckbox ? 'opacity-100' : 'opacity-0 focus-within:opacity-100 group-hover/block:opacity-100 pointer-coarse:opacity-100',
          )}
        >
          <Checkbox
            checked={selected}
            onCheckedChange={() => actions.onToggle(block.id)}
            aria-label={`Seleccionar ${block.offering.subject.name}, grupo ${block.group.code}, ${WEEKDAY_NAMES[block.weekday]} ${start}`}
            className="pointer-coarse:size-6"
          />
        </span>
      )}
      <div className="flex items-start justify-between gap-1">
        <div className="min-w-0">
          <p className={cn('truncate font-semibold', TONE_TEXT[tone])}>{block.offering.subject.code} · {block.group.code}</p>
          <p className="tabular-nums">{start}–{end} · {block.paid_hours} h</p>
        </div>
        <div className="flex shrink-0 items-center">
          <Menu>
            <MenuTrigger
              render={
                <button
                  type="button"
                  data-no-select
                  className="shrink-0 rounded p-1 text-muted-foreground hover:bg-card/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/32"
                  aria-label={`Acciones del bloque ${block.offering.subject.code}`}
                />
              }
            >
              <MoreVertical aria-hidden="true" size={14} />
            </MenuTrigger>
            <MenuPopup align="end" className="min-w-48">
              <MenuItem disabled={!editable} onClick={() => actions.onAssign(block)}>
                <UserRoundPlus aria-hidden="true" />
                {teacherName ? 'Reemplazar docente' : 'Asignar docente'}
              </MenuItem>
              <MenuItem disabled={!editable} onClick={() => actions.onMove(block)}>
                <Move aria-hidden="true" />
                Mover o cambiar horario
              </MenuItem>
              <MenuItem onClick={() => actions.onHistory(block)}>
                <History aria-hidden="true" />
                Historial de asignaciones
              </MenuItem>
              <MenuItem disabled={!editable} onClick={() => actions.onEdit(block)}>
                <Pencil aria-hidden="true" />
                Editar bloque
              </MenuItem>
              <MenuItem variant="destructive" disabled={!editable} onClick={() => actions.onDelete(block)}>
                <Trash2 aria-hidden="true" />
                Eliminar bloque
              </MenuItem>
            </MenuPopup>
          </Menu>
        </div>
      </div>
      <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
        <span className="text-muted-foreground">{block.classroom.code}</span>
        {teacherName
          ? <span className="min-w-0 truncate font-medium">{teacherName}</span>
          : <StatusBadge tone="warning">Sin docente</StatusBadge>}
        {kinds.length > 0 && <StatusBadge tone="destructive">Choque: {kinds.map(clashLabel).join(', ')}</StatusBadge>}
      </div>
      {editable && (
        <div
          data-resize-handle
          data-no-select
          aria-hidden="true"
          onPointerDown={resizeDown}
          onPointerMove={resizeMove}
          onPointerUp={resizeUp}
          onPointerCancel={resizeCancel}
          className="absolute inset-x-3 bottom-0 flex h-2.5 cursor-ns-resize touch-none items-end justify-center pointer-coarse:h-4"
        >
          <span
            className={cn(
              'mb-0.5 h-0.5 w-6 rounded-full bg-muted-foreground transition-opacity',
              selected || showCheckbox ? 'opacity-70' : 'opacity-0 group-hover/block:opacity-70 pointer-coarse:opacity-70',
            )}
          />
        </div>
      )}
    </div>
  )
}
