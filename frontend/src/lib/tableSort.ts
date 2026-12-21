// Column sort of a server-sorted table: one rule for every list (the first click sorts ascending, the next one flips it).

export type SortDirection = 'asc' | 'desc'
export interface SortState<Column extends string> { sort?: Column | ''; dir?: SortDirection }

/** The sort in force: what the user chose, or the default the server applies when nothing was sent. */
export function effectiveSortOf<Column extends string>(
  state: SortState<Column>, fallback: { sort: Column; dir: SortDirection },
): { sort: Column; dir: SortDirection } {
  return state.sort ? { sort: state.sort, dir: state.dir ?? 'asc' } : fallback
}

/** Clicking a heading sorts by it ascending; clicking the one in force flips the direction. */
export function nextSortOf<Column extends string>(
  state: SortState<Column>, column: Column, fallback: { sort: Column; dir: SortDirection },
): { sort: Column; dir: SortDirection } {
  const current = effectiveSortOf(state, fallback)
  return { sort: column, dir: current.sort === column && current.dir === 'asc' ? 'desc' : 'asc' }
}

export function ariaSortOf<Column extends string>(
  state: SortState<Column>, column: Column, fallback: { sort: Column; dir: SortDirection },
): 'ascending' | 'descending' | 'none' {
  const current = effectiveSortOf(state, fallback)
  if (current.sort !== column) return 'none'
  return current.dir === 'asc' ? 'ascending' : 'descending'
}
