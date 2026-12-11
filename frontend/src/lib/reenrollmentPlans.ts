// Pure view-model of the payment plans of the Rematrícula: the plans of the API as lines, «te falta pagar», the request lock and
// the receipt download. No React and no alias imports, so node --test can run them.

import { tEs, type MessageKey, type StudentLang, type Translate } from '../i18n/student/core.ts'
import type { SubjectChoice } from './reenrollmentChoice.ts'
import { formatBs, type PaymentDue, type PaymentSummary, type ReenrollmentPlans, type ReenrollmentRequest, type SemesterPlan } from './reenrollmentState.ts'

const PLAN_KEYS: Record<string, MessageKey> = {
  fundador: 'plan.fundador',
  desafio: 'plan.desafio',
  sin_beca: 'plan.sin_beca',
  diferenciado_20: 'plan.diferenciado_20',
  diferenciado_50: 'plan.diferenciado_50',
}

/** «Beca Desafío (20%)»; a category this version does not know shows the label the API sent. */
export function planName(plan: Pick<SemesterPlan, 'category' | 'label'>, t: Translate = tEs): string {
  const key = PLAN_KEYS[plan.category]
  return key ? t(key) : plan.label
}

export interface PlanLine {
  key: 'semester' | 'reprobadas'
  label: string
  cuota: number
  cuotas: number
  total: number
  /** «5 cuotas × 1.320 Bs = 6.600 Bs» */
  formula: string
}

function planLine(key: PlanLine['key'], label: string, plan: Pick<PlanLine, 'cuota' | 'cuotas' | 'total'>, t: Translate): PlanLine {
  const { cuota, cuotas, total } = plan
  return { key, label, cuota, cuotas, total, formula: t('money.plans.line', { n: cuotas, cuota: formatBs(cuota), total: formatBs(total) }) }
}

/** The plan of the semester and, when the student chose recursado subjects, the reprobadas plan. */
export function planLines(plans: ReenrollmentPlans | null | undefined, t: Translate = tEs): PlanLine[] {
  if (!plans) return []
  const lines = [planLine('semester', planName(plans.semester, t), plans.semester, t)]
  if (plans.reprobadas) {
    lines.push(planLine('reprobadas', t('money.plans.reprobadas', { count: plans.reprobadas.subjects }), plans.reprobadas, t))
  }
  return lines
}

export function plansTotal(plans: ReenrollmentPlans | null | undefined): number {
  return plans ? plans.semester.total + (plans.reprobadas?.total ?? 0) : 0
}

/** «Se cobran como máximo 3 materias.» when the student chose more reprobadas than are charged. */
export function plansLimitNote(plans: ReenrollmentPlans | null | undefined, t: Translate = tEs): string | null {
  const reprobadas = plans?.reprobadas
  return reprobadas && reprobadas.subjects > reprobadas.charged ? t('receipt.limit', { n: reprobadas.charged }) : null
}

export interface PlanReview {
  /** «Plan diferenciado: Registro lo revisará antes de realizar la matrícula» */
  title: string
  /** «3 de 6 materias del semestre (50%)» */
  detail: string
}

/** The highlight of a diferenciado plan: applied automatically, but Registro reviews it before completing the request. Null for any other plan. */
export function planReview(plans: ReenrollmentPlans | null | undefined, t: Translate = tEs): PlanReview | null {
  const semester = plans?.semester
  if (!semester?.review_required || !semester.total_subjects) return null
  const counted = semester.counted_subjects
  const total = semester.total_subjects
  const percent = Math.floor((200 * counted + total) / (2 * total))
  return { title: t('plan.review.title'), detail: t('plan.review.detail', { counted, total, percent }) }
}

type DueSource = Pick<PaymentSummary, 'status'> & Partial<Pick<PaymentSummary, 'due' | 'paid'>>

/**
 * What the student still has to pay to be enabled. The quote follows the current subject choice, so it wins over the
 * amount of the page load; an al día student owes nothing; otherwise the amount is never 0: without a server amount it is the
 * cuota 1 of the plans, or what the payment report says is pending.
 */
export function dueSummary(payment: DueSource, plans: ReenrollmentPlans | null | undefined, quoteDue?: PaymentDue | null, t: Translate = tEs): PaymentDue {
  if (payment.status === 'al_dia') return { amount: 0, source: payment.due?.source ?? 'report', lines: [] }
  const due = quoteDue ?? payment.due
  if (due && due.amount > 0) return due
  const lines = planLines(plans, t).map((line) => ({ label: line.label, amount: line.cuota }))
  if (lines.length > 0) return { amount: lines.reduce((sum, line) => sum + line.amount, 0), source: 'computed', lines }
  return { amount: payment.paid?.totals.monto_pendiente ?? 0, source: due?.source ?? 'report', lines: [] }
}

/** The request is read-only while Registro reviews it; a server that does not say it locks by status. */
export function requestLocked(request: (Pick<ReenrollmentRequest, 'status'> & { locked?: boolean }) | null | undefined): boolean {
  if (!request) return false
  return request.locked ?? (request.status === 'pendiente' || request.status === 'observada')
}

export interface ReceiptDownloadRequest {
  method: 'get' | 'post'
  url: string
  /** The subject choice a receipt of a request not sent yet is built from. */
  data?: SubjectChoice
  params: { lang?: StudentLang }
}

/** The request the «Descargar comprobante» button makes: the sent request by GET, the current choice before sending by POST. */
export function receiptDownloadRequest(sent: boolean, choice: SubjectChoice, lang: StudentLang): ReceiptDownloadRequest {
  const params = lang === 'es' ? {} : { lang }
  return sent
    ? { method: 'get', url: '/reenrollment/receipt.pdf', params }
    : { method: 'post', url: '/reenrollment/quote/receipt.pdf', data: choice, params }
}

/** «comprobante-rematricula-I-2027.pdf»: the term code loses what a file name cannot hold. */
export function receiptFilename(term: string | undefined): string {
  const safe = term?.replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '')
  return safe ? `comprobante-rematricula-${safe}.pdf` : 'comprobante-rematricula.pdf'
}
