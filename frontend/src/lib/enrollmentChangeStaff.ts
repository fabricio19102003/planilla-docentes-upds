// Registro's side of the changes of completed re-enrollments (enrollment-changes C8-C13): board, sheet and window dates.

import { groupMoves, pendingChange, removedSubjects, type Change, type ChangeKind, type ChangeStatus, type ChangeSubject, type DraftProblem } from './enrollmentChanges.ts'
import type { Assignee, BadgeVariant } from './reenrollmentState.ts'

export interface ChangeRow extends Change {
  student: { id: number; full_name: string; document_number: string }
  request_id: number
  assignee: Assignee | null
}

export interface ChangeEvent {
  id: number
  kind: string
  actor_name: string
  /** Null when the student did it. */
  actor_user_id?: number | null
  message: string | null
  details: Record<string, unknown> | null
  /** UTC, no zone suffix. */
  created_at: string
}

export interface ChangeDetail extends ChangeRow {
  events: ChangeEvent[]
  /** Why it cannot be completed now. */
  blocks: string[]
}

export interface ChangeList {
  items: ChangeRow[]
  total: number
  page: number
  page_size: number
}

export const CHANGE_KIND_LABELS: Record<ChangeKind, string> = { cambio_grupo: 'Cambio de grupo', retiro_materia: 'Retiro de materia' }
export const CHANGE_KIND_VARIANTS: Record<ChangeKind, BadgeVariant> = { cambio_grupo: 'info', retiro_materia: 'error' }

export const CHANGE_STATUS: Record<ChangeStatus, { label: string; variant: BadgeVariant }> = {
  pendiente: { label: 'Pendiente', variant: 'warning' },
  realizado: { label: 'Realizado', variant: 'success' },
  rechazado: { label: 'Rechazado', variant: 'error' },
  cancelado: { label: 'Cancelado', variant: 'outline' },
}

const COLUMNS: ChangeStatus[] = ['pendiente', 'realizado', 'rechazado', 'cancelado']

/** Cancelled changes are the student's own: a column only when asked for. */
export function changeColumns(showCancelled: boolean): ChangeStatus[] {
  return showCancelled ? COLUMNS : COLUMNS.filter((status) => status !== 'cancelado')
}

export type ChangeDropAction = { kind: 'none' | 'complete' | 'reject' } | { kind: 'refuse'; reason: string }

/** What a drop asks for. It only opens the sheet: both outcomes need Registro to confirm something there. */
export function changeDropAction(from: ChangeStatus, to: ChangeStatus): ChangeDropAction {
  if (from === to) return { kind: 'none' }
  if (from !== 'pendiente') return { kind: 'refuse', reason: 'El cambio ya está cerrado y no se mueve: ábrelo para ver cómo terminó.' }
  if (to === 'cancelado') return { kind: 'refuse', reason: 'Cancelar es del estudiante. Si no corresponde, recházalo con un motivo.' }
  return { kind: to === 'realizado' ? 'complete' : 'reject' }
}

export const CHANGE_PAGE_SIZE = 25

export interface ChangeFilters {
  status: ChangeStatus | ''
  kind: ChangeKind | ''
  /** `me`, `none` or the id of a staff member; empty for everybody. */
  assignee: string
  search: string
  page: number
}

export const emptyChangeFilters = (): ChangeFilters => ({ status: 'pendiente', kind: '', assignee: '', search: '', page: 1 })

export function changeQueryParams(windowId: number, filters: ChangeFilters, pageSize = CHANGE_PAGE_SIZE): Record<string, string | number> {
  const params: Record<string, string | number> = { window_id: windowId }
  for (const name of ['status', 'kind', 'assignee'] as const) if (filters[name]) params[name] = filters[name]
  if (filters.search.trim()) params.search = filters.search.trim()
  return { ...params, page: filters.page, page_size: pageSize }
}

/** What the change does, one line per group that moves or subject that leaves. */
export function changeLines(change: Pick<Change, 'before' | 'after'>): string[] {
  return [
    ...groupMoves(change).map((move) => `${move.name ?? 'Grupo principal'}: ${move.from ?? 'Por asignar'} → ${move.to ?? 'Por asignar'}`),
    ...removedSubjects(change).map((subject) => `Retira ${subject.name} (${subject.code})`),
  ]
}

const EVENT_LABELS: Record<string, string> = {
  created: 'Creó el cambio',
  completed: 'Marcó el cambio como realizado',
  rejected: 'Rechazó el cambio',
  cancelled: 'Canceló el cambio',
  assigned: 'Asignó el cambio',
  unassigned: 'Quitó el responsable',
  note: 'Nota interna',
  amount_decided: 'Decidió qué monto vale',
}

export function changeEventTitle(event: Pick<ChangeEvent, 'kind' | 'actor_name'> & Partial<Pick<ChangeEvent, 'details' | 'actor_user_id'>>): string {
  const assignee = event.kind === 'assigned' ? event.details?.assignee_name : undefined
  const suffix = typeof assignee === 'string' ? ` a ${assignee}` : ''
  const asked = event.kind === 'created' && event.actor_user_id === null
  return `${event.actor_name} · ${asked ? 'Pidió el cambio' : EVENT_LABELS[event.kind] ?? 'Actualizó el cambio'}${suffix}`
}

/** The confirmation of «Marcar como realizado»: blocked until Registro says it is already done in the old SAADS. */
export function completeChangeSummary(change: Pick<ChangeRow, 'before' | 'after'> & { student: { full_name: string } }, saadsDone: boolean) {
  return {
    title: 'Marcar como realizado',
    confirmLabel: 'Marcar como realizado',
    rows: [
      { label: 'Estudiante', value: change.student.full_name },
      { label: 'Cambio', value: changeLines(change).join(' · ') },
    ],
    consequence: 'Haz primero este cambio en el SAADS antiguo. Al confirmar, se actualizan materias, grupos, horario, comprobante y QR, y se avisa al estudiante.',
    blocked: !saadsDone,
  }
}

/** What Registro reads about the failed subjects of a withdrawal (C23). */
export function staffStillPaid(subjects: ChangeSubject[] | undefined): string | null {
  if (!subjects?.length) return null
  const names = subjects.map((subject) => `${subject.name} (${subject.code})`).join(', ')
  return subjects.length === 1
    ? `Se paga igual aunque no la curse este semestre: ${names}.`
    : `Se pagan igual aunque no las curse este semestre: ${names}.`
}

export const STAFF_DRAFT_PROBLEMS: Record<NonNullable<DraftProblem>, string> = {
  group: 'Elige un grupo distinto al actual.',
  full: 'Ese grupo ya no tiene cupos.',
  clash: 'Ese grupo choca con otra materia del estudiante.',
  subjects: 'Elige al menos una materia.',
  all: 'No se pueden retirar todas las materias: para eso se anula la rematrícula.',
  reason: 'Escribe el motivo (entre 5 y 500 caracteres).',
}

export function createChangeBlock(changes: Change[]): string | null {
  return changes.some(pendingChange) ? 'Hay un cambio pendiente: resuélvelo antes de crear otro.' : null
}

export function windowDeadlines(groupChangesUntil: string, withdrawalsUntil: string) {
  return { group_changes_until: groupChangesUntil || null, withdrawals_until: withdrawalsUntil || null }
}
