// Pure lines of the Rematrícula receipt: the ticket the student sees (and downloads as PDF) with the subjects chosen and the plans.

import { plural, tEs, type Translate } from '../i18n/student/core.ts'
import type { SubjectChoice } from './reenrollmentChoice.ts'
import { formatDateInBolivia } from './boliviaDates.ts'
import { planName, planReview, plansLimitNote, plansTotal, type PlanReview } from './reenrollmentPlans.ts'
import { formatBs, type CurriculumItem, type Eligibility, type ReenrollmentPlans } from './reenrollmentState.ts'

export type ReceiptSubjectKind = 'regular' | 'recursado' | 'pendiente'

export interface ReceiptSubject {
  code: string | null
  name: string
  kind: ReceiptSubjectKind
  kindLabel: string
}

export interface ReceiptPlanLine {
  label: string
  /** «5 cuotas × 1.320 Bs» */
  detail: string
  amount: string
}

export interface StudentReceipt {
  title: string
  subtitle: string
  /** «Rematrícula I/2027»; null while the window is not known. */
  term: string | null
  student: { label: string; value: string }[]
  subjectsTitle: string
  subjects: ReceiptSubject[]
  planTitle: string
  plans: ReceiptPlanLine[]
  /** Said instead of the plan lines while the plans are not known yet. */
  noPlan: string | null
  totalLabel: string
  total: string
  /** Shown under the plans when more reprobadas are chosen than are charged. */
  limitNote: string | null
  /** The «Registro lo revisará» highlight of a diferenciado plan; null for any other plan. */
  review: PlanReview | null
  /** The informative note and the payment portal note: every cuota is paid at pagos.upds.edu.bo. */
  footer: string[]
}

interface ReceiptInput {
  eligibility: Pick<Eligibility, 'regular' | 'recursado' | 'pending' | 'target_semester'>
  choice: SubjectChoice
  plans: ReenrollmentPlans | null | undefined
  termCode?: string
  studentName?: string
  documentNumber?: string
}

export function buildReceipt({ eligibility, choice, plans, termCode, studentName, documentNumber }: ReceiptInput, t: Translate = tEs): StudentReceipt {
  const subject = (item: CurriculumItem, kind: ReceiptSubjectKind): ReceiptSubject => ({
    code: item.code, name: item.name, kind, kindLabel: t(`receipt.kind.${kind}`),
  })
  // A regular subject without a code (an elective slot) goes with the group: it is never unchecked.
  const subjects = [
    ...eligibility.regular.filter((item) => !item.code || choice.regular.includes(item.code)).map((item) => subject(item, 'regular')),
    ...eligibility.recursado.filter((item) => item.code && choice.recursado.includes(item.code)).map((item) => subject(item, 'recursado')),
    ...eligibility.pending.map((item) => subject(item, 'pendiente')),
  ]
  const student = [
    studentName ? { label: t('receipt.student'), value: studentName } : null,
    documentNumber ? { label: t('receipt.document'), value: documentNumber } : null,
    eligibility.target_semester !== null ? { label: t('receipt.semester'), value: String(eligibility.target_semester) } : null,
  ].filter((row): row is { label: string; value: string } => row !== null)
  const lines: ReceiptPlanLine[] = []
  if (plans) {
    const { semester, reprobadas } = plans
    lines.push({ label: planName(semester, t), detail: t('receipt.planLine', { n: semester.cuotas, amount: formatBs(semester.cuota) }), amount: formatBs(semester.total) })
    if (reprobadas) {
      lines.push({
        label: plural(t, reprobadas.subjects, 'receipt.reprobadas.one', 'receipt.reprobadas.other', { count: reprobadas.subjects }),
        detail: t('receipt.planLine', { n: reprobadas.cuotas, amount: formatBs(reprobadas.cuota) }),
        amount: formatBs(reprobadas.total),
      })
    }
  }
  return {
    title: 'UPDS COBIJA',
    subtitle: t('receipt.header'),
    term: termCode ? t('receipt.term', { term: termCode }) : null,
    student,
    subjectsTitle: t('receipt.subjects', { count: subjects.length }),
    subjects,
    planTitle: t('receipt.plans'),
    plans: lines,
    noPlan: plans ? null : t('receipt.noPlan'),
    totalLabel: t('receipt.total'),
    total: plans ? formatBs(plansTotal(plans)) : '—',
    limitNote: plansLimitNote(plans, t),
    review: planReview(plans, t),
    footer: [t('receipt.note1'), t('receipt.payAt'), t('receipt.payHow')],
  }
}

/** «14/01/2027»: the date Registro completed a request, in Bolivia time. The API sends UTC without a zone suffix. */
export function formatCompletedDate(value: string | null | undefined): string | null {
  if (!value) return null
  const utc = /(Z|[+-]\d{2}:\d{2})$/.test(value) || /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : `${value}Z`
  return Number.isNaN(Date.parse(utc)) ? null : formatDateInBolivia(utc)
}
