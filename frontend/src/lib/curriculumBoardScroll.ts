export interface BoardColumn {
  semester: number
  left: number
  right: number
}

/** The first semester that does not fit in the board's view on its right edge (cut off or fully hidden), or null when everything fits. */
export function firstHiddenSemester(view: { left: number; right: number }, columns: BoardColumn[], tolerance = 1): number | null {
  return columns.find((column) => column.right > view.right + tolerance)?.semester ?? null
}

/** The scroll offset that puts a column at the start edge of the board. */
export function scrollOffsetFor(view: { left: number }, column: { left: number }, scrollLeft: number): number {
  return Math.max(0, scrollLeft + (column.left - view.left))
}
