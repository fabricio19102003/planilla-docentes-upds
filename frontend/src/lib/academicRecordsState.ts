/** Types and pure helpers for curriculum, students and the legacy academic history import. */

import type { PortalAccount, RequestStatusValue } from '@/lib/reenrollmentState'
import { requestPath } from './reenrollmentRequestLink.ts'

export type RecordStatus = 'aprobado' | 'reprobado' | 'retirado' | 'pendiente'
export type BadgeVariant = 'success' | 'error' | 'outline' | 'info'

export interface CurriculumSlot {
  id: number
  subject_id: number | null
  code: string | null
  name: string
  theory_hours: number
  practice_hours: number
  credits: number
  is_elective: boolean
}

export interface CurriculumPlan {
  id: number
  code: string
  name: string
  program_code: string
  total_semesters: number
  semesters: { semester: number; subjects: CurriculumSlot[] }[]
}

export interface CurriculumPlanSummary {
  id: number
  code: string
  name: string
  program_code: string
  total_semesters: number
  subject_count: number
}

export interface AcademicTerm {
  id: number
  code: string
  name: string
  year: number
  kind: 'I' | 'II' | 'INV' | 'VER'
  is_intensive: boolean
  record_count: number
}

export interface StudentListItem {
  id: number
  document_number: string
  full_name: string
  nationality: string | null
  is_foreign: boolean
  legacy_enrollment_status: string | null
  last_term: string | null
  record_count: number
  /** Portal account (null: none yet) and the request of the current window; only present when the list was asked with `overview`. */
  account?: PortalAccount | null
  reenrollment?: { request_id: number; status: RequestStatusValue; term_code: string } | null
}

export interface StudentList {
  items: StudentListItem[]
  total: number
  page: number
  page_size: number
}

export interface StudentRecord {
  legacy_registration_id: number
  subject_code: string
  subject_name: string
  group_code: string | null
  shift: string | null
  teacher_name: string | null
  status: RecordStatus
  grade: number | null
  in_curriculum: boolean
}

export interface StudentDetail {
  student: {
    id: number
    document_number: string
    document_type: string
    first_names: string
    last_names: string
    full_name: string
    birth_date: string | null
    gender: string | null
    phone: string | null
    personal_email: string | null
    academic_email: string | null
    birth_country: string | null
    nationality: string | null
    is_foreign: boolean
    school: string | null
    address: string | null
    legacy_enrollment_status: string | null
    curriculum_plan: string | null
  }
  history: {
    term: Omit<AcademicTerm, 'id' | 'record_count'>
    records: StudentRecord[]
  }[]
  /** Student portal account; only the admin student detail includes it. */
  account?: PortalAccount | null
  /** The birth date can open this student's access (setting on and date on file); only with `overview`. */
  birth_date_access_available?: boolean
  /** Until when failed attempts keep the birth date from opening (server time, UTC); only with `overview`. */
  first_access_closed_until?: string | null
  /** The request of the current re-enrollment window; only the admin student detail includes it (null: none). */
  reenrollment?: StudentReenrollmentLink | null
}

export interface StudentReenrollmentLink {
  request_id: number
  status: RequestStatusValue
  term_code: string
  target_semester: number
  window_id: number
}

export interface ImportIssue {
  level: 'error' | 'warning'
  row: number | null
  rows: number
  message: string
}

export interface ImportCounts {
  rows: number
  valid_rows: number
  error_rows: number
  students_new: number
  students_updated: number
  students_unchanged: number
  records_new: number
  records_updated: number
  records_unchanged: number
  terms_new: number
  subjects_new: number
  teachers_linked: number
  warnings: number
}

export interface ImportPreview {
  file_name: string
  file_sha256: string
  counts: ImportCounts
  terms: string[]
  issues: ImportIssue[]
}

export interface ImportResult extends ImportPreview {
  import_id: number
}

export interface ImportReceipt {
  id: number
  file_name: string
  file_sha256: string
  counts: ImportCounts
  terms: string[]
  issue_count: number
  actor_name: string | null
  created_at: string
}

export type NationalityFilter = 'all' | 'national' | 'foreign'

export type StudentSort = 'name' | 'document' | 'nationality' | 'status' | 'last_term' | 'records'

export interface StudentFilters {
  search: string
  status: string
  nationality: NationalityFilter
  page: number
  /** Column the server sorts by (empty: alphabetical) and its direction. */
  sort?: StudentSort | ''
  dir?: 'asc' | 'desc'
}

/** The list is alphabetical by name until a heading is clicked. */
export const DEFAULT_STUDENT_SORT: { sort: StudentSort; dir: 'asc' | 'desc' } = { sort: 'name', dir: 'asc' }

export const STUDENT_PAGE_SIZE = 25
export const LEGACY_ENROLLMENT_STATUSES = ['Nuevo', 'Antiguo', 'Reincorporado', 'Abandono', 'Desertor']

const STATUSES: Record<RecordStatus, { label: string; variant: BadgeVariant }> = {
  aprobado: { label: 'Aprobado', variant: 'success' },
  reprobado: { label: 'Reprobado', variant: 'error' },
  retirado: { label: 'Retirado', variant: 'outline' },
  pendiente: { label: 'En curso', variant: 'info' },
}

export function recordStatus(status: RecordStatus) {
  return STATUSES[status]
}

export function formatGrade(grade: number | null): string {
  return grade === null ? '—' : String(grade)
}

/** Average of graded approved/failed subjects; withdrawn and in-progress subjects do not count. */
export function termAverage(records: Pick<StudentRecord, 'status' | 'grade'>[]): number | null {
  const grades = records
    .filter((record) => (record.status === 'aprobado' || record.status === 'reprobado') && record.grade !== null)
    .map((record) => record.grade as number)
  if (!grades.length) return null
  return Math.round((grades.reduce((sum, grade) => sum + grade, 0) / grades.length) * 100) / 100
}

/** The average of the newest regular period that has graded subjects (an intensive course does not define it); null when none. */
export function lastPeriodAverage(history: StudentDetail['history']): { term: string; average: number } | null {
  for (const { term, records } of history) {
    if (term.is_intensive) continue
    const average = termAverage(records)
    if (average !== null) return { term: term.code, average }
  }
  return null
}

/** The newest period stays in view; the older ones fold behind one control (the history is newest first). */
export function splitHistory<T>(history: T[]): { latest: T[]; older: T[] } {
  return { latest: history.slice(0, 1), older: history.slice(1) }
}

/** Where the «Ver solicitud» link of the student file goes: the inbox with that request open. */
export function requestLinkPath(link: Pick<StudentReenrollmentLink, 'request_id'>): string {
  return requestPath(link.request_id)
}

export function studentQueryParams(filters: StudentFilters) {
  const params: Record<string, string | number | boolean> = { page: filters.page, page_size: STUDENT_PAGE_SIZE }
  if (filters.search.trim()) params.search = filters.search.trim()
  if (filters.status) params.status = filters.status
  if (filters.nationality !== 'all') params.foreign = filters.nationality === 'foreign'
  if (filters.sort) { params.sort = filters.sort; params.dir = filters.dir ?? 'asc' }
  return params
}

export function splitIssues(issues: ImportIssue[]) {
  return {
    errors: issues.filter((issue) => issue.level === 'error'),
    warnings: issues.filter((issue) => issue.level === 'warning'),
  }
}

const COUNT_LABELS: [keyof ImportCounts, string][] = [
  ['rows', 'Filas leídas'],
  ['error_rows', 'Filas con error (se omiten)'],
  ['students_new', 'Estudiantes nuevos'],
  ['students_updated', 'Estudiantes actualizados'],
  ['students_unchanged', 'Estudiantes sin cambios'],
  ['records_new', 'Materias cursadas nuevas'],
  ['records_updated', 'Materias cursadas actualizadas'],
  ['records_unchanged', 'Materias cursadas sin cambios'],
  ['terms_new', 'Períodos nuevos'],
  ['subjects_new', 'Materias nuevas en el catálogo'],
  ['teachers_linked', 'Registros vinculados a un docente de UPDS Cobija'],
]

export function importCountRows(counts: ImportCounts) {
  return COUNT_LABELS.map(([key, label]) => ({ label, value: counts[key] }))
}

/** The counters that have something to say: the zeros are left out so the figure that matters is not lost among them. */
export function visibleCountRows(counts: ImportCounts) {
  return importCountRows(counts).filter(({ value }) => value !== 0)
}

const rowsOf = (count: number) => (count === 1 ? '1 fila' : `${count} filas`)

/** The one line that tops the preview: what is wrong with the file and what to do; null when every row is valid. */
export function importHeadline(counts: Pick<ImportCounts, 'rows' | 'valid_rows' | 'error_rows'>): string | null {
  if (counts.error_rows > 0 && counts.valid_rows === 0) {
    return `${rowsOf(counts.error_rows)} con error: corrige el archivo y vuelve a cargarlo`
  }
  if (counts.error_rows > 0) {
    const valid = counts.valid_rows === 1 ? 'la fila válida sí' : `las ${counts.valid_rows} filas válidas sí`
    return `${rowsOf(counts.error_rows)} con error no se importan; ${valid}`
  }
  return counts.rows === 0 ? 'El archivo no tiene filas para importar' : null
}

/** The column names of a «Faltan columnas: a, b» server message; null for any other message. */
export function missingColumnsFrom(message: string): string[] | null {
  const match = /^Faltan columnas:\s*(.+)$/s.exec(message.trim())
  const names = match ? match[1].split(',').map((name) => name.trim()).filter(Boolean) : []
  return names.length > 0 ? names : null
}

/** Why «Importar» is off for a previewed file, or null when it has rows to import. */
export function importBlockReason(counts: Pick<ImportCounts, 'valid_rows' | 'error_rows'>): string | null {
  if (counts.valid_rows > 0) return null
  return counts.error_rows > 0
    ? `No hay filas válidas para importar. Corrige las ${counts.error_rows} fila(s) con error y vuelve a cargar el archivo.`
    : 'El archivo no tiene filas para importar.'
}

/** Why «Generar claves temporales» is off with nothing selected; over the limit the page already warns. */
export function keyGenerationBlockReason(selected: number): string | null {
  return selected === 0 ? 'Marca al menos un estudiante en la tabla para generar sus claves temporales.' : null
}

/** Gzip the export in the browser: the proxy only accepts uploads up to 25 MB. */
export async function gzipCsv(file: File): Promise<File> {
  const stream = file.stream().pipeThrough(new CompressionStream('gzip'))
  const blob = await new Response(stream).blob()
  return new File([blob], `${file.name}.gz`, { type: 'application/gzip' })
}
