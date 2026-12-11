// Pure helpers for the student portal re-enrollment form.
import { tEs, type Translate } from '../i18n/student/core.ts'
import { shiftName } from '../components/student/student-labels.ts'
import type { Eligibility, GroupOption, PaymentSummary, ReenrollmentRequest, ReenrollmentWindow } from '@/lib/reenrollmentState'
import type { SubjectChoice } from './reenrollmentChoice.ts'

export interface StudentReenrollmentView {
  window: Pick<ReenrollmentWindow, 'is_open'> & Partial<ReenrollmentWindow> | null
  eligibility: Pick<Eligibility, 'target_semester' | 'recursado' | 'pending' | 'scholarship' | 'recursado_fee'> & Partial<Eligibility>
  main_groups: Pick<GroupOption, 'id'>[] | GroupOption[]
  groups_by_semester?: Record<string, GroupOption[]>
  request: Pick<ReenrollmentRequest, 'status'> & Partial<ReenrollmentRequest> | null
  payment?: Pick<PaymentSummary, 'status' | 'reasons'>
  gates?: { is_foreign: boolean; migration_regularizado: boolean | null }
}

/** Subject code -> group id, or '' when it is not taken (what the schedule clash check reads). */
export type GroupChoices = Record<string, number | ''>

export function shiftLabel(shift: string, t: Translate = tEs): string {
  return shiftName(shift, t)
}

export function groupLabel(group: GroupOption, t: Translate = tEs): string {
  const base = `${group.code} · ${shiftLabel(group.shift, t)}`
  if (group.free === null) return base
  if (group.is_full) return `${base}${t('group.full')}`
  return `${base}${t(group.free === 1 ? 'group.free.one' : 'group.free.other', { n: group.free })}`
}

/** The main group and, when the student chose subjects, the regular and recursado codes; pendientes always go. */
export function buildSubmission(mainGroupId: number, choice?: SubjectChoice) {
  return choice ? { main_group_id: mainGroupId, regular: choice.regular, recursado: choice.recursado } : { main_group_id: mainGroupId }
}

export const PAYMENTS_URL = 'https://pagos.upds.edu.bo/'

/** Why payment or the migration document stops the student from sending, as the API words it; null when neither does. */
export function sendGateProblem(view: Pick<StudentReenrollmentView, 'payment' | 'gates'>, t: Translate = tEs): string | null {
  const { payment, gates } = view
  // Same order as the server: the migration document first, then the payment.
  if (gates?.is_foreign && gates.migration_regularizado === false) {
    return t('gate.migration')
  }
  if (payment?.status === 'sin_configurar') return t('gate.noControl')
  if (payment?.status === 'no_al_dia') {
    return t('gate.payment', { reason: payment.reasons[0] ?? t('gate.reviewFees') })
  }
  return null
}

/** Why the form cannot be sent yet, in the student's words; null when it can. */
export function submissionProblem(view: StudentReenrollmentView, mainGroupId: number | null, t: Translate = tEs): string | null {
  if (view.eligibility.target_semester === null) return t('sub.noHistory')
  if (!view.window?.is_open) return t('sub.closed')
  if (view.request?.status === 'realizada') return t('sub.done')
  const gate = sendGateProblem(view, t)
  if (gate) return gate
  if (view.main_groups.length === 0) return t('sub.noGroups')
  if (mainGroupId === null) return t('sub.pickGroup')
  return null
}
