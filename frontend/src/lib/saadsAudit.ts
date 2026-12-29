// Types and pure helpers of the SAADS letters and the SAADS audit (Rematrícula).

import type { ChangeKind, ChangeSide } from './enrollmentChanges.ts'

export type AuditResult = 'coincide' | 'faltan' | 'grupo_distinto' | 'de_mas' | 'realizada_sin_registro' | 'sin_letra' | 'sin_grupo'
type Tone = 'success' | 'warning' | 'error' | 'info' | 'secondary'

export const AUDIT_RESULTS: { value: AuditResult; label: string; variant: Tone }[] = [
  { value: 'coincide', label: 'Coincide', variant: 'success' },
  { value: 'faltan', label: 'Faltan materias', variant: 'warning' },
  { value: 'grupo_distinto', label: 'Grupo distinto', variant: 'warning' },
  { value: 'de_mas', label: 'Materias de más', variant: 'warning' },
  { value: 'realizada_sin_registro', label: 'Realizada sin registro en SAADS', variant: 'error' },
  { value: 'sin_letra', label: 'Sin letra configurada', variant: 'error' },
  { value: 'sin_grupo', label: 'Recursado sin grupo asignado', variant: 'error' },
]

export type AuditTotals = Record<AuditResult, number>

export interface AuditIssue {
  kind: string
  subject_code: string
  name: string
  expected_letter: string | null
  found_letter: string | null
}

export interface PendingChange {
  id: number
  kind: ChangeKind
  before: ChangeSide
  after: ChangeSide
  created_at: string
}

export interface AuditItem {
  request_id: number
  student: string
  document_number: string
  semester: number
  group_code: string
  status: string
  assignee: { id: number; full_name: string } | null
  result: AuditResult
  issues: AuditIssue[]
  pending_change: PendingChange | null
}

export interface AuditReport {
  imported_at: string
  file_name: string | null
  offerings: number
  students: number
}

export interface AuditResponse {
  report: AuditReport | null
  totals: AuditTotals
  items: AuditItem[]
  total: number
  without_ticket_total: number
}

export interface WithoutTicketResponse {
  items: { document_number: string; name: string; subjects: string[] }[]
  total: number
  page: number
  page_size: number
}

export interface SaadsLetterSubject { subject_code: string; saads_code: string; name: string; letter: string | null; source: 'subject' | 'group' | null }
export interface SaadsLetterGroup {
  group_id: number; group_code: string; semester: number; shift: string; default_letter: string | null; subjects: SaadsLetterSubject[]
}
export interface SaadsLettersResponse { groups: SaadsLetterGroup[] }
export interface SaadsLetterEntry { group_id: number; subject_code: string | null; letter: string | null }

export interface SaadsPlanItem {
  subject_code: string; saads_code: string; name: string; kind: 'regular' | 'recursado' | 'pendiente'; group_code: string | null; letter: string | null
}

export interface SaadsStepSide { group_code: string | null; letter: string | null }
/** One subject to type in SAADS for a pending change; `after` null means it is withdrawn. */
export interface SaadsStep { subject_code: string; saads_code: string; name: string; before: SaadsStepSide; after: SaadsStepSide | null }

export interface SaadsReportPreview {
  period: string; offerings: number; subjects: number; students: number; registrations: number
  unknown_documents: string[]; current: AuditReport | null
}

export interface SaadsReportImport {
  import_id: number; period: string; offerings: number; students: number; unknown_documents: string[]; replaced: boolean
}

export interface SaadsReportHistoryRow {
  id: number; file_name: string | null; imported_at: string; user: string | null; offerings: number; students: number
}

export interface CompleteResult { completed: number[]; refused: { request_id: number; reason: string }[] }

export interface AuditFilters { result: AuditResult | ''; semester: string; groupId: string; assignee: string; page: number }

export const AUDIT_PAGE_SIZE = 25

export function resultBadge(result: string): { label: string; variant: Tone } {
  const found = AUDIT_RESULTS.find((r) => r.value === result)
  return found ? { label: found.label, variant: found.variant } : { label: result, variant: 'secondary' }
}

export function totalsInOrder(totals: AuditTotals) {
  return AUDIT_RESULTS.map((r) => ({ ...r, count: totals[r.value] ?? 0 }))
}

const ISSUE_LABELS: Record<string, string> = {
  missing: 'Falta registrar',
  wrong_letter: 'Letra distinta',
  extra: 'De más',
  no_letter: 'Sin letra configurada',
  no_subject: 'Materia sin asignar',
  unscheduled: 'Sin grupo asignado',
}

export function issueLabel(kind: string): string {
  return ISSUE_LABELS[kind] ?? kind
}

export function isSelectable(row: { result: string; status: string }): boolean {
  return row.result === 'coincide' && (row.status === 'pendiente' || row.status === 'observada')
}

export function selectableIds(rows: { request_id: number; result: string; status: string }[]): number[] {
  return rows.filter(isSelectable).map((row) => row.request_id)
}

export function planLetterLabel(letter: string | null): string {
  return letter ?? 'Sin letra'
}

export const LETTER_PATTERN = /^[A-Z]{1,3}$/

export function auditQueryParams(filters: AuditFilters): Record<string, string | number> {
  const params: Record<string, string | number> = {}
  if (filters.result) params.result = filters.result
  if (filters.semester) params.semester = filters.semester
  if (filters.groupId) params.group_id = filters.groupId
  if (filters.assignee) params.assignee = filters.assignee
  params.page = filters.page
  return params
}

export function activeAuditFilters(filters: AuditFilters): number {
  return [filters.result, filters.semester, filters.groupId, filters.assignee].filter(Boolean).length
}

export function completeSummary(result: CompleteResult): string {
  const done = `${result.completed.length} ticket(s) marcados como realizados`
  return result.refused.length > 0 ? `${done} · ${result.refused.length} rechazado(s).` : `${done}.`
}

/** Row errors of a refused letters/report import (422 body), as readable lines. */
export function importErrorList(error: unknown): string[] {
  const errors = (error as { response?: { data?: { errors?: unknown } } })?.response?.data?.errors
  if (!Array.isArray(errors)) return []
  return errors.flatMap((item): string[] => {
    if (typeof item === 'string') return [item]
    if (typeof item?.row === 'number' && typeof item?.message === 'string') return [`Fila ${item.row}: ${item.message}`]
    if (typeof item?.sheet === 'string' && typeof item?.message === 'string') return [`Hoja ${item.sheet}: ${item.message}`]
    return []
  })
}

/** What was read from a report before it replaces the current one. */
export function previewFacts(preview: SaadsReportPreview): [string, string][] {
  return [
    ['Período', preview.period], ['Materias abiertas', String(preview.offerings)], ['Materias distintas', String(preview.subjects)],
    ['Estudiantes', String(preview.students)], ['Registros', String(preview.registrations)],
    ['Documentos que no son de ningún estudiante', String(preview.unknown_documents.length)],
  ]
}

export function replaceNotice({ current }: SaadsReportPreview): string | null {
  return current && `Reemplaza al reporte actual: ${current.file_name ?? 'sin nombre'} · ${current.offerings} materia(s) abiertas · ${current.students} estudiante(s).`
}

/** The audit export follows the active filters (not the page). */
export function exportQueryParams(filters: AuditFilters): Record<string, string | number> {
  const { page: _page, ...params } = auditQueryParams(filters)
  void _page
  return params
}

/** «Sem. 3 · M-01 · M»: the same group code exists in every semester. */
export function groupOptionLabel(group: { semester: number; group_code: string; shift?: string | null }): string {
  return [`Sem. ${group.semester}`, group.group_code, group.shift].filter(Boolean).join(' · ')
}

/** A refused ticket of the bulk completion, named by its student when the row is on screen. */
export function refusedLabel(row: { request_id: number }, names: Map<number, string>): string {
  return names.get(row.request_id) ?? `Solicitud #${row.request_id}`
}
