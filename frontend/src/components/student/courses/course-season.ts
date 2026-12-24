// Pure helpers behind the Cursos de verano e invierno cards. No React, so they run under node --test.

import { documentNeeded } from '../../../lib/studentDocument.ts'

export type SeasonTone = 'summer' | 'winter' | 'other'
export type StatusTone = 'ok' | 'info' | 'warn' | 'muted' | 'bad'
export type BlockReason = 'scheduled' | 'expired' | 'closed' | 'limit' | 'document'

/** Terms are VER/2027 (summer) or INV/2027 (winter); anything else is neutral. */
export function seasonTone(termCode: string): SeasonTone {
  const kind = termCode.split('/')[0]
  if (kind === 'VER') return 'summer'
  return kind === 'INV' ? 'winter' : 'other'
}

const STATUS_TONE: Record<string, StatusTone> = { success: 'ok', info: 'info', warning: 'warn', outline: 'muted', error: 'bad' }

/** Editorial tone of the status badge, from the Badge variant courseStatus() already returns. */
export function statusTone(variant: string): StatusTone {
  return STATUS_TONE[variant] ?? 'muted'
}

/**
 * Why the «Inscribirme» button is blocked, or null when the student can ask for the course. The troncal/complementaria limit
 * only counts once the course could otherwise be taken, never for one the student already holds (it has an `enrollment`);
 * the identity document comes last: it is the one thing the student can solve.
 */
export function enrollBlockReason(
  course: { is_enrollment_open: boolean; status: string; enrollment_starts_on: string; limit_blocked?: boolean; enrollment?: unknown },
  today: string,
  documentStatus?: string,
): BlockReason | null {
  if (course.status === 'closed' || course.status === 'cancelled') return 'closed'
  if (!course.is_enrollment_open) return today < course.enrollment_starts_on ? 'scheduled' : 'expired'
  if (course.limit_blocked && course.enrollment === undefined) return 'limit'
  return documentNeeded(documentStatus) ? 'document' : null
}
