// Shared types and pure helpers of the intensive (summer/winter) courses that the staff screens use.

export type BadgeVariant = 'success' | 'error' | 'warning' | 'info' | 'outline'

export interface EnrolledStudent {
  student_id: number
  document_number: string
  full_name: string
  is_foreign: boolean
  enrolled_at: string
}

const TERM = /^(VER|INV)\/[0-9]{4}$/

export function isValidTerm(code: string): boolean {
  return TERM.test(code)
}

export function termLabel(code: string): string {
  const [kind, year] = code.split('/')
  if (!TERM.test(code)) return code
  return `${kind === 'VER' ? 'Verano' : 'Invierno'} ${year}`
}

export interface CourseStatusInput {
  status: 'open' | 'closed'
  is_enrollment_open: boolean
  enrollment_starts_on: string
}

/** The server only says whether enrollment is open now; the date tells apart "not yet" from "over". */
export function courseStatus(course: CourseStatusInput, today: string): { label: string; variant: BadgeVariant } {
  if (course.status === 'closed') return { label: 'Cerrado', variant: 'outline' }
  if (course.is_enrollment_open) return { label: 'Inscripción abierta', variant: 'success' }
  return today < course.enrollment_starts_on
    ? { label: 'Programado', variant: 'info' }
    : { label: 'Inscripción vencida', variant: 'warning' }
}
