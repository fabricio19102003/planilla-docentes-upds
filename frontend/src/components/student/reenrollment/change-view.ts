// What the student reads about changes of a completed re-enrollment (enrollment-changes C2-C7). Pure: runs under node --test.

import type { Translate } from '../../../i18n/student/core.ts'
import { formatDateInBolivia } from '../../../lib/boliviaDates.ts'
import {
  draftProblem, draftTarget, groupCode, groupMoves, paidRetakes, pendingChange, removedSubjects,
  type Change, type ChangeDraft, type ChangeKind, type ChangeOptions, type ChangeStatus, type DraftProblem,
} from '../../../lib/enrollmentChanges.ts'
import { formatBs } from '../../../lib/reenrollmentState.ts'
import { formatCompletedDate } from '../../../lib/studentReceipt.ts'
import type { StudentConfirmSummary } from '../confirm-dialog.ts'

/** `GET /reenrollment` adds this to a completed request. */
export interface StudentChanges {
  can_change_group: boolean
  can_withdraw: boolean
  group_until: string | null
  withdraw_until: string | null
  blocked_reason: string | null
  current: Change | null
  history: Change[]
}

export interface ChangeAction {
  kind: ChangeKind
  label: string
  enabled: boolean
  /** The last day while it is open; why it is not offered otherwise. */
  note: string
}

export function changeActions(changes: StudentChanges, today: string, t: Translate): ChangeAction[] {
  const offered = [
    { kind: 'cambio_grupo' as const, can: changes.can_change_group, until: changes.group_until },
    { kind: 'retiro_materia' as const, can: changes.can_withdraw, until: changes.withdraw_until },
  ]
  return offered.map(({ kind, can, until }): ChangeAction => {
    const enabled = can && !pendingChange(changes.current)
    const why = () => {
      if (pendingChange(changes.current)) return t('chg.why.pending')
      if (!until) return t('chg.why.noDate')
      if (until < today) return t('chg.why.late', { date: formatDateInBolivia(until) })
      return changes.blocked_reason ?? t('chg.why.other')
    }
    return { kind, label: t(`chg.action.${kind}`), enabled, note: enabled ? (until ? t('chg.until', { date: formatDateInBolivia(until) }) : '') : why() }
  })
}

export function changeSummary(change: Change, t: Translate): { title: string; lines: string[] } {
  const group = (code: string | null) => code ?? t('chg.unassigned')
  return {
    title: t(`chg.kind.${change.kind}`),
    lines: [
      ...groupMoves(change).map((move) => t('chg.line.move', { name: move.name ?? t('chg.mainGroup'), from: group(move.from), to: group(move.to) })),
      ...removedSubjects(change).map((subject) => t('chg.line.withdraw', { name: `${subject.name} (${subject.code})` })),
    ],
  }
}

const TONES: Record<ChangeStatus, 'ok' | 'bad' | 'warn' | 'neutral'> = { pendiente: 'warn', realizado: 'ok', rechazado: 'bad', cancelado: 'neutral' }

export function changeResult(change: Change, t: Translate) {
  return {
    label: t(`chg.status.${change.status}`),
    tone: TONES[change.status],
    reason: change.status === 'rechazado' ? change.resolution_reason : null,
    date: formatCompletedDate(change.resolved_at ?? change.created_at),
  }
}

/** What the student reads about the money of a completed withdrawal: under review, then which amount applies. */
export function amountNote(change: Change, t: Translate): string | null {
  if (change.under_review) return t('chg.amount.review')
  if (change.amount_unchanged) return t('chg.amount.same')
  if (!change.applied_amount || !change.amounts) return null
  const amount = formatBs(change.applied_amount === 'nuevo' ? change.amounts.after : change.amounts.before)
  return t(change.applied_amount === 'nuevo' ? 'chg.amount.new' : 'chg.amount.kept', { amount })
}

export function problemText(problem: DraftProblem, t: Translate): string | null {
  return problem ? t(`chg.problem.${problem}`) : null
}

export function stillPaidNote(subjects: { name: string }[], t: Translate): string | null {
  if (subjects.length === 0) return null
  return t(subjects.length === 1 ? 'chg.stillPaid.one' : 'chg.stillPaid.many', { subjects: subjects.map((subject) => subject.name).join(', ') })
}

/** Before and after of what is about to be sent; null while it cannot be sent. */
export function draftSummary(draft: ChangeDraft, options: ChangeOptions, t: Translate): StudentConfirmSummary | null {
  if (draftProblem(draft, options)) return null
  let before: string
  let after: string
  if (draft.kind === 'retiro_materia') {
    before = options.withdrawable.map((subject) => subject.name).join(', ')
    after = options.withdrawable.filter((subject) => !draft.codes.includes(subject.code)).map((subject) => subject.name).join(', ')
  } else {
    const { target, group } = draftTarget(draft, options)
    const name = target.name ?? t('chg.mainGroup')
    before = `${name}: ${groupCode(target.current) ?? t('chg.unassigned')}`
    after = `${name}: ${group!.code}`
  }
  return {
    tone: draft.kind === 'retiro_materia' ? 'warning' : 'primary',
    icon: 'send',
    title: t('chg.sum.title'),
    description: t('chg.sum.desc'),
    confirmLabel: t('chg.sum.confirm'),
    rows: [
      { label: t('chg.sum.before'), value: before },
      { label: t('chg.sum.after'), value: after },
      ...(draft.kind === 'retiro_materia' ? [{
        label: t('chg.sum.withdrawn'),
        value: options.withdrawable.filter((subject) => draft.codes.includes(subject.code)).map((subject) => subject.name).join(', '),
      }] : []),
      { label: t('chg.reason'), value: draft.reason.trim() },
    ],
    consequence: [stillPaidNote(paidRetakes(draft, options), t), t(draft.kind === 'retiro_materia' ? 'chg.sum.withdrawNext' : 'chg.sum.groupNext')]
      .filter(Boolean).join(' '),
  }
}

export function cancelChangeSummary(change: Change, t: Translate): StudentConfirmSummary {
  const { title, lines } = changeSummary(change, t)
  return {
    tone: 'danger',
    icon: 'cancel',
    title: t('chg.cancel.title'),
    description: t('chg.cancel.desc'),
    confirmLabel: t('chg.current.cancel'),
    rows: [{ label: title, value: lines.join(' · ') }],
    consequence: t('chg.cancel.next'),
  }
}
