// The notice of a main group change made by Registro (qa-feedback S8). Pure: runs under node --test.

import { tEs, type Translate } from '../../../i18n/student/core.ts'
import type { GroupChange } from '../../../lib/studentReenrollmentTypes.ts'
import { formatCompletedDate } from '../../../lib/studentReceipt.ts'
import { shiftName } from '../student-labels.ts'

export interface GroupChangeNotice {
  /** An informative notice, not an error: the student did nothing wrong. */
  tone: 'info'
  /** «Registro te cambió al grupo M-02 · Mañana». */
  title: string
  /** «Antes estabas en el grupo T-01.» */
  from: string
  reasonLabel: string
  /** Registro's reason; null when it is blank. */
  reason: string | null
  /** «14/01/2027» in Bolivia time; null when the server sent no valid date. */
  date: string | null
}

/** What the student reads after Registro changed the main group of the request; null when it did not. */
export function groupChangeNotice(change: GroupChange | null | undefined, t: Translate = tEs): GroupChangeNotice | null {
  if (!change) return null
  return {
    tone: 'info',
    title: t('groupChange.title', { group: change.to_code, shift: shiftName(change.to_shift, t) }),
    from: t('groupChange.from', { group: change.from_code }),
    reasonLabel: t('groupChange.reason'),
    reason: change.reason?.trim() ? change.reason.trim() : null,
    date: formatCompletedDate(change.changed_at),
  }
}
