// Pure view-model of the public page a receipt QR opens: what a valid receipt shows, and the words of the invalid and
// unavailable states. No React and no alias imports, so node --test can run it.

import { tEs, type Translate } from '../../i18n/student/core.ts'
import { shiftLabel } from '../../lib/studentPortalState.ts'
import { planLines, plansTotal } from '../../lib/reenrollmentPlans.ts'
import { formatBs } from '../../lib/reenrollmentState.ts'
import { formatCompletedDate } from '../../lib/studentReceipt.ts'
import type { ReceiptVerificationPayload, VerifiedSubject } from '../../lib/studentReenrollmentTypes.ts'

export type VerifiedKind = 'regular' | 'recursado' | 'pendiente'

export interface VerificationRow {
  key: 'term' | 'student' | 'document' | 'semester' | 'group' | 'completed' | 'changed'
  label: string
  value: string
}

export interface VerificationSection {
  kind: VerifiedKind
  title: string
  subjects: VerifiedSubject[]
}

const KINDS: VerifiedKind[] = ['regular', 'recursado', 'pendiente']

/** What the page shows for a receipt that is valid and still current. */
export function verificationView(payload: ReceiptVerificationPayload, t: Translate = tEs) {
  const completed = formatCompletedDate(payload.completed_at)
  const group = payload.main_group ? `${payload.main_group.code} · ${shiftLabel(payload.main_group.shift, t)}` : null
  const changed = payload.changed_after_print === true
  const changedOn = changed ? formatCompletedDate(payload.changed_at) : null
  const rows: (VerificationRow | null)[] = [
    { key: 'term', label: t('verify.row.term'), value: payload.term },
    { key: 'student', label: t('verify.row.student'), value: payload.student.full_name },
    { key: 'document', label: t('verify.row.document'), value: payload.student.document_number },
    { key: 'semester', label: t('verify.row.semester'), value: String(payload.target_semester) },
    group ? { key: 'group', label: t('verify.row.group'), value: group } : null,
    completed ? { key: 'completed', label: t('verify.row.completed'), value: completed } : null,
    changedOn ? { key: 'changed', label: t('verify.row.changed'), value: changedOn } : null,
  ]
  const count = KINDS.reduce((sum, kind) => sum + payload.subjects[kind].length, 0)
  return {
    title: t('verify.title.valid'),
    hint: t('verify.hint.valid'),
    changed: changed ? t('verify.changed') : null,
    identity: t('verify.identity'),
    identitySub: t('verify.identitySub'),
    codeLabel: t('verify.code'),
    code: payload.verification_code,
    rows: rows.filter((row): row is VerificationRow => row !== null),
    subjectsTitle: t('verify.subjects', { count }),
    sections: KINDS.flatMap((kind): VerificationSection[] => (
      payload.subjects[kind].length > 0 ? [{ kind, title: t(`done.section.${kind}`), subjects: payload.subjects[kind] }] : []
    )),
    plansTitle: t('verify.plans'),
    plans: planLines(payload.plans, t),
    planTotal: formatBs(plansTotal(payload.plans)),
    footer: t('verify.footer'),
  }
}

/** The receipt is not valid or no longer current. The wording never says which, nor whether the id exists. */
export function invalidVerification(t: Translate = tEs) {
  return { title: t('verify.title.invalid'), body: t('verify.hint.invalid'), identity: t('verify.identity'), identitySub: t('verify.identitySub') }
}

/** The check itself failed (network, server): the receipt may still be valid, so the page offers to try again. */
export function unavailableVerification(t: Translate = tEs) {
  return { title: t('verify.title.unavailable'), body: t('verify.hint.unavailable'), retry: t('verify.retry'), identity: t('verify.identity'), identitySub: t('verify.identitySub') }
}
