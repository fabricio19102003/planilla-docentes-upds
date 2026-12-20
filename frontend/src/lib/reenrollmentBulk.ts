// Pure helpers of the Registro inbox table: column sort and the bulk «Tomar selección» / «Asignar a…» bar.

import type { Assignee } from './reenrollmentState.ts'

export type InboxSort = 'submitted' | 'semester' | 'student' | 'payment'
export type SortDirection = 'asc' | 'desc'
export interface SortState { sort?: InboxSort | ''; dir?: SortDirection }

/** Without a sort the server lists the oldest submission first, which is «Enviada» ascending. */
export const DEFAULT_SORT: { sort: InboxSort; dir: SortDirection } = { sort: 'submitted', dir: 'asc' }

/** The sort in force, with the server default filled in. */
export function effectiveSort(state: SortState): { sort: InboxSort; dir: SortDirection } {
  return { sort: state.sort || DEFAULT_SORT.sort, dir: state.sort ? (state.dir ?? 'asc') : DEFAULT_SORT.dir }
}

/** Clicking a heading sorts by it ascending; clicking the one in force flips the direction. */
export function nextSort(state: SortState, column: InboxSort): { sort: InboxSort; dir: SortDirection } {
  const current = effectiveSort(state)
  return { sort: column, dir: current.sort === column && current.dir === 'asc' ? 'desc' : 'asc' }
}

export function ariaSort(state: SortState, column: InboxSort): 'ascending' | 'descending' | 'none' {
  const current = effectiveSort(state)
  if (current.sort !== column) return 'none'
  return current.dir === 'asc' ? 'ascending' : 'descending'
}

/** The server takes at most this many requests per bulk call (the size of a page of the inbox is smaller). */
export const BULK_MAX = 100

/** Why the bulk actions are off, or null when they can run. */
export function bulkBlockReason(selected: number): string | null {
  if (selected > BULK_MAX) return `Selecciona hasta ${BULK_MAX} solicitudes por vez; quita ${selected - BULK_MAX} de la selección.`
  return null
}

export function selectionLabel(count: number): string {
  return count === 1 ? '1 solicitud seleccionada' : `${count} solicitudes seleccionadas`
}

export type BulkRowStatus = 'assigned' | 'unchanged' | 'not_found'
export interface BulkAssignResult {
  assignee: Assignee | null
  assigned: number
  unchanged: number
  failed: number
  results: { id: number; status: BulkRowStatus; detail: string | null }[]
}

const requests = (count: number) => (count === 1 ? '1 solicitud' : `${count} solicitudes`)

/** What happened, in one sentence per outcome: «Asignaste 3 solicitudes a Ana Pérez. 1 ya era suya. No se pudo: #41 (…)». */
export function bulkSummary(result: BulkAssignResult, currentUserId: number | undefined): string {
  const parts: string[] = []
  if (result.assigned > 0) {
    if (result.assignee === null) parts.push(`Quitaste el responsable de ${requests(result.assigned)}.`)
    else if (result.assignee.id === currentUserId) parts.push(`Tomaste ${requests(result.assigned)}.`)
    else parts.push(`Asignaste ${requests(result.assigned)} a ${result.assignee.full_name}.`)
  }
  if (result.unchanged > 0) {
    parts.push(result.unchanged === 1 ? '1 ya estaba así.' : `${result.unchanged} ya estaban así.`)
  }
  const failures = result.results.filter((row) => row.status === 'not_found')
  if (failures.length > 0) parts.push(`No se pudo: ${failures.map((row) => `#${row.id} (${row.detail ?? 'error'})`).join(', ')}.`)
  return parts.join(' ') || 'No hubo cambios.'
}

/** The ids that stay selected after a bulk call: the rows that failed, so they can be retried. */
export function failedIds(result: BulkAssignResult): number[] {
  return result.results.filter((row) => row.status === 'not_found').map((row) => row.id)
}

/** Add or remove ids from a selection without mutating it. */
export function toggleIds(selection: ReadonlySet<number>, ids: number[], on: boolean): Set<number> {
  const next = new Set(selection)
  ids.forEach((id) => (on ? next.add(id) : next.delete(id)))
  return next
}
