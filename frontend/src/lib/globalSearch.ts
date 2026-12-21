/** Top-bar search: the answer of `GET /api/search` as the groups of results, each one with the screen it opens. */
import { requestPath } from './reenrollmentRequestLink.ts'

export interface SearchResults {
  teachers: { ci: string; full_name: string; email: string | null }[]
  subjects: { subject: string; semester: string }[]
  groups: { group_code: string; semester?: number | null }[]
  // Added by wave 2; an older server does not send them.
  students?: { id: number; full_name: string; document_number: string }[]
  requests?: { id: number; full_name: string; document_number: string; status: string; term_code: string }[]
  academic_period?: string
}

export type SearchKind = 'teacher' | 'student' | 'request' | 'subject' | 'group'

export interface SearchItem {
  id: string
  kind: SearchKind
  label: string
  meta?: string
  /** Route the result navigates to. */
  to: string
}

export interface SearchGroup {
  value: string
  items: SearchItem[]
}

export const SEARCH_PLACEHOLDER = 'Buscar docente, materia, grupo, estudiante o solicitud...'
export const SEARCH_LABEL = 'Buscar docente, materia, grupo, estudiante o solicitud'

const REQUEST_STATUS_LABEL: Record<string, string> = {
  pendiente: 'Pendiente', observada: 'Observada', realizada: 'Realizada', anulada: 'Anulada',
}

function schedulesPath(params: Record<string, string | number | null | undefined>, period: string | undefined): string {
  const query = new URLSearchParams({ tab: 'schedules' })
  for (const [key, value] of Object.entries(params)) if (value !== null && value !== undefined && value !== '') query.set(key, String(value))
  if (period) query.set('period', period)
  return `/academic-management?${query.toString()}`
}

export function toSearchGroups(results: SearchResults | null): SearchGroup[] {
  if (!results) return []
  const period = results.academic_period
  const groups: SearchGroup[] = [
    {
      value: 'Docentes',
      items: (results.teachers ?? []).map((t) => ({
        id: `teacher-${t.ci}`, kind: 'teacher', label: t.full_name, meta: `CI: ${t.ci}`, to: `/teachers/${encodeURIComponent(t.ci)}`,
      })),
    },
    {
      value: 'Estudiantes',
      items: (results.students ?? []).map((s) => ({
        id: `student-${s.id}`, kind: 'student', label: s.full_name, meta: s.document_number, to: `/students/${s.id}`,
      })),
    },
    {
      value: 'Solicitudes de rematrícula',
      items: (results.requests ?? []).map((r) => ({
        id: `request-${r.id}`, kind: 'request', label: r.full_name,
        meta: `${REQUEST_STATUS_LABEL[r.status] ?? r.status} · ${r.term_code}`, to: requestPath(r.id),
      })),
    },
    {
      value: 'Materias',
      items: (results.subjects ?? []).map((s) => ({
        id: `subject-${s.subject}-${s.semester}`, kind: 'subject', label: s.subject, meta: s.semester,
        to: schedulesPath({ subject: s.subject }, period),
      })),
    },
    {
      value: 'Grupos',
      items: (results.groups ?? []).map((g) => ({
        id: `group-${g.group_code}-${g.semester ?? 'x'}`, kind: 'group', label: g.group_code,
        meta: g.semester ? `${g.semester}.º semestre` : undefined,
        to: schedulesPath({ semester: g.semester, group: g.semester ? g.group_code : null }, period),
      })),
    },
  ]
  return groups.filter((group) => group.items.length > 0)
}
