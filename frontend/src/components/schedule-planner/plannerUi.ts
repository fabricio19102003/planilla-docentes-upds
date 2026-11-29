import type {
  AcademicGroup,
  AcademicScheduleAssignment,
  AcademicScheduleBlock,
  AcademicScheduleDraft,
  Classroom,
  ScheduleActivityType,
  SubjectOffering,
} from '@/api/types'
import type { PlannerContext, PreviewProblem, Slot } from '@/lib/schedulePlannerBulk'

// One look for every native <select> in the planner, so the draft picker and the dialog fields match.
export const SELECT_CLASS = 'h-10 w-full rounded-md border bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/32'

// Height of one 30-minute drop cell (h-12); blocks are positioned against it.
export const CELL_HEIGHT_PX = 48

export type OfferingDragData = { offeringId: number; activityType: ScheduleActivityType; label: string }
export type BlockDragData = { blockId: number }

/** What the planner knows about the open draft; every dialog and the grid read from this one object. */
export interface PlannerData {
  draft: AcademicScheduleDraft
  editable: boolean
  referenceDate: string
  blocks: AcademicScheduleBlock[]
  assignmentsByBlock: Record<number, AcademicScheduleAssignment[]>
  currentAssignments: Record<number, AcademicScheduleAssignment | null>
  /** Active offerings, groups and classrooms of the draft's program and period. */
  offerings: SubjectOffering[]
  groups: AcademicGroup[]
  classrooms: Classroom[]
}

/** The box that shows where a dragged block would land and whether that is allowed. */
export interface GhostBox {
  key: string
  blockId: number
  target: Slot
  ok: boolean
  problems: PreviewProblem[]
}

export type ResizePhase = 'start' | 'move' | 'end' | 'cancel'

export interface BlockActions {
  onSelect: (blockId: number, additive: boolean) => void
  onToggle: (blockId: number) => void
  onEdit: (block: AcademicScheduleBlock) => void
  onDelete: (block: AcademicScheduleBlock) => void
  onAssign: (block: AcademicScheduleBlock) => void
  onHistory: (block: AcademicScheduleBlock) => void
  onMove: (block: AcademicScheduleBlock) => void
  onResize: (block: AcademicScheduleBlock, dy: number, phase: ResizePhase) => void
}

// A drag ends with a click on the same element; the chip ignores that click so the drop does not also select.
let lastDragEndAt = 0
export const markDragEnd = () => { lastDragEndAt = performance.now() }
export const justDragged = () => performance.now() - lastDragEndAt < 250

/** The inputs of the client-side preview for the draft that is open. */
export function contextOf(data: PlannerData): PlannerContext {
  return {
    blocks: data.blocks,
    assignmentsByBlock: data.assignmentsByBlock,
    referenceDate: data.referenceDate,
    classrooms: data.classrooms.map(({ id, code, capacity }) => ({ id, code, capacity })),
  }
}

/** How long the "Deshacer" toast stays (the spec asks for at least 10 s). */
export const UNDO_TOAST_MS = 12000
